#!/usr/bin/env python3
"""Agrega o uso de tokens dos transcripts do Claude Code e estima o custo de desenvolvimento.

O custo é calculado por requisição, com a tabela de preços versionada em
``tools/precos_modelos.json``: assim cada requisição paga a sua faixa (o Haiku cobra mais quando o
prompt passa do limite) e a escrita de cache de 5 min e de 1 h tem preços próprios. Saídas: um
relatório em Markdown e um JSON só com números agregados, ids de modelo e datas, lido pelo site.
"""

from __future__ import annotations

import argparse
import json
import re
from datetime import UTC, datetime
from pathlib import Path

# Categorias de tokens, na ordem em que aparecem nos relatórios.
CATEGORIAS = ("entrada", "cache_escrita_5m", "cache_escrita_1h", "cache_leitura", "saida")
ROTULOS = {
    "entrada": "Entrada",
    "cache_escrita_5m": "Escrita de cache (5 min)",
    "cache_escrita_1h": "Escrita de cache (1 h)",
    "cache_leitura": "Leitura de cache",
    "saida": "Saída",
}
OBSERVACOES = [
    "Estimativa a preço de tabela da API da Anthropic, na data da consulta dos preços. O "
    "desenvolvimento pode ter sido feito sob assinatura, com descontos ou outro contrato, então "
    "o valor pago de fato pode ser outro.",
    "Ferramentas de servidor (por exemplo buscas e leituras na web) não entram na estimativa.",
    "Requisições sem o detalhamento da escrita de cache foram tratadas como cache de 5 min.",
    "Retrato do momento em que o relatório foi gerado: sessões posteriores não estão incluídas.",
]


def projeto_padrao(cwd: Path | None = None) -> Path:
    """Pasta de transcripts do Claude Code para ``cwd``: caracteres não alfanuméricos viram '-'."""
    nome = re.sub(r"[^A-Za-z0-9]", "-", str((cwd or Path.cwd()).resolve()))
    return Path.home() / ".claude" / "projects" / nome


def carregar_precos(path: Path) -> dict:
    """Lê a tabela de preços (US$ por milhão de tokens) com fonte e data da consulta."""
    return json.loads(path.read_text(encoding="utf-8"))


def _tokens(usage: dict) -> tuple[dict[str, int], bool]:
    """Tokens por categoria de um bloco ``usage``; o booleano diz se faltou o detalhe do cache."""
    escrita = int(usage.get("cache_creation_input_tokens") or 0)
    detalhe = usage.get("cache_creation")
    if isinstance(detalhe, dict):
        e5m = int(detalhe.get("ephemeral_5m_input_tokens") or 0)
        e1h = int(detalhe.get("ephemeral_1h_input_tokens") or 0)
        sem_detalhe = False
    else:
        e5m, e1h, sem_detalhe = escrita, 0, escrita > 0
    return {
        "entrada": int(usage.get("input_tokens") or 0),
        "cache_escrita_5m": e5m,
        "cache_escrita_1h": e1h,
        "cache_leitura": int(usage.get("cache_read_input_tokens") or 0),
        "saida": int(usage.get("output_tokens") or 0),
    }, sem_detalhe


def _tabela(preco: dict, tokens: dict[str, int]) -> tuple[dict, bool]:
    """Preços que valem para a requisição: a faixa longa quando o prompt passa do limite."""
    longa = preco.get("faixa_longa")
    prompt = sum(tokens[c] for c in CATEGORIAS if c != "saida")
    if longa and prompt > longa["prompt_acima_de"]:
        return longa, True
    return preco, False


def _normalizar_ts(ts: str) -> str | None:
    try:
        instante = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None
    return instante.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ler(paths: list[Path]) -> tuple[dict[str, dict], int, list[str]]:
    """Mensagens do assistente deduplicadas por ``message.id``, compactações e carimbos de tempo."""
    mensagens: dict[str, dict] = {}
    compactacoes = 0
    instantes: list[str] = []
    for path in paths:
        anterior_foi_compactacao = False
        for bruta in path.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                linha = json.loads(bruta)
            except json.JSONDecodeError:
                continue
            if not isinstance(linha, dict):
                continue
            if isinstance(linha.get("timestamp"), str) and (
                ts := _normalizar_ts(linha["timestamp"])
            ):
                instantes.append(ts)
            tipo = linha.get("type")
            eh_compactacao = (tipo == "system" and linha.get("subtype") == "compact_boundary") or (
                tipo == "user" and linha.get("isCompactSummary") is True
            )
            if eh_compactacao and not anterior_foi_compactacao:
                compactacoes += 1
            anterior_foi_compactacao = eh_compactacao
            if tipo != "assistant":
                continue
            msg = linha.get("message") or {}
            mid = msg.get("id")
            if not mid or not msg.get("usage"):
                continue
            agentes = sum(
                1
                for b in msg.get("content") or []
                if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Agent"
            )
            previo = mensagens.get(mid, {"agentes": 0})
            # A última linha de uma mensagem traz o uso final (a saída cresce durante o streaming).
            mensagens[mid] = {
                "modelo": msg.get("model") or "desconhecido",
                "usage": msg["usage"],
                "agentes": previo["agentes"] + agentes,
            }
    return mensagens, compactacoes, instantes


