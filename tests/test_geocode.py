import pandas as pd
import pytest

from data.geocode_properties import (
    _nome_confere,
    carregar_enderecos_caixa,
    cascata_para,
    extrair_endereco_caixa,
    geocodificar,
    ler_entrada,
    nome_comum,
    normalizar_rua,
    rua_generica,
    validar_acerto,
)
from src.geo import haversine_km


def test_extrair_endereco_caixa() -> None:
    f = extrair_endereco_caixa
    assert f(" RUA NUBIA SANTIAGO, N. 541, LT 22, QD I ") == {
        "rua": "RUA NUBIA SANTIAGO",
        "numero": "541",
    }
    assert f("RUA PROJETADA, N. SN, LT A34 QD 01")["numero"] is None
    assert f("R PROJETADA B, N. S/N, LT 45 QD 02")["numero"] is None
    assert f("RUA CIPRIANO PACHECO, N. SN,") == {"rua": "RUA CIPRIANO PACHECO", "numero": None}
    assert f("RUA PROJETADA 7, LT 06, QD E") == {"rua": "RUA PROJETADA 7", "numero": None}
    assert f("RUA ODETE, N. 09, LT 10")["numero"] == "9"
    assert f(None) == {"rua": "", "numero": None}
    assert f(float("nan")) == {"rua": "", "numero": None}


def test_normalizar_rua() -> None:
    n = normalizar_rua
    assert n("R NOSSA SENHORA DO LEITE") == "Rua Nossa Senhora Do Leite"
    assert n("R. FALCON (ANTIGA R PROJETADA)") == "Rua Falcon"
    assert n("AV OSORIO DANTAS") == "Avenida Osorio Dantas"
    assert n("TV SAO JOAO") == "Travessa Sao Joao"
    assert n("PC DA BANDEIRA") == "Praça Da Bandeira"
    assert n("PCA DA BANDEIRA") == "Praça Da Bandeira"
    assert n("ROD RN 306") == "Rodovia Rn 306"
    assert n("EST DO SERIDO") == "Estrada Do Serido"
    assert n("AL DAS FLORES") == "Alameda Das Flores"
    assert n("RUA RUA ITAMAR MARINHO ANTIGA RUA DOMINGOS SAVIO T") == "Rua Itamar Marinho"
    assert n("RUA  OCEANIA   PROJETADA 07") == "Rua Oceania Projetada 07"
    assert n("RUA CORONEL EZEQUIEL (RUA PROJETADA 19)") == "Rua Coronel Ezequiel"
    assert n("RUA SÃO JOÃO") == "Rua São João"
    assert n("PRINCESA MARIA FRANCISCA") == ""  # sem prefixo de via reconhecível
    assert n("") == ""


def test_rua_generica() -> None:
    assert rua_generica("Rua Projetada")
    assert rua_generica("Rua Projetada 04")
    assert rua_generica("Rua Oceania Projetada 07")
    assert rua_generica("Rua A")
    assert rua_generica("Rua 1")
    assert rua_generica("Rua B2")
    assert not rua_generica("Rua Jose Norte De Medeiros")


def test_cascata_para_com_numero_e_caixa() -> None:
    end = {"rua": "R NOSSA SENHORA DO LEITE", "numero": "167"}
    c = cascata_para("Rua Nossa Senhora Do Leite", "Centro", "Assú", end)
    assert [e["etapa"] for e in c] == ["numero", "rua_bairro", "rua", "bairro", "cidade"]
    assert [e["precisao"] for e in c] == ["rua", "rua", "rua", "bairro", "cidade"]
    assert c[0]["consulta"] == "estruturada|167 Rua Nossa Senhora Do Leite|Assú|RN|Brasil"
    assert c[1]["consulta"] == "Rua Nossa Senhora Do Leite, Centro, Assú, RN, Brasil"
    assert c[2]["consulta"] == "Rua Nossa Senhora Do Leite, Assú, RN, Brasil"
    assert c[3]["consulta"] == "Centro, Assú, RN, Brasil"
    assert c[4]["consulta"] == "Assú, RN, Brasil"


