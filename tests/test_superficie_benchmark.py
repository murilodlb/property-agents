"""A superfície de ferramentas vista por agentes e juiz é idêntica à da `main`.

O fixture ``superficie_ferramentas_main.json`` foi gerado rodando o ``MCPToolkit`` contra o
servidor do commit ``e6e9bb1`` (merge-base com a `main`). Se este teste falhar, o benchmark
deixou de ser o mesmo experimento: corrija o código, não o fixture.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from src.agents import MCPToolkit
from src.agents.mcp_tools import BENCHMARK_TOOL_NAMES
from src.judge import READ_ONLY_MCP_TOOLS

FIXTURE = Path(__file__).parent / "superficie_ferramentas_main.json"


def _superficie_atual() -> list[dict[str, Any]]:
    async def _go() -> list[dict[str, Any]]:
        async with MCPToolkit() as tk:
            return [
                {"name": t.name, "description": t.description, "args_schema": t.args_schema}
                for t in tk.tools
            ]

    triples = asyncio.run(_go())
    # normaliza (ordem de chaves, tuplas) como no fixture
    return json.loads(json.dumps(triples, sort_keys=True, ensure_ascii=False, default=str))


def test_superficie_dos_agentes_igual_a_main() -> None:
    esperado = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert len(esperado) == 6
    atual = _superficie_atual()
    assert [t["name"] for t in atual] == [t["name"] for t in esperado]
    for a, e in zip(atual, esperado, strict=True):
        assert a == e, f"superfície de '{e['name']}' difere da main"


def test_juiz_ve_somente_as_seis_ferramentas_originais() -> None:
    assert READ_ONLY_MCP_TOOLS == frozenset(BENCHMARK_TOOL_NAMES)
    assert len(READ_ONLY_MCP_TOOLS) == 6


def test_superficie_do_juiz_igual_a_main() -> None:
    from src.judge import JudgeConfig, MCPJudge

    async def _go() -> list[dict[str, Any]]:
        async with MCPJudge(JudgeConfig.from_env()) as juiz:
            return list(juiz._tools)

    atual = json.loads(json.dumps(asyncio.run(_go()), sort_keys=True, default=str))
    esperado = json.loads((Path(__file__).parent / "superficie_juiz_main.json").read_text("utf-8"))
    assert [t["name"] for t in atual] == [t["name"] for t in esperado]
    for a, e in zip(atual, esperado, strict=True):
        assert a == e, f"superfície do juiz para '{e['name']}' difere da main"