def _zerado() -> dict:
    return {
        "requisicoes": 0,
        **{c: 0 for c in CATEGORIAS},
        "requisicoes_cache_sem_detalhe": 0,
        "requisicoes_faixa_longa": 0,
    }


def agregar(paths: list[Path], precos: dict) -> dict:
    """Uso e custo por modelo e totais. Modelo fora da tabela fica com ``custo`` nulo."""
    mensagens, compactacoes, instantes = _ler(paths)
    tabela = precos.get("modelos", {})
    por_modelo: dict[str, dict] = {}
    for m in mensagens.values():
        modelo = m["modelo"]
        acc = por_modelo.setdefault(modelo, _zerado())
        if modelo in tabela and "custo" not in acc:
            acc["custo"] = {c: 0.0 for c in CATEGORIAS}
        tokens, sem_detalhe = _tokens(m["usage"])
        acc["requisicoes"] += 1
        acc["requisicoes_cache_sem_detalhe"] += sem_detalhe
        for c in CATEGORIAS:
            acc[c] += tokens[c]
        if modelo in tabela:
            preco, longa = _tabela(tabela[modelo], tokens)
            acc["requisicoes_faixa_longa"] += longa
            for c in CATEGORIAS:
                acc["custo"][c] += tokens[c] * preco[c] / 1_000_000
    totais = _zerado()
    totais["custo"] = {c: 0.0 for c in CATEGORIAS}
    for acc in por_modelo.values():
        acc["tokens"] = sum(acc[c] for c in CATEGORIAS)
        custo = acc.setdefault("custo", None)
        if custo is not None:
            custo["total"] = sum(custo[c] for c in CATEGORIAS)
            for c in CATEGORIAS:
                totais["custo"][c] += custo[c]
        for chave in ("requisicoes", *CATEGORIAS, "requisicoes_cache_sem_detalhe"):
            totais[chave] += acc[chave]
        totais["requisicoes_faixa_longa"] += acc["requisicoes_faixa_longa"]
    totais["tokens"] = sum(totais[c] for c in CATEGORIAS)
    totais["custo"]["total"] = sum(totais["custo"][c] for c in CATEGORIAS)
    return {
        "por_modelo": dict(sorted(por_modelo.items())),
        "totais": totais,
        "modelos_sem_preco": sorted(m for m in por_modelo if m not in tabela),
        "chamadas_subagente": sum(m["agentes"] for m in mensagens.values()),
        "compactacoes": compactacoes,
        "transcricoes": len(paths),
        "periodo": {"inicio": min(instantes), "fim": max(instantes)} if instantes else None,
    }


def _arredondar(custo: dict | None) -> dict | None:
    return None if custo is None else {k: round(v, 6) for k, v in custo.items()}


def montar_json(r: dict, precos: dict, gerado_em: str) -> dict:
    """Dados do site: só números agregados, ids de modelo e datas (nada de caminhos ou textos)."""
    return {
        "gerado_em": gerado_em,
        "fonte": precos["fonte"],
        "consultado_em": precos["consultado_em"],
        "moeda": precos["moeda"],
        "unidade": precos["unidade"],
        "observacoes": OBSERVACOES,
        "periodo": r["periodo"],
        "transcricoes": r["transcricoes"],
        "chamadas_subagente": r["chamadas_subagente"],
        "compactacoes": r["compactacoes"],
        "modelos_sem_preco": r["modelos_sem_preco"],
        "totais": {**r["totais"], "custo": _arredondar(r["totais"]["custo"])},
        "por_modelo": {
            modelo: {**m, "custo": _arredondar(m["custo"])} for modelo, m in r["por_modelo"].items()
        },
        "precos": precos["modelos"],
    }