def test_cascata_para_sem_numero_e_generica() -> None:
    sem = cascata_para("Rua X", "Centro", "Natal", {"rua": "RUA JOSE LIMA", "numero": None})
    assert [e["etapa"] for e in sem] == ["rua_bairro", "rua", "bairro", "cidade"]
    gen = cascata_para("Rua Projetada", "Centro", "Natal", {"rua": "RUA PROJETADA", "numero": "9"})
    assert [e["etapa"] for e in gen] == ["rua_bairro", "bairro", "cidade"]


def test_cascata_para_imobiliaria_e_sem_bairro() -> None:
    c = cascata_para("Candelária - Natal - RN", "Candelária", "Natal", None)
    assert [e["etapa"] for e in c] == ["bairro", "cidade"]
    assert [e["etapa"] for e in cascata_para("Lote 3", float("nan"), "Natal", None)] == ["cidade"]
    c = cascata_para("Rua Joao Da Silva (Antiga R Projetada 93)", "Centro", "Assú", None)
    assert c[0]["consulta"] == "Rua Joao Da Silva, Centro, Assú, RN, Brasil"
    # sem bairro, a consulta de rua com bairro é omitida (a sem bairro a substitui)
    c = cascata_para("Rua Joao Da Silva", float("nan"), "Assú", None)
    assert [e["etapa"] for e in c] == ["rua", "cidade"]


def test_carregar_enderecos_caixa(tmp_path) -> None:
    arq = tmp_path / "lista.csv"
    arq.write_bytes(
        (
            "Lista de Imóveis da Caixa\n\n"
            "N° do imóvel;UF;Cidade ;Bairro;Endereço;Preço\n"
            " 123 ;RN;NATAL;X; RUA JOSE, N. 10, LT 1;1\n"
            "456;RN;NATAL;X;RUA SEM NUMERO, N. SN;1\n"
        ).encode("latin-1")
    )
    d = carregar_enderecos_caixa(arq)
    assert d["123"] == {"rua": "RUA JOSE", "numero": "10"}
    assert d["456"]["numero"] is None


def test_ler_entrada_dos_dois_formatos() -> None:
    assert ler_entrada(None) is None
    antigo = ler_entrada([-5.8, -35.2])
    assert antigo == {
        "lat": -5.8,
        "lon": -35.2,
        "tipo": None,
        "categoria": None,
        "nome": None,
        "legado": True,
    }
    novo = ler_entrada(
        {"lat": -5.8, "lon": -35.2, "tipo": "house", "categoria": "building", "nome": "10, Rua X"}
    )
    assert novo["tipo"] == "house" and novo["legado"] is False
    assert ler_entrada((-5.8, -35.2))["legado"] is True


def _e(tipo, categoria="highway", lat=-5.79, lon=-35.21):
    return ler_entrada({"lat": lat, "lon": lon, "tipo": tipo, "categoria": categoria, "nome": "n"})


def test_validar_acerto() -> None:
    centro = (-5.79, -35.20)
    assert validar_acerto(_e("road"), centro, "rua") == (True, None)
    assert validar_acerto(_e("house", "building"), centro, "numero") == (True, None)
    assert validar_acerto(_e("neighbourhood", "place"), centro, "rua")[1] == "tipo"
    assert validar_acerto(_e("city", "boundary"), centro, "rua_bairro")[1] == "tipo"
    assert validar_acerto(_e("road", lat=-23.5, lon=-46.6), centro, "rua")[1] == "fora_rn"
    assert validar_acerto(_e("road", lat=-5.50), centro, "rua")[1] == "longe"  # ~32 km
    assert validar_acerto(ler_entrada([-5.5, -35.2]), centro, "rua_bairro") == (
        True,
        None,
    )
    assert validar_acerto(_e("road"), None, "rua") == (True, None)


def _df(*linhas):
    return pd.DataFrame(
        [
            {"prop_id": p, "external_code": e, "title": t, "neighborhood": b, "city": c}
            for p, e, t, b, c in linhas
        ]
    )


