#!/usr/bin/env python3
"""Geocodifica o catálogo de imóveis via Nominatim, com cache de consultas em disco.

Cascata por imóvel (para no primeiro acerto válido): número (consulta estruturada, só imóveis
da Caixa com número), rua + bairro, rua, bairro, cidade. O endereço completo vem da lista oficial
da Caixa (``Lista_imoveis_RN.csv``).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections.abc import Callable
from pathlib import Path

import pandas as pd
import requests

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from src.catalog import normalize_text  # noqa: E402
from src.geo import dentro_do_rn, deslocar, haversine_km  # noqa: E402

DATA_DIR = Path(__file__).resolve().parent
CATALOGO_CSV = DATA_DIR / "real_properties.csv"
CONSULTAS_JSON = DATA_DIR / "geocode_queries.json"
SAIDA_CSV = DATA_DIR / "geocode_cache.csv"
LISTA_CAIXA_CSV = DATA_DIR / "Lista_imoveis_RN.csv"

USER_AGENT = "property-agents-rn-dashboard/0.1 (projeto academico)"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
VIEWBOX = "-38.7,-4.7,-34.9,-7.0"
ABREVIACOES = {
    "r": "Rua",
    "r.": "Rua",
    "av": "Avenida",
    "av.": "Avenida",
    "tv": "Travessa",
    "tv.": "Travessa",
    "pc": "Praça",
    "pca": "Praça",
    "rod": "Rodovia",
    "rod.": "Rodovia",
    "est": "Estrada",
    "est.": "Estrada",
    "al": "Alameda",
    "al.": "Alameda",
}
PREFIXOS_RUA = {"rua", "avenida", "travessa", "alameda", "rodovia", "estrada", "praça", "praca"}
PREFIXOS_LEGADOS = {
    "rua", "r.", "avenida", "av", "av.", "travessa", "alameda", "rodovia", "estrada", "praca",
}  # fmt: skip
PARTICULAS = {"da", "de", "do", "das", "dos", "e", "a", "o"}
TIPOS_VIA = {"road", "house", "building"}
CATEGORIAS_VIA = {"highway", "building"}
TIPOS_EDIFICACAO = {"house", "building"}
RAIO_MAX_CIDADE_KM = 15.0  # acerto de rua mais longe que isso do centro da cidade é recusado
RAIO_COMUM_KM = 5.0  # idem para nomes muito comuns, quando a consulta não levou o bairro
ETAPAS_SEM_BAIRRO = ("numero", "rua")
# Nomes de rua que existem em quase toda cidade: começam por um destes (santos) ...
NOMES_COMUNS_PREFIXOS = (("sao",), ("santa",), ("santo",), ("nossa", "senhora"))
# ... ou são uma única palavra comum (flores, árvores, aves) já vista nos dados.
NOMES_COMUNS_UNICOS = {"orquideas", "flores", "rosas", "margaridas", "girassois", "jasmim"}
MAX_PALAVRAS_A_MAIS = 2  # sobrenomes a mais no fim; só 1 quando o nome pedido tem uma palavra
ETAPAS_RUA = ("numero", "rua_bairro", "rua")
SALVAR_A_CADA = 25

Buscar = Callable[[str], object]


def _limpar_titulo(titulo: str) -> str:
    """Remove trechos entre parênteses e tudo a partir de ' - '; normaliza espaços."""
    texto = re.sub(r"\([^)]*\)", " ", titulo)
    texto = texto.split(" - ")[0]
    return " ".join(texto.split())


def extrair_endereco_caixa(endereco: object) -> dict:
    """Extrai ``{rua, numero}`` de ``RUA X, N. 123, LT 05 QD 12``; ``numero`` None se SN/ausente."""
    if not isinstance(endereco, str) or not endereco.strip():
        return {"rua": "", "numero": None}
    partes = [p.strip() for p in endereco.split(",")]
    numero = None
    if len(partes) > 1:
        achado = re.fullmatch(r"N\.?\s*(\d+)", partes[1], flags=re.IGNORECASE)
        if achado:
            numero = str(int(achado.group(1)))
    return {"rua": partes[0], "numero": numero}


def carregar_enderecos_caixa(caminho: Path | str = LISTA_CAIXA_CSV) -> dict[str, dict]:
    """Endereços da lista oficial da Caixa por ``N° do imóvel`` (= ``external_code``)."""
    if not Path(caminho).is_file():
        return {}
    lista = pd.read_csv(caminho, sep=";", encoding="latin-1", skiprows=2, dtype=str)
    lista.columns = [c.strip() for c in lista.columns]
    return {
        str(cod).strip(): extrair_endereco_caixa(end)
        for cod, end in zip(lista["N° do imóvel"], lista["Endereço"], strict=True)
        if isinstance(cod, str)
    }


def normalizar_rua(rua: object) -> str:
    """Abreviações expandidas, prefixo duplicado e 'antiga ...' removidos, Title Case.

    Devolve ``""`` quando o nome não começa por um tipo de via reconhecível.
    """
    if not isinstance(rua, str):
        return ""
    texto = re.split(r"\(|\s+antiga\s", rua + " ", maxsplit=1, flags=re.IGNORECASE)[0]
    palavras = texto.split()
    if not palavras:
        return ""
    palavras[0] = ABREVIACOES.get(palavras[0].lower(), palavras[0])
    if len(palavras) > 1 and palavras[0].lower() == palavras[1].lower():
        palavras.pop(1)
    nome = " ".join(palavras).title()
    return nome if palavras[0].lower() in PREFIXOS_RUA else ""


def rua_generica(rua: str) -> bool:
    """Nomes que existem em quase todo loteamento: 'Projetada...', 'Rua A', 'Rua 1', 'Rua B2'."""
    palavras = rua.lower().split()
    if "projetada" in palavras:
        return True
    resto = palavras[1:]
    return len(resto) == 1 and re.fullmatch(r"[a-z]?\d*", resto[0]) is not None


def _etapa(etapa: str, precisao: str, consulta: str, rua: str | None = None) -> dict:
    return {"etapa": etapa, "precisao": precisao, "consulta": consulta, "rua": rua}


def chave_legada(titulo: object, bairro: object, cidade: str) -> str | None:
    """Consulta de rua do geocodificador antigo (para reaproveitar o cache)."""
    rua = _limpar_titulo(titulo if isinstance(titulo, str) else "")
    primeira = normalize_text(rua).split(" ")[0] if rua else ""
    if primeira not in PREFIXOS_LEGADOS:
        return None
    bairro_txt = bairro.strip() if isinstance(bairro, str) else ""
    return f"{rua}, {bairro_txt}, {cidade}, RN, Brasil"


def cascata_para(titulo: object, bairro: object, cidade: str, endereco: dict | None) -> list[dict]:
    """Etapas em ordem: número, rua+bairro, rua, bairro, cidade (as que se aplicam)."""
    if endereco and endereco.get("rua"):
        rua = normalizar_rua(endereco["rua"])
        numero = endereco.get("numero")
    else:
        rua = normalizar_rua(_limpar_titulo(titulo if isinstance(titulo, str) else ""))
        numero = None
    bairro_txt = bairro.strip() if isinstance(bairro, str) else ""
    etapas: list[dict] = []
    if rua:
        generica = rua_generica(rua)
        if numero and not generica:
            etapas.append(
                _etapa("numero", "rua", f"estruturada|{numero} {rua}|{cidade}|RN|Brasil", rua)
            )
        if bairro_txt:
            etapas.append(
                _etapa("rua_bairro", "rua", f"{rua}, {bairro_txt}, {cidade}, RN, Brasil", rua)
            )
        if not generica:
            etapas.append(_etapa("rua", "rua", f"{rua}, {cidade}, RN, Brasil", rua))
    if bairro_txt:
        etapas.append(_etapa("bairro", "bairro", f"{bairro_txt}, {cidade}, RN, Brasil"))
    etapas.append(_etapa("cidade", "cidade", f"{cidade}, RN, Brasil"))
    return etapas


def ler_entrada(bruto: object) -> dict | None:
    """Normaliza uma entrada do cache: ``[lat, lon]`` (legado), dict novo ou ``None``."""
    if bruto is None:
        return None
    if isinstance(bruto, dict):
        return {
            "lat": float(bruto["lat"]),
            "lon": float(bruto["lon"]),
            "tipo": bruto.get("tipo"),
            "categoria": bruto.get("categoria"),
            "nome": bruto.get("nome"),
            "legado": False,
        }
    return {
        "lat": float(bruto[0]),  # type: ignore[index]
        "lon": float(bruto[1]),  # type: ignore[index]
        "tipo": None,
        "categoria": None,
        "nome": None,
        "legado": True,
    }


def _tokens_via(nome: str) -> list[str]:
    """Palavras normalizadas da via no início de um ``display_name`` (pula o número, se houver)."""
    trechos = [t.strip() for t in nome.split(",")]
    via = trechos[1] if len(trechos) > 1 and re.fullmatch(r"\d+\w?", trechos[0]) else trechos[0]
    return normalize_text(via).split()


def _tipo_e_nome(palavras: list[str]) -> tuple[str | None, list[str]]:
    """Separa o tipo de via (abreviações expandidas) do nome, sem partículas."""
    tipo = None
    if palavras:
        primeira = normalize_text(ABREVIACOES.get(palavras[0], palavras[0]))
        if primeira in {normalize_text(p) for p in PREFIXOS_RUA}:
            tipo, palavras = primeira, palavras[1:]
    sem_particulas = [t for t in palavras if t not in PARTICULAS]
    return tipo, sem_particulas or palavras


def nome_comum(rua: str) -> bool:
    """Nome de rua (sem o tipo) muito comum: santo/santa/Nossa Senhora ou uma flor etc."""
    _, nome = _tipo_e_nome(normalize_text(rua).split())
    if any(tuple(nome[: len(p)]) == p for p in NOMES_COMUNS_PREFIXOS):
        return True
    return len(nome) == 1 and nome[0] in NOMES_COMUNS_UNICOS


def _nome_confere(rua: str, nome: object) -> bool:
    """O nome devolvido é o da rua consultada: mesmo tipo e mesmas palavras desde a primeira.

    Sobras são toleradas só no fim do nome devolvido, no máximo duas (uma se o nome pedido tem
    uma só palavra: 'Rua Caicó' não é 'Rua Caicó Futebol Clube'). Sem tipo reconhecível
    no resultado, compara só o nome.
    """
    if not isinstance(nome, str) or not nome.strip():
        return False
    tipo_pedido, pedido = _tipo_e_nome(normalize_text(rua).split())
    tipo_via, via = _tipo_e_nome(_tokens_via(nome))
    if tipo_pedido and tipo_via and tipo_pedido != tipo_via:
        return False
    limite = MAX_PALAVRAS_A_MAIS if len(pedido) > 1 else 1
    return via[: len(pedido)] == pedido and len(via) - len(pedido) <= limite


def validar_acerto(
    entrada: dict,
    centro: tuple[float, float] | None,
    etapa: str,
    rua: str | None = None,
    cidade: str | None = None,
) -> tuple[bool, str | None]:
    """Valida um acerto de rua; na dúvida, recusa (o imóvel cai para a etapa seguinte).

    Confere tipo de via/edificação, nome devolvido não vazio e igual ao pedido, cidade no nome
    devolvido, dentro do RN, perto do centro da cidade e, para nomes muito comuns consultados
    sem o bairro, bem perto. Entrada legada (sem nome) já era aceita antes.
    """
    if entrada["legado"]:
        return True, None  # obtido com limit=1 sem tipo; já aceito antes
    if entrada["tipo"] not in TIPOS_VIA and entrada["categoria"] not in CATEGORIAS_VIA:
        return False, "tipo"
    nome = entrada["nome"]
    if not isinstance(nome, str) or not nome.strip():
        return False, "sem_nome"
    if rua and not _nome_confere(rua, nome):
        return False, "nome"
    if cidade and normalize_text(cidade) not in normalize_text(nome):
        return False, "cidade"
    if not dentro_do_rn(entrada["lat"], entrada["lon"]):
        return False, "fora_rn"
    if centro is not None:
        km = haversine_km(entrada["lat"], entrada["lon"], centro[0], centro[1])
        if km > RAIO_MAX_CIDADE_KM:
            return False, "longe"
        if km > RAIO_COMUM_KM and etapa in ETAPAS_SEM_BAIRRO and rua and nome_comum(rua):
            return False, "comum_longe"
    return True, None


def geocodificar(
    df: pd.DataFrame,
    buscar: Buscar,
    cache: dict,
    enderecos: dict[str, dict] | None = None,
    auditoria: list | None = None,
) -> pd.DataFrame:
    """Geocodifica cada imóvel no primeiro nível válido da cascata.

    Um imóvel cuja consulta de rua antiga já está no cache (formato ``[lat, lon]``) continua
    ``rua`` com as mesmas coordenadas, antes de qualquer outra etapa.
    """
    enderecos = enderecos or {}
    registro = auditoria if auditoria is not None else []

    def obter(consulta: str) -> dict | None:
        if consulta not in cache:
            cache[consulta] = buscar(consulta)
        return ler_entrada(cache[consulta])

    linhas = []
    for row in df.itertuples(index=False):
        codigo = str(getattr(row, "external_code", "")).strip()
        legada = chave_legada(row.title, row.neighborhood, row.city)
        antiga = ler_entrada(cache.get(legada)) if legada else None
        if antiga and antiga["legado"] and dentro_do_rn(antiga["lat"], antiga["lon"]):
            lat, lon = deslocar(row.prop_id, antiga["lat"], antiga["lon"], "rua")
            linhas.append({"prop_id": row.prop_id, "lat": lat, "lon": lon, "precisao_geo": "rua"})
            registro.append(
                {"prop_id": row.prop_id, "aceito": True, "etapa": "legado", "exato": False}
            )
            continue
        centro = None
        for et in cascata_para(row.title, row.neighborhood, row.city, enderecos.get(codigo)):
            entrada = obter(et["consulta"])
            if entrada is not None and not dentro_do_rn(entrada["lat"], entrada["lon"]):
                cache[et["consulta"]] = None
                registro.append({"prop_id": row.prop_id, "etapa": et["etapa"], "motivo": "fora_rn"})
                entrada = None
            if entrada is not None and et["etapa"] in ETAPAS_RUA:
                if centro is None:
                    c = obter(f"{row.city}, RN, Brasil")
                    centro = (c["lat"], c["lon"]) if c else None
                ok, motivo = validar_acerto(entrada, centro, et["etapa"], et["rua"], row.city)
                if not ok:
                    registro.append(
                        {
                            "prop_id": row.prop_id,
                            "etapa": et["etapa"],
                            "motivo": motivo,
                            "nome": entrada["nome"],
                        }
                    )
                    entrada = None
            if entrada is None:
                continue
            exato = et["etapa"] == "numero" and entrada["tipo"] in TIPOS_EDIFICACAO
            if exato:
                lat, lon = round(entrada["lat"], 6), round(entrada["lon"], 6)
            else:
                lat, lon = deslocar(row.prop_id, entrada["lat"], entrada["lon"], et["precisao"])
            linhas.append(
                {"prop_id": row.prop_id, "lat": lat, "lon": lon, "precisao_geo": et["precisao"]}
            )
            registro.append(
                {
                    "prop_id": row.prop_id,
                    "aceito": True,
                    "etapa": et["etapa"],
                    "exato": exato,
                    "nome": entrada["nome"],
                    "consulta": et["consulta"],
                    "lat": entrada["lat"],
                    "lon": entrada["lon"],
                    "centro": centro,
                }
            )
            break
    return pd.DataFrame(linhas, columns=["prop_id", "lat", "lon", "precisao_geo"])


def _parametros(consulta: str) -> dict:
    base = {
        "format": "jsonv2",
        "limit": 1,
        "countrycodes": "br",
        "viewbox": VIEWBOX,
        "bounded": 1,
    }
    if consulta.startswith("estruturada|"):
        _, rua, cidade, estado, pais = consulta.split("|")
        return {**base, "street": rua, "city": cidade, "state": estado, "country": pais}
    return {**base, "q": consulta}


def buscar_nominatim(consulta: str) -> dict | None:
    """Consulta o Nominatim (1 req/s); uma nova tentativa após 5 s em caso de erro.

    Devolve ``{lat, lon, tipo, categoria, nome}`` ou ``None`` (sem resultado ou resposta
    malformada).
    """
    params = _parametros(consulta)
    for tentativa in range(2):
        try:
            resp = requests.get(
                NOMINATIM_URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=30
            )
            resp.raise_for_status()
            dados = resp.json()
            time.sleep(1.1)
            try:
                item = dados[0]
                return {
                    "lat": float(item["lat"]),
                    "lon": float(item["lon"]),
                    "tipo": item.get("addresstype"),
                    "categoria": item.get("category"),
                    "nome": item.get("display_name"),
                }
            except (KeyError, IndexError, TypeError, ValueError):
                return None
        except (requests.RequestException, ValueError):
            if tentativa == 1:
                raise
            time.sleep(5)
    return None  # inalcançável


def _salvar_consultas(cache: dict) -> None:
    CONSULTAS_JSON.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="só conta as requisições novas")
    ap.add_argument(
        "--offline",
        action="store_true",
        help="sem rede: consulta ausente do cache = sem resultado (não é gravada)",
    )
    ap.add_argument("--auditoria", help="grava o registro de decisões (JSON) neste caminho")
    args = ap.parse_args()
    df = pd.read_csv(CATALOGO_CSV, dtype={"external_code": str})
    enderecos = carregar_enderecos_caixa()
    cache: dict = {}
    if CONSULTAS_JSON.exists():
        cache = json.loads(CONSULTAS_JSON.read_text(encoding="utf-8"))
    if args.dry_run:
        faltantes: set[str] = set()

        def contar(consulta: str) -> None:
            faltantes.add(consulta)

        geocodificar(df, contar, dict(cache), enderecos)
        print(f"requisições novas (máximo, supondo que todas falhem): {len(faltantes)}")
        return
    novas = 0
    puladas: set[str] = set()

    def buscar(consulta: str) -> dict | None:
        nonlocal novas
        if args.offline:
            puladas.add(consulta)
            return None
        resultado = buscar_nominatim(consulta)
        cache[consulta] = resultado
        novas += 1
        if novas % SALVAR_A_CADA == 0:
            _salvar_consultas(cache)
            print(f"{novas} consultas novas", flush=True)
        return resultado

    auditoria: list = []
    try:
        geo = geocodificar(df, buscar, cache, enderecos, auditoria)
    finally:
        if not args.offline:
            _salvar_consultas(cache)
    geo = geo.sort_values("prop_id").reset_index(drop=True)
    geo.to_csv(SAIDA_CSV, index=False)
    if args.auditoria:
        Path(args.auditoria).write_text(json.dumps(auditoria, ensure_ascii=False), encoding="utf-8")
    print(geo["precisao_geo"].value_counts().to_dict())
    if puladas:
        print(f"consultas ausentes do cache, tratadas como sem resultado: {len(puladas)}")
    print(f"sem localização: {len(df) - len(geo)} de {len(df)}; consultas novas: {novas}")


if __name__ == "__main__":
    main()
