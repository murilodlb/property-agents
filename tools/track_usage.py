#!/usr/bin/env python3
"""Agrega o uso de tokens dos transcripts do Claude Code para estimar custo de desenvolvimento."""

from __future__ import annotations

import argparse
import json
import re
from datetime import UTC, datetime
from pathlib import Path


def projeto_padrao(cwd: Path | None = None) -> Path:
    """Pasta de transcripts do Claude Code para ``cwd``: caracteres não alfanuméricos viram '-'."""
    nome = re.sub(r"[^A-Za-z0-9]", "-", str((cwd or Path.cwd()).resolve()))
    return Path.home() / ".claude" / "projects" / nome


CAMPOS = {
    "entrada": "input_tokens",
    "saida": "output_tokens",
    "cache_escrita": "cache_creation_input_tokens",
    "cache_leitura": "cache_read_input_tokens",
}


def agregar(paths: list[Path]) -> dict:
    mensagens: dict[str, dict] = {}
    chamadas_subagente = 0
    compactacoes = 0
    for path in paths:
        anterior_foi_compactacao = False
        for bruta in path.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                linha = json.loads(bruta)
            except json.JSONDecodeError:
                continue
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
            blocos = msg.get("content") or []
            agentes = sum(
                1
                for b in blocos
                if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Agent"
            )
            previo = mensagens.get(mid, {"agentes": 0})
            mensagens[mid] = {
                "modelo": msg.get("model") or "desconhecido",
                "usage": msg["usage"],
                "agentes": previo["agentes"] + agentes,
            }
    por_modelo: dict[str, dict[str, int]] = {}
    for m in mensagens.values():
        acc = por_modelo.setdefault(m["modelo"], {"requisicoes": 0, **{k: 0 for k in CAMPOS}})
        acc["requisicoes"] += 1
        for nome, chave in CAMPOS.items():
            acc[nome] += int(m["usage"].get(chave) or 0)
        chamadas_subagente += m["agentes"]
    return {
        "por_modelo": por_modelo,
        "chamadas_subagente": chamadas_subagente,
        "compactacoes": compactacoes,
        "arquivos": len(paths),
    }


def renderizar(r: dict, precos: dict[str, float] | None) -> str:
    agora = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    out = [
        "# Uso de tokens no desenvolvimento do dashboard",
        "",
        f"Gerado em {agora} a partir de {r['arquivos']} transcript(s).",
        "",
        f"- Chamadas a subagentes: {r['chamadas_subagente']}",
        f"- Compactações (resets da janela de contexto): {r['compactacoes']}",
        "",
        "| Modelo | Requisições | Entrada | Saída | Cache (escrita) | Cache (leitura) |"
        + (" Custo estimado |" if precos else ""),
        "|---|---|---|---|---|---|" + ("---|" if precos else ""),
    ]
    for modelo, m in sorted(r["por_modelo"].items()):
        linha = (
            f"| {modelo} | {m['requisicoes']} | {m['entrada']} | {m['saida']} "
            f"| {m['cache_escrita']} | {m['cache_leitura']} |"
        )
        if precos:
            custo = sum(m[k] * precos[k] for k in CAMPOS) / 1_000_000
            linha += f" US$ {custo:.2f} |"
        out.append(linha)
    if not precos:
        out += [
            "",
            "Custo não calculado: informe os preços por milhão de tokens com "
            "`--preco-entrada`, `--preco-saida`, `--preco-cache-escrita` e "
            "`--preco-cache-leitura`.",
        ]
    return "\n".join(out) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--projeto", type=Path, default=None, help="padrão: derivado do diretório atual"
    )
    ap.add_argument("--saida", type=Path, default=Path("dev/cost/usage.md"))
    for nome in CAMPOS:
        ap.add_argument(f"--preco-{nome.replace('_', '-')}", type=float, default=None)
    args = ap.parse_args()
    if args.projeto is None:
        args.projeto = projeto_padrao()
    valores = {k: getattr(args, f"preco_{k}") for k in CAMPOS}
    precos = valores if all(v is not None for v in valores.values()) else None
    relatorio = renderizar(agregar(sorted(args.projeto.rglob("*.jsonl"))), precos)
    args.saida.parent.mkdir(parents=True, exist_ok=True)
    args.saida.write_text(relatorio, encoding="utf-8")
    print(relatorio)


if __name__ == "__main__":
    main()