def _usd(v: float | None) -> str:
    return "sem preço" if v is None else f"US$ {v:,.2f}"


def renderizar(r: dict, precos: dict, gerado_em: str | None = None) -> str:
    """Relatório em Markdown: tokens, custo por categoria, preços usados e observações."""
    agora = gerado_em or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    periodo = r["periodo"]
    cab = " | ".join(ROTULOS[c] for c in CATEGORIAS)
    out = [
        "# Uso de tokens e custo estimado do desenvolvimento do dashboard",
        "",
        f"Gerado em {agora} a partir de {r['transcricoes']} transcrição(ões)"
        + (f", cobrindo de {periodo['inicio']} a {periodo['fim']}." if periodo else "."),
        "",
        f"- Custo total estimado: **{_usd(r['totais']['custo']['total'])}**",
        f"- Tokens: {r['totais']['tokens']:,} em {r['totais']['requisicoes']:,} requisições",
        f"- Chamadas a subagentes: {r['chamadas_subagente']}",
        f"- Compactações (resets da janela de contexto): {r['compactacoes']}",
        f"- Requisições sem detalhe do cache (tratadas como 5 min): "
        f"{r['totais']['requisicoes_cache_sem_detalhe']}",
        f"- Requisições na faixa de prompt longo: {r['totais']['requisicoes_faixa_longa']}",
    ]
    if r["modelos_sem_preco"]:
        out.append(
            f"- Modelos sem preço na tabela (fora do total): {', '.join(r['modelos_sem_preco'])}"
        )
    out += ["", "## Tokens por modelo", "", f"| Modelo | Requisições | {cab} | Total |"]
    out.append("|---|" + "---:|" * (len(CATEGORIAS) + 2))
    linhas = [*r["por_modelo"].items(), ("**Total**", r["totais"])]
    for modelo, m in linhas:
        valores = " | ".join(f"{m[c]:,}" for c in CATEGORIAS)
        out.append(f"| {modelo} | {m['requisicoes']:,} | {valores} | {m['tokens']:,} |")
    out += ["", "## Custo estimado por modelo (US$)", "", f"| Modelo | {cab} | Total |"]
    out.append("|---|" + "---:|" * (len(CATEGORIAS) + 1))
    for modelo, m in linhas:
        custo = m["custo"]
        if custo is None:
            out.append(f"| {modelo} |" + " sem preço |" * (len(CATEGORIAS) + 1))
            continue
        valores = " | ".join(_usd(custo[c]) for c in CATEGORIAS)
        out.append(f"| {modelo} | {valores} | {_usd(custo['total'])} |")
    out += [
        "",
        f"## Preços usados ({precos['moeda']} {precos['unidade']})",
        "",
        f"Fonte: {precos['fonte']}, consultada em {precos['consultado_em']}.",
        "",
        f"| Modelo | {cab} |",
        "|---|" + "---:|" * len(CATEGORIAS),
    ]
    for modelo, p in precos["modelos"].items():
        out.append(f"| {modelo} | " + " | ".join(f"{p[c]:g}" for c in CATEGORIAS) + " |")
        if longa := p.get("faixa_longa"):
            out.append(
                f"| {modelo} (prompt > {longa['prompt_acima_de']:,} tokens) | "
                + " | ".join(f"{longa[c]:g}" for c in CATEGORIAS)
                + " |"
            )
    out += ["", "## Observações", "", *(f"- {o}" for o in OBSERVACOES)]
    return "\n".join(out) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--projeto", type=Path, default=None, help="padrão: derivado do diretório atual"
    )
    ap.add_argument("--precos", type=Path, default=Path("tools/precos_modelos.json"))
    ap.add_argument("--saida", type=Path, default=Path("dev/cost/usage.md"))
    ap.add_argument("--saida-json", type=Path, default=Path("docs/data/custo.json"))
    args = ap.parse_args()
    if args.projeto is None:
        args.projeto = projeto_padrao()
    precos = carregar_precos(args.precos)
    r = agregar(sorted(args.projeto.rglob("*.jsonl")), precos)
    gerado_em = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    relatorio = renderizar(r, precos, gerado_em)
    args.saida.parent.mkdir(parents=True, exist_ok=True)
    args.saida.write_text(relatorio, encoding="utf-8")
    args.saida_json.parent.mkdir(parents=True, exist_ok=True)
    dados = montar_json(r, precos, gerado_em)
    args.saida_json.write_text(
        json.dumps(dados, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(relatorio)


if __name__ == "__main__":
    main()
