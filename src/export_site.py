#!/usr/bin/env python3
"""Exporta catálogo, resultados do benchmark e fixture de testes JS para o site estático."""

from __future__ import annotations

import argparse
import json
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any, cast

import pandas as pd

from src.catalog import clean_value, load_catalog, normalize_text
from src.geo import FUSO_RN, load_geocodes, posicao_solar, resumo_solar

RAIZ = Path(__file__).resolve().parent.parent
DIR_RESULTADOS = RAIZ / "hpc_results"
DIR_DADOS_SITE = RAIZ / "docs" / "data"
ARQ_REFERENCIA = RAIZ / "tests" / "js" / "referencia.json"

LIMITE_TEXTO = 1500
LIMITE_DETALHE = 600

NOTA_FIDELIDADE = (
    "A ordem e o conteúdo das mensagens vêm dos registros; a duração de cada passo é a "
    "latência total dividida igualmente, e o retorno das ferramentas não foi gravado."
)

SISTEMAS: dict[str, dict[str, Any]] = {
    "langgraph_unico": {
        "nome": "Agente único",
        "nos": ["usuario", "agente_unico", "mcp"],
    },
    "langgraph_verificador": {
        "nome": "Gerador + verificador",
        "nos": ["usuario", "gerador", "verificador", "mcp"],
    },
    "langgraph_supervisor": {
        "nome": "Supervisor + especialistas",
        "nos": [
            "usuario",
            "supervisor",
            "pesquisador_mercado",
            "analista_imoveis",
            "analista_financeiro",
            "mcp",
        ],
    },
}


def _eh_leilao(fonte: Any, modalidade: Any) -> bool:
    """Mesma regra ``is_auction`` de ``simular_compra_financiamento``."""
    modalidade_norm = normalize_text(modalidade)
    return normalize_text(fonte) == "caixa" and (
        "leilao" in modalidade_norm or "licitacao" in modalidade_norm
    )


def _numero(valor: Any, casas: int | None = None) -> Any:
    valor = clean_value(valor)
    if valor is None:
        return None
    if casas is not None:
        return round(float(valor), casas)
    return valor


def _inteiro(valor: Any) -> int | None:
    valor = clean_value(valor)
    return None if valor is None else int(valor)


def _texto(valor: Any) -> str | None:
    valor = clean_value(valor)
    return None if valor is None else str(valor)


def _cortar(texto: Any, limite: int) -> str:
    texto = "" if texto is None else str(texto)
    return texto if len(texto) <= limite else texto[:limite] + "…"