def test_geocodificar_cascata_validacao_e_cache() -> None:
    df = _df(
        ("r001", "1", "Rua A", "Centro", "Natal"),  # legado (consulta antiga em cache)
        (
            "r002",
            "2",
            "Rua Beta",
            "Centro",
            "Natal",
        ),  # bairro devolve tipo errado; rua sem bairro ok
        ("r003", "3", "Rua C", "Longe", "Nenhures"),  # nada: cidade inexistente
        ("r004", "4", "Rua Delta", "Centro", "Natal"),  # número casa em edificação
        ("r005", "5", "Rua Projetada", "Centro", "Natal"),  # genérica: só com bairro
        ("r006", "6", "Rua Eta", "Centro", "Natal"),  # rua em outro estado
    )
    enderecos = {
        "4": {"rua": "RUA DELTA", "numero": "12"},
        "5": {"rua": "RUA PROJETADA", "numero": None},
    }
    casa = {
        "lat": -5.80,
        "lon": -35.22,
        "tipo": "house",
        "categoria": "building",
        "nome": "12, Rua Delta, Natal",
    }
    via = {
        "lat": -5.81,
        "lon": -35.23,
        "tipo": "road",
        "categoria": "highway",
        "nome": "Rua Beta, Natal",
    }
    bairro_errado = {
        "lat": -5.70,
        "lon": -35.10,
        "tipo": "neighbourhood",
        "categoria": "place",
        "nome": "b",
    }
    respostas = {
        "Rua A, Centro, Natal, RN, Brasil": [-5.79, -35.21],
        "Rua Beta, Centro, Natal, RN, Brasil": bairro_errado,
        "Rua Beta, Natal, RN, Brasil": via,
        "estruturada|12 Rua Delta|Natal|RN|Brasil": casa,
        "Rua Projetada, Centro, Natal, RN, Brasil": None,
        "Rua Projetada, Natal, RN, Brasil": via,  # nunca deve ser aceita
        "Centro, Natal, RN, Brasil": [-5.78, -35.20],
        "Natal, RN, Brasil": [-5.79, -35.20],
        "Rua Eta, Centro, Natal, RN, Brasil": {
            "lat": -23.5,
            "lon": -46.6,
            "tipo": "road",
            "categoria": "highway",
            "nome": "Rua Eta, São Paulo",
        },
        "Rua Eta, Natal, RN, Brasil": None,
    }
    chamadas: list[str] = []

    def buscar(q: str):
        chamadas.append(q)
        return respostas.get(q)

    cache: dict = {"Rua A, Centro, Natal, RN, Brasil": [-5.79, -35.21]}
    audit: list = []
    out = geocodificar(df, buscar, cache, enderecos, audit).set_index("prop_id")
    assert out.loc["r001", "precisao_geo"] == "rua"
    assert out.loc["r002", "precisao_geo"] == "rua"
    assert "r003" not in out.index
    assert out.loc["r004", "precisao_geo"] == "rua"
    assert (out.loc["r004", "lat"], out.loc["r004", "lon"]) == (-5.80, -35.22)  # sem deslocamento
    assert out.loc["r005", "precisao_geo"] == "bairro"
    assert out.loc["r006", "precisao_geo"] == "bairro"
    assert haversine_km(-5.79, -35.21, out.loc["r001", "lat"], out.loc["r001", "lon"]) <= 0.031
    assert "Rua A, Centro, Natal, RN, Brasil" not in chamadas  # legado reaproveitado
    assert "Rua Projetada, Natal, RN, Brasil" not in chamadas  # genérica não vai à consulta (c)
    motivos = {(a["prop_id"], a["motivo"]) for a in audit if a.get("motivo")}
    assert ("r002", "tipo") in motivos and ("r006", "fora_rn") in motivos
    por_id = {a["prop_id"]: a for a in audit if a.get("aceito")}
    assert por_id["r004"]["etapa"] == "numero" and por_id["r004"]["exato"] is True
    n = len(chamadas)
    geocodificar(df, buscar, cache, enderecos)
    assert len(chamadas) == n  # segunda execução usa só o cache


def test_geocodificar_nunca_piora_rua_legada() -> None:
    # entrada antiga de rua é aceita com as mesmas coordenadas, mesmo com número disponível
    df = _df(("r001", "1", "Rua A", "Centro", "Natal"))
    cache = {"Rua A, Centro, Natal, RN, Brasil": [-5.79, -35.21]}
    out = geocodificar(
        df, lambda q: pytest.fail("sem rede"), cache, {"1": {"rua": "RUA A", "numero": "5"}}
    )
    assert out.loc[0, "precisao_geo"] == "rua"


def test_csv_commitado_nao_piora_ruas_antigas() -> None:
    """Todo imóvel com consulta de rua antiga no cache continua 'rua' nas mesmas coordenadas."""
    import json
    from typing import Any, cast

    from data.geocode_properties import CATALOGO_CSV, CONSULTAS_JSON, SAIDA_CSV, chave_legada
    from src.geo import deslocar

    cache = json.loads(CONSULTAS_JSON.read_text(encoding="utf-8"))
    geo = pd.read_csv(SAIDA_CSV).set_index("prop_id")
    catalogo = pd.read_csv(CATALOGO_CSV)
    verificados = 0
    for r_raw in catalogo.itertuples(index=False):
        r = cast(Any, r_raw)
        chave = chave_legada(r.title, r.neighborhood, r.city)
        antiga = cache.get(chave) if chave else None
        if isinstance(antiga, list):
            esperado = deslocar(r.prop_id, antiga[0], antiga[1], "rua")
            atual = geo.loc[r.prop_id]
            assert atual["precisao_geo"] == "rua"
            assert (atual["lat"], atual["lon"]) == esperado
            verificados += 1
    # At least 20% of current Caixa listings (73/304 in Dec-2026) match legacy street keys
    caixa_count = int((catalogo["source"] == "caixa").to_numpy().sum())
    assert verificados >= max(50, int(caixa_count * 0.20))


def test_validar_acerto_confere_nome_da_rua() -> None:
    centro = (-5.79, -35.20)
    boa = ler_entrada(
        {
            "lat": -5.79,
            "lon": -35.21,
            "tipo": "road",
            "categoria": "highway",
            "nome": "Rua Sebastião Nóbrega da Cunha, Centro, Extremoz, Brasil",
        }
    )
    assert validar_acerto(boa, centro, "rua", "Rua Sebastiao Nobrega Da Cunha") == (True, None)
    outra = ler_entrada(
        {
            "lat": -5.79,
            "lon": -35.21,
            "tipo": "road",
            "categoria": "highway",
            "nome": "Rua Daniel Afonso Fernandes, Coqueiros, Ceará-Mirim, Brasil",
        }
    )
    assert validar_acerto(outra, centro, "rua", "Rua Coqueiros")[1] == "nome"


def test_nome_confere_tipo_e_prefixo() -> None:
    f = _nome_confere
    # rejeitados (casos reais da revisão)
    assert not f("Rua Caicó", "Rua Caicó Futebol Clube, Mossoró, Brasil")  # 2 palavras a mais
    assert not f("Rua Augusto De Melo", "Rua Nelson Augusto de Melo, Extremoz")  # palavra à frente
    assert not f("Avenida Poços De Caldas", "Rua Poços de Caldas, Neópolis")  # tipo diferente
    assert not f("Rua Coqueiros", "Rua Daniel Afonso Fernandes, Coqueiros, Ceará-Mirim")
    assert not f("Rua Caico", None) and not f("Rua Caico", "")
    # aceitos
    assert f("Rua Sebastiao Nobrega Da Cunha", "Rua Sebastião Nóbrega da Cunha, Centro, Extremoz")
    assert f("Rua Nilcea De Sa Dantas", "RUA NILCEA DE SÁ DANTAS, Ceará-Mirim")
    assert f("Rua Joao Silva", "Rua João Silva Santos, Centro")  # 1 sobrenome a mais
    assert f("Rua Joao Silva", "Rua João Silva de Souza Lima, Centro")  # 2 a mais
    assert not f("Rua Joao Silva", "Rua João Silva de Souza Lima Neto, Centro")  # 3 a mais
    assert f("Rua Caico", "Rua Caicó Velho, Mossoró")  # uma palavra a mais num nome de uma palavra
    assert f("Rua Joao Silva", "R. João Silva, Centro") and f("Rua Joao Silva", "R João Silva, X")
    assert f("Avenida Osorio Dantas", "Av. Osório Dantas, Natal")
    assert f("Rua Joao Silva", "12, Rua João Silva, Centro")  # número na frente do nome
    assert f("Rua Joao Silva", "João Silva, Centro")  # sem tipo reconhecível: só o nome