def _escrever_json(caminho: Path, dados: Any) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_text(
        json.dumps(dados, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )


# ---------------------------------------------------------------- imóveis


def montar_imoveis() -> dict[str, Any]:
    catalogo = load_catalog()
    geo = load_geocodes()
    imoveis: list[dict[str, Any]] = []
    sem_localizacao = 0
    for linha_raw in catalogo.itertuples(index=False):
        linha = cast(Any, linha_raw)
        prop_id = linha.prop_id
        lat = lon = precisao = None
        if prop_id in geo.index:
            g = geo.loc[prop_id]
            if pd.notna(g["lat"]) and pd.notna(g["lon"]):
                lat, lon = round(float(g["lat"]), 6), round(float(g["lon"]), 6)
                precisao = _texto(g["precisao_geo"])
        if lat is None:
            sem_localizacao += 1
        aceita = clean_value(linha.accepts_financing)
        imoveis.append(
            {
                "id": prop_id,
                "fonte": _texto(linha.source),
                "segmento": _texto(linha.market_segment),
                "tipo": _texto(linha.prop_type),
                "cidade": _texto(linha.city),
                "bairro": _texto(linha.neighborhood),
                "titulo": _texto(linha.title),
                "preco": _numero(linha.price_brl, 2),
                "avaliacao": _numero(linha.appraisal_value_brl, 2),
                "desconto_pct": _numero(linha.discount_pct, 2),
                "area_m2": _numero(linha.area_m2, 2),
                "quartos": _inteiro(linha.bedrooms),
                "banheiros": _inteiro(linha.bathrooms),
                "vagas": _inteiro(linha.garage_spots),
                "preco_m2": _numero(linha.price_per_m2, 2),
                "ref_m2": _numero(linha.ref_m2_brl, 2),
                "nivel_ref": _texto(linha.ref_level),
                "p_vp_mercado": _numero(linha.p_vp_mercado, 2),
                "p_vp_caixa": _numero(linha.p_vp_caixa, 2),
                "aceita_financiamento": None if aceita is None else bool(aceita),
                "modalidade": _texto(linha.sale_modality),
                "leilao": _eh_leilao(linha.source, linha.sale_modality),
                "url": _texto(linha.url),
                "lat": lat,
                "lon": lon,
                "precisao_geo": precisao,
            }
        )
    p95 = cast(float, catalogo["price_per_m2"].dropna().quantile(0.95))
    return {
        "gerado_em": date.today().isoformat(),
        "total": len(imoveis),
        "sem_localizacao": sem_localizacao,
        "estatisticas": {"preco_m2_p95": round(float(p95), 2)},
        "imoveis": imoveis,
    }


# -------------------------------------------------------------- benchmark


def _par_chamada_retorno(agente: str, chamada: dict[str, Any]) -> list[dict[str, str]]:
    argumentos = json.dumps(chamada.get("argumentos", {}), ensure_ascii=False)
    return [
        _passo(agente, "mcp", "chamada_ferramenta", chamada["ferramenta"], argumentos),
        _passo("mcp", agente, "retorno_ferramenta", chamada["ferramenta"], ""),
    ]


def _passo(de: str, para: str, tipo: str, rotulo: str, detalhe: Any) -> dict[str, str]:
    return {
        "de": de,
        "para": para,
        "tipo": tipo,
        "rotulo": rotulo,
        "detalhe": _cortar(detalhe, LIMITE_DETALHE),
    }


def montar_passos(
    sistema: str,
    pergunta: dict[str, Any],
    execucao: dict[str, Any],
    trajetoria: dict[str, Any],
) -> list[dict[str, str]]:
    """Reconstrói a sequência de mensagens de uma execução a partir dos registros."""
    detalhes = trajetoria.get("detalhes") or {}
    chamadas = detalhes.get("chamadas_ferramentas") or []
    resposta = execucao.get("resposta") or ""
    texto_pergunta = pergunta["q"]

    if sistema == "langgraph_unico":
        passos = [_passo("usuario", "agente_unico", "pergunta", "Pergunta", texto_pergunta)]
        for c in chamadas:
            passos += _par_chamada_retorno("agente_unico", c)
        passos.append(_passo("agente_unico", "usuario", "resposta", "Resposta", resposta))
        return passos

    if sistema == "langgraph_verificador":
        passos = [_passo("usuario", "gerador", "pergunta", "Pergunta", texto_pergunta)]
        for c in chamadas:
            passos += _par_chamada_retorno("gerador", c)
        vereditos = detalhes.get("vereditos") or []
        for i, v in enumerate(vereditos):
            aprovado = bool(v.get("aprovado"))
            passos.append(_passo("gerador", "verificador", "rascunho", "Rascunho", ""))
            partes = "; ".join(str(p) for p in v.get("problemas") or [])
            instrucoes = str(v.get("instrucoes_correcao") or "")
            detalhe = f"{partes} {instrucoes}".strip() if partes else instrucoes
            passos.append(
                _passo(
                    "verificador",
                    "gerador",
                    "veredito",
                    "Aprovado" if aprovado else "Reprovado",
                    detalhe,
                )
            )
            if not aprovado and i < len(vereditos) - 1:
                passos.append(
                    _passo("verificador", "gerador", "revisao", "Pedido de revisão", instrucoes)
                )
        passos.append(_passo("gerador", "usuario", "resposta", "Resposta", resposta))
        return passos

    if sistema == "langgraph_supervisor":
        passos = [_passo("usuario", "supervisor", "pergunta", "Pergunta", texto_pergunta)]
        relatorios = detalhes.get("relatorios") or []
        atendidos: set[str] = set()
        for i, especialista in enumerate(detalhes.get("delegacoes") or []):
            rel = relatorios[i] if i < len(relatorios) else {}
            passos.append(
                _passo(
                    "supervisor",
                    especialista,
                    "delegacao",
                    f"Delegação: {especialista}",
                    rel.get("instrucao", ""),
                )
            )
            if especialista not in atendidos:
                atendidos.add(especialista)
                for c in chamadas:
                    if c.get("agente") == especialista:
                        passos += _par_chamada_retorno(especialista, c)
            passos.append(
                _passo(
                    especialista, "supervisor", "relatorio", "Relatório", rel.get("relatorio", "")
                )
            )
        for c in chamadas:
            if c.get("agente") not in atendidos:
                passos += _par_chamada_retorno(c.get("agente") or "supervisor", c)
        passos.append(_passo("supervisor", "usuario", "resposta", "Resposta", resposta))
        return passos

    raise ValueError(f"Sistema desconhecido: {sistema}")


def _ler_jsonl_ultimo(caminho: Path) -> dict[tuple[str, int], dict[str, Any]]:
    """Indexa por (sistema, pergunta_id); em caso de repetição, vale a última ocorrência."""
    registros: dict[tuple[str, int], dict[str, Any]] = {}
    with caminho.open(encoding="utf-8") as f:
        for linha in f:
            if linha.strip():
                r = json.loads(linha)
                registros[(r["sistema"], int(r["pergunta_id"]))] = r
    return registros


def montar_benchmark(dir_resultados: Path) -> dict[str, Any]:
    from src.questions import PERGUNTAS

    dir_resultados = Path(dir_resultados)
    csv = pd.read_csv(dir_resultados / "benchmark_60_execucoes.csv")
    csv["acerto"] = csv["acerto_juiz"].astype(str).str.lower().eq("true")
    execucoes = _ler_jsonl_ultimo(dir_resultados / "executions.jsonl")
    trajetorias = _ler_jsonl_ultimo(dir_resultados / "trajetorias.jsonl")
    ids_catalogo = set(load_catalog()["prop_id"])

    sistemas = []
    for sid, meta in SISTEMAS.items():
        sub = csv[csv["sistema"] == sid]
        n = len(sub)
        sistemas.append(
            {
                "id": sid,
                "nome": meta["nome"],
                "num_agentes": len(meta["nos"]) - 2,
                "nos": meta["nos"],
                "execucoes": n,
                "acertos": int(cast(Any, sub["acerto"].sum())),
                "taxa_acerto": round(100.0 * float(cast(Any, sub["acerto"].mean())), 1),
                "taxa_alucinacao": round(
                    100.0 * float(cast(Any, (sub["veredito_detalhado"] == "alucinacao").mean())),
                    1,
                ),
                "latencia_media": round(float(cast(Any, sub["latencia_segundos"].mean())), 2),
                "tokens_medios": round(
                    float(cast(Any, (sub["tokens_entrada"] + sub["tokens_saida"]).mean())), 1
                ),
                "chamadas_modelo_media": round(float(cast(Any, sub["chamadas_modelo"].mean())), 2),
            }
        )

    categorias: dict[str, dict[str, Any]] = {}
    perguntas = []
    for p in PERGUNTAS:
        cat = categorias.setdefault(
            p["categoria"],
            {"categoria": p["categoria"], "total": 0, "acertos": dict.fromkeys(SISTEMAS, 0)},
        )
        cat["total"] += 1
        por_sistema: dict[str, Any] = {}
        for sid in SISTEMAS:
            linha = csv[(csv["sistema"] == sid) & (csv["pergunta_id"] == p["id"])].iloc[0]
            chave = (sid, p["id"])
            execucao = execucoes.get(chave, {"resposta": linha["resposta_agente"]})
            if not execucao.get("resposta"):
                execucao = {**execucao, "resposta": _texto(linha["resposta_agente"]) or ""}
            resposta = execucao["resposta"]
            if linha["acerto"]:
                cat["acertos"][sid] += 1
            citados: list[str] = []
            for m in re.findall(r"\br\d{3,4}\b", resposta):
                if m in ids_catalogo and m not in citados:
                    citados.append(m)
            latencia = round(float(linha["latencia_segundos"]), 2)
            passos = montar_passos(sid, p, execucao, trajetorias.get(chave, {}))
            if not latencia > 0 or not passos:
                raise ValueError(
                    f"Execução inválida ({sid}, pergunta {p['id']}): latencia={latencia} "
                    f"e {len(passos)} passos; esperado latencia > 0 e ao menos um passo."
                )
            por_sistema[sid] = {
                "veredito": linha["veredito_detalhado"],
                "acerto": bool(linha["acerto"]),
                "justificativa": _cortar(_texto(linha["justificativa_juiz"]), LIMITE_TEXTO),
                "latencia": latencia,
                "tokens_entrada": int(linha["tokens_entrada"]),
                "tokens_saida": int(linha["tokens_saida"]),
                "chamadas_modelo": int(linha["chamadas_modelo"]),
                "resposta": _cortar(resposta, LIMITE_TEXTO),
                "imoveis_citados": citados,
                "passos": passos,
            }
        perguntas.append(
            {
                "id": p["id"],
                "categoria": p["categoria"],
                "texto": p["q"],
                "execucoes": por_sistema,
            }
        )

    return {
        "nota_fidelidade": NOTA_FIDELIDADE,
        "sistemas": sistemas,
        "categorias": list(categorias.values()),
        "perguntas": perguntas,
    }


# ------------------------------------------------------------- referência


def montar_referencia() -> dict[str, Any]:
    from mcp_server import server

    cidades = {"Natal": (-5.79, -35.21), "Mossoró": (-5.19, -37.34)}
    datas = [date(2026, 3, 20), date(2026, 6, 21), date(2026, 12, 21)]
    sol = []
    for lat, lon in cidades.values():
        for dia in datas:
            for hora in (7, 15):
                momento = datetime(dia.year, dia.month, dia.day, hora, 0, tzinfo=FUSO_RN)
                sol.append(
                    {
                        "iso": momento.isoformat(),
                        "lat": lat,
                        "lon": lon,
                        **posicao_solar(momento, lat, lon),
                    }
                )
    lat, lon = cidades["Natal"]
    resumo = [
        {"data": d.isoformat(), "lat": lat, "lon": lon, "resumo": resumo_solar(d, lat, lon)}
        for d in datas
    ]

    df = server.df
    aceita = df["accepts_financing"]
    leilao = df.apply(lambda r: _eh_leilao(r["source"], r["sale_modality"]), axis=1)
    verdadeiro = df[aceita.eq(True) & ~leilao].iloc[0]
    falso = df[aceita.eq(False) & ~leilao].iloc[0]
    nulo = df[aceita.isna() & ~leilao].iloc[0]
    de_leilao = df[leilao].iloc[0]
    padrao = {"entrada_pct": 20.0, "prazo_meses": 360, "taxa_juros_anual_pct": 10.5}
    casos = [
        (verdadeiro, {**padrao, "sistema": "SAC"}),
        (falso, {**padrao, "sistema": "SAC"}),
        (nulo, {**padrao, "sistema": "SAC"}),
        (de_leilao, {**padrao, "sistema": "SAC"}),
        (
            verdadeiro,
            {
                "entrada_pct": 30.0,
                "prazo_meses": 240,
                "taxa_juros_anual_pct": 9.0,
                "sistema": "PRICE",
            },
        ),
        (verdadeiro, {**padrao, "taxa_juros_anual_pct": 0.0, "sistema": "PRICE"}),
    ]
    financiamento = []
    for linha, params in casos:
        aceita_fin = clean_value(linha["accepts_financing"])
        entrada = {
            "preco": float(linha["price_brl"]),
            "aceita_financiamento": None if aceita_fin is None else bool(aceita_fin),
            "leilao": bool(_eh_leilao(linha["source"], linha["sale_modality"])),
            **params,
        }
        saida = server.simular_compra_financiamento(linha["prop_id"], **params)
        financiamento.append({"entrada": entrada, "saida": saida})
    return {"sol": sol, "resumo": resumo, "financiamento": financiamento}


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--only-referencia",
        action="store_true",
        help="Atualiza apenas tests/js/referencia.json sem escrever em docs/",
    )
    args = parser.parse_args(argv)
    if args.only_referencia:
        _escrever_json(ARQ_REFERENCIA, montar_referencia())
        return
    imoveis = montar_imoveis()
    _escrever_json(DIR_DADOS_SITE / "imoveis.json", imoveis)
    _escrever_json(DIR_DADOS_SITE / "benchmark.json", montar_benchmark(DIR_RESULTADOS))
    _escrever_json(ARQ_REFERENCIA, montar_referencia())
    (RAIZ / "docs" / ".nojekyll").touch()
    print(
        f"{imoveis['total']} imóveis ({imoveis['sem_localizacao']} sem localização) "
        f"exportados para {DIR_DADOS_SITE}"
    )


if __name__ == "__main__":
    main()