def test_nome_comum() -> None:
    assert nome_comum("Travessa São João")
    assert nome_comum("Rua Santa Luzia")
    assert nome_comum("Rua Santo Antonio")
    assert nome_comum("Rua Nossa Senhora Do Leite")
    assert nome_comum("Rua Orquideas") and nome_comum("Rua Das Flores")
    assert not nome_comum("Rua Sebastiao Nobrega Da Cunha")
    assert not nome_comum("Rua Santiago")  # só palavras inteiras


def _r(nome, lat=-5.79, lon=-35.21, tipo="road"):
    return ler_entrada({"lat": lat, "lon": lon, "tipo": tipo, "categoria": "highway", "nome": nome})


def test_validar_acerto_cidade_e_nome_vazio() -> None:
    centro = (-5.79, -35.20)
    boa = _r("Rua X, Bairro, Natal, Rio Grande do Norte, Brasil")
    assert validar_acerto(boa, centro, "rua", "Rua X", "Natal") == (True, None)
    # outra cidade no nome devolvido (r453: Parnamirim para anúncio de Natal)
    outra = _r("Rua X, Neópolis, Parnamirim, Rio Grande do Norte, Brasil")
    assert validar_acerto(outra, centro, "rua", "Rua X", "Natal")[1] == "cidade"
    # sem acento/caixa
    assert validar_acerto(_r("Rua X, CEARA-MIRIM, Brasil"), centro, "rua", "Rua X", "Ceará-Mirim")[
        0
    ]
    assert validar_acerto(_r("Rua X, Assu, Brasil"), centro, "rua", "Rua X", "Assú")[0]
    # nome vazio ou ausente: rejeitado, salvo legado
    assert validar_acerto(_r(None), centro, "rua", "Rua X", "Natal")[1] == "sem_nome"
    assert validar_acerto(_r(""), centro, "rua", "Rua X", "Natal")[1] == "sem_nome"
    assert validar_acerto(ler_entrada([-5.79, -35.21]), centro, "rua", "Rua X", "Natal") == (
        True,
        None,
    )


def test_validar_acerto_raio_e_nomes_comuns() -> None:
    from data.geocode_properties import RAIO_COMUM_KM, RAIO_MAX_CIDADE_KM

    assert RAIO_MAX_CIDADE_KM <= 20.0 and RAIO_COMUM_KM == 5.0
    centro = (-5.79, -35.20)
    limite = RAIO_MAX_CIDADE_KM
    dentro = _r("Rua X, Natal, Brasil", lat=-5.79 + (limite - 1) / 111.2, lon=-35.20)
    fora = _r("Rua X, Natal, Brasil", lat=-5.79 + (limite + 1) / 111.2, lon=-35.20)
    assert validar_acerto(dentro, centro, "rua", "Rua X", "Natal")[0]
    assert validar_acerto(fora, centro, "rua", "Rua X", "Natal")[1] == "longe"
    # nome comum: só até 5 km, nas consultas sem bairro (r051: 13,6 km)

    def sj(km):
        return _r("Travessa São João Batista, Natal, Brasil", lat=-5.79 + km / 111.2, lon=-35.20)

    assert (
        validar_acerto(sj(13.6), centro, "numero", "Travessa São João", "Natal")[1] == "comum_longe"
    )
    assert validar_acerto(sj(13.6), centro, "rua", "Travessa São João", "Natal")[1] == "comum_longe"
    assert validar_acerto(sj(3.0), centro, "rua", "Travessa São João", "Natal") == (True, None)
    # com o bairro na consulta, vale o raio normal
    assert validar_acerto(sj(8.0), centro, "rua_bairro", "Travessa São João", "Natal")[0]
