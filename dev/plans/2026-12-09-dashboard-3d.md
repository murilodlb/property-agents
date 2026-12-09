# Dashboard 3D "Imóveis RN ao Sol" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publicar em GitHub Pages (`main` / `/docs`) um dashboard estático com mapa 3D dos 801 imóveis do RN, simulador de Sol e sombra, simulador de financiamento e uma Arena com replay animado da comunicação entre agentes; e acrescentar 3 ferramentas geoespaciais ao servidor MCP.

**Architecture:** Um pipeline Python offline geocodifica o catálogo (Nominatim + cache versionado) e exporta JSON para `docs/data/`. A página é HTML + módulos ES sem build: MapLibre GL para o mapa, Chart.js para gráficos, e módulos puros próprios (`sol.js`, `financiamento.js`, `replay.js`) testados com `node --test`. A matemática solar é a mesma em Python (`src/geo.py`) e em JS (`docs/js/sol.js`), conferida por um arquivo de referência gerado pelo Python.

**Tech Stack:** Python 3.12 (uv, pandas, requests, fastmcp, pytest), MapLibre GL JS 4.7.1 (unpkg), Chart.js 4.4.1 (cdnjs), tiles OpenFreeMap, Node 22 (`node --test`, só para testes).

**Spec:** `dev/specs/2026-12-09-dashboard-3d-design.md`

## Global Constraints

- Sem etapa de build, sem chave de API, sem servidor: tudo em `docs/` precisa funcionar servido como arquivo estático sob o caminho `/property-agents/` (use sempre caminhos relativos, nunca `/` absoluto).
- Scripts externos só de `unpkg.com` ou `cdnjs.cloudflare.com`, com versão exata.
- Textos da interface e das ferramentas MCP em PT-BR.
- Todo número exibido vem de `docs/data/*.json`; nada é inventado no front.
- As 6 ferramentas MCP existentes não mudam de comportamento; os agentes do benchmark continuam vendo apenas as 6 originais.
- Erros de ferramenta MCP são retornados como `{"erro": "..."}`, sem exceção (padrão atual de `mcp_server/server.py`).
- Fuso fixo do RN: UTC−3, sem horário de verão.
- Caixa delimitadora do RN: latitude −7.0 a −4.7, longitude −38.7 a −34.9.
- Nominatim: no máximo 1 requisição por segundo, `User-Agent: property-agents-rn-dashboard/0.1 (projeto academico)`. Não incluir nome nem e-mail de ninguém.
- Desvio deliberado da spec: em vez de carregar a biblioteca SunCalc por CDN, `docs/js/sol.js` porta o mesmo algoritmo (40 linhas), para ser testável em Node e idêntico ao Python.
- Ruff (`line-length = 100`) e a suíte existente (`uv run pytest -m "not live_judge"`) devem passar ao fim de cada tarefa.
- Commits em português, terminando com `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `tools/track_usage.py` | Agrega tokens, chamadas de subagente e compactações dos transcripts → `dev/cost/usage.md` |
| `src/geo.py` | Haversine, deslocamento determinístico, posição solar, resumo solar, carga do cache de coordenadas |
| `data/geocode_properties.py` | Geocodifica o catálogo no Nominatim com cache → `data/geocode_cache.csv`, `data/geocode_queries.json` |
| `mcp_server/server.py` | + `localizar_imovel`, `buscar_proximos`, `insolacao_imovel`; `buscar_imoveis` com `area_minima` e `deslocamento` |
| `src/export_site.py` | Gera `docs/data/imoveis.json`, `docs/data/benchmark.json`, `tests/js/referencia.json` |
| `docs/index.html`, `docs/css/styles.css` | Estrutura e estilo da página |
| `docs/js/sol.js` | Puro: posição solar, resumo solar, polígono de sombra, pontos do arco |
| `docs/js/financiamento.js` | Puro: simulação SAC/PRICE |
| `docs/js/replay.js` | Puro: linha do tempo do replay (passo ativo em um instante, contadores) |
| `docs/js/mapa.js` | MapLibre: camadas, seleção, luz, volume/sombra/arco, tour |
| `docs/js/painel.js` | Filtros, ficha, abas Sol e Financiamento |
| `docs/js/arena.js` | Cartões, gráficos e animação SVG do replay |
| `docs/js/main.js` | Carga dos JSON, estado compartilhado, ligação entre módulos |
| `tests/test_geo.py`, `tests/test_geocode.py`, `tests/test_geo_tools.py`, `tests/test_export_site.py`, `tests/test_track_usage.py` | pytest |
| `tests/js/*.test.mjs` | `node --test` para os módulos puros |

---

### Task 1: Rastreamento de custo (`tools/track_usage.py`)

Feito primeiro para medir todo o desenvolvimento.

**Files:**
- Create: `tools/track_usage.py`, `tests/test_track_usage.py`, `dev/cost/usage.md` (gerado)

**Interfaces:**
- Produces: `agregar(paths: list[Path]) -> dict` e CLI `uv run python tools/track_usage.py [--projeto DIR] [--saida dev/cost/usage.md] [--preco-entrada X --preco-saida X --preco-cache-escrita X --preco-cache-leitura X]` (preços em US$ por milhão de tokens; sem preços, o relatório traz só tokens).

Formato do transcript (verificado): cada linha é um JSON. Linhas `type == "assistant"` têm `message.id`, `message.model`, `message.usage` com `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, e `isSidechain`. A mesma `message.id` aparece em várias linhas (uma por bloco) com o mesmo `usage`: conte cada id uma vez, ficando com a última ocorrência. Chamadas de subagente são blocos `tool_use` com `name == "Agent"` em `message.content`. Compactação: linha com `type == "system"` e `subtype == "compact_boundary"`, ou linha `type == "user"` com `isCompactSummary == true`. Transcripts de subagentes ficam em subpastas da sessão (`<sessão>/**/*.jsonl`).

- [ ] **Step 1: Teste que falha**

```python
# tests/test_track_usage.py
import json
from pathlib import Path

from tools.track_usage import agregar, renderizar


def _linha(**kw):
    return json.dumps(kw)


def test_agrega_sem_contar_id_duplicado(tmp_path: Path) -> None:
    uso = {"input_tokens": 10, "output_tokens": 5,
           "cache_creation_input_tokens": 100, "cache_read_input_tokens": 1000}
    uso_final = {**uso, "output_tokens": 50}
    agente = {"type": "tool_use", "name": "Agent", "input": {}}
    f = tmp_path / "s.jsonl"
    f.write_text("\n".join([
        _linha(type="assistant", message={"id": "m1", "model": "x", "usage": uso, "content": []}),
        _linha(type="assistant", message={"id": "m1", "model": "x", "usage": uso_final,
                                          "content": [agente]}),
        _linha(type="assistant", message={"id": "m2", "model": "x", "usage": uso, "content": []}),
        _linha(type="system", subtype="compact_boundary"),
        _linha(type="user", isCompactSummary=True, message={}),
        "linha quebrada",
    ]))
    r = agregar([f])
    m = r["por_modelo"]["x"]
    assert m["requisicoes"] == 2
    assert m["entrada"] == 20 and m["saida"] == 55
    assert m["cache_escrita"] == 200 and m["cache_leitura"] == 2000
    assert r["chamadas_subagente"] == 1
    assert r["compactacoes"] == 1  # boundary e resumo adjacentes contam como um evento
    texto = renderizar(r, precos=None)
    assert "55" in texto and "Compactações" in texto and "US$" not in texto
    assert "US$" in renderizar(r, precos={"entrada": 1, "saida": 1,
                                         "cache_escrita": 1, "cache_leitura": 1})
```

- [ ] **Step 2:** `uv run pytest tests/test_track_usage.py -v` → FAIL (`ModuleNotFoundError: tools`). Crie `tools/__init__.py` vazio.

- [ ] **Step 3: Implementação**

```python
# tools/track_usage.py
#!/usr/bin/env python3
"""Agrega o uso de tokens dos transcripts do Claude Code para estimar custo de desenvolvimento."""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

PROJETO_PADRAO = (
    Path.home() / ".claude" / "projects" / "-Users-morsinaldo-Desktop-Trabalho-3-property-agents"
)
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
    anterior_foi_compactacao = False
    for path in paths:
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
                1 for b in blocos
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
        out += ["", "Custo não calculado: informe os preços por milhão de tokens com "
                "`--preco-entrada`, `--preco-saida`, `--preco-cache-escrita` e "
                "`--preco-cache-leitura`."]
    return "\n".join(out) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--projeto", type=Path, default=PROJETO_PADRAO)
    ap.add_argument("--saida", type=Path, default=Path("dev/cost/usage.md"))
    for nome in CAMPOS:
        ap.add_argument(f"--preco-{nome.replace('_', '-')}", type=float, default=None)
    args = ap.parse_args()
    valores = {k: getattr(args, f"preco_{k}") for k in CAMPOS}
    precos = valores if all(v is not None for v in valores.values()) else None
    relatorio = renderizar(agregar(sorted(args.projeto.rglob("*.jsonl"))), precos)
    args.saida.parent.mkdir(parents=True, exist_ok=True)
    args.saida.write_text(relatorio, encoding="utf-8")
    print(relatorio)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4:** `uv run pytest tests/test_track_usage.py -v` → PASS. `uv run ruff check tools tests/test_track_usage.py` → sem erros.
- [ ] **Step 5:** `uv run python tools/track_usage.py` → imprime a tabela e grava `dev/cost/usage.md`. Confira que o número de requisições é maior que zero.
- [ ] **Step 6: Commit** `git add tools tests/test_track_usage.py dev/cost && git commit -m "feat: rastreio de tokens do desenvolvimento"`

---

### Task 2: Geometria e Sol em Python (`src/geo.py`)

**Files:**
- Create: `src/geo.py`, `tests/test_geo.py`

**Interfaces:**
- Produces:
  - `FUSO_RN: timezone`, `RN_BBOX = (-7.0, -38.7, -4.7, -34.9)`, `FACHADAS = {"norte": 0.0, "leste": 90.0, "sul": 180.0, "oeste": 270.0}`, `JITTER_M = {"rua": 30.0, "bairro": 250.0, "cidade": 800.0}`
  - `dentro_do_rn(lat: float, lon: float) -> bool`
  - `haversine_km(lat1, lon1, lat2, lon2) -> float`
  - `deslocar(prop_id: str, lat: float, lon: float, precisao: str) -> tuple[float, float]`
  - `posicao_solar(momento: datetime, lat: float, lon: float) -> dict` com `azimute_graus` (0 = norte, 90 = leste, sentido horário) e `elevacao_graus`
  - `resumo_solar(dia: date, lat: float, lon: float) -> dict` com `nascer`, `por` (`"HH:MM"`), `duracao_horas`, `elevacao_maxima_graus`, `horas_sol_por_fachada` (`{"norte","leste","sul","oeste"} -> float`)
  - `load_geocodes(path: str | Path | None = None) -> pd.DataFrame` indexado por `prop_id`, colunas `lat`, `lon`, `precisao_geo`; vazio (mesmas colunas) se o arquivo não existir. Caminho padrão: `data/geocode_cache.csv` na raiz do repositório.

- [ ] **Step 1: Testes que falham**

```python
# tests/test_geo.py
from datetime import date, datetime
from pathlib import Path

import pytest

from src import geo

NATAL = (-5.79, -35.21)


def test_haversine_natal_mossoro() -> None:
    d = geo.haversine_km(-5.79, -35.21, -5.19, -37.34)
    assert 240 < d < 250
    assert geo.haversine_km(*NATAL, *NATAL) == 0.0


def test_dentro_do_rn() -> None:
    assert geo.dentro_do_rn(*NATAL)
    assert not geo.dentro_do_rn(-23.55, -46.63)


def test_deslocar_deterministico_e_limitado() -> None:
    a = geo.deslocar("r001", *NATAL, "bairro")
    assert a == geo.deslocar("r001", *NATAL, "bairro")
    assert a != geo.deslocar("r002", *NATAL, "bairro")
    assert geo.haversine_km(*NATAL, *a) <= 0.251
    assert geo.haversine_km(*NATAL, *geo.deslocar("r001", *NATAL, "rua")) <= 0.031


def test_sol_ao_meio_dia_solsticios() -> None:
    dez = geo.posicao_solar(datetime(2026, 12, 21, 11, 20, tzinfo=geo.FUSO_RN), *NATAL)
    jun = geo.posicao_solar(datetime(2026, 6, 21, 11, 20, tzinfo=geo.FUSO_RN), *NATAL)
    # Em dezembro o Sol passa ao sul de Natal; em junho, ao norte.
    assert 150 < dez["azimute_graus"] < 210
    assert jun["azimute_graus"] < 30 or jun["azimute_graus"] > 330
    assert dez["elevacao_graus"] == pytest.approx(72.35, abs=1.0)
    assert jun["elevacao_graus"] == pytest.approx(60.77, abs=1.0)


def test_sol_noite_e_data_ingenua() -> None:
    noite = geo.posicao_solar(datetime(2026, 3, 20, 0, 0), *NATAL)  # sem tz = horário do RN
    assert noite["elevacao_graus"] < -30


def test_resumo_equinocio() -> None:
    r = geo.resumo_solar(date(2026, 3, 20), *NATAL)
    assert 11.9 < r["duracao_horas"] < 12.4
    assert r["nascer"] < "05:45" and r["nascer"] > "04:55"
    assert r["elevacao_maxima_graus"] == pytest.approx(84.2, abs=1.0)
    f = r["horas_sol_por_fachada"]
    assert set(f) == {"norte", "leste", "sul", "oeste"}
    assert f["leste"] == pytest.approx(f["oeste"], abs=0.7)
    assert f["leste"] + f["oeste"] == pytest.approx(f["norte"] + f["sul"], abs=0.4)


def test_resumo_dezembro_fachada_sul_recebe_mais() -> None:
    f = geo.resumo_solar(date(2026, 12, 21), *NATAL)["horas_sol_por_fachada"]
    assert f["sul"] > f["norte"]


def test_load_geocodes(tmp_path: Path) -> None:
    vazio = geo.load_geocodes(tmp_path / "nao_existe.csv")
    assert list(vazio.columns) == ["lat", "lon", "precisao_geo"] and vazio.empty
    p = tmp_path / "g.csv"
    p.write_text("prop_id,lat,lon,precisao_geo\nr001,-5.8,-35.2,rua\n")
    g = geo.load_geocodes(p)
    assert g.loc["r001", "precisao_geo"] == "rua" and g.loc["r001", "lat"] == -5.8
```

- [ ] **Step 2:** `uv run pytest tests/test_geo.py -v` → FAIL (módulo inexistente).

- [ ] **Step 3: Implementação**

```python
# src/geo.py
#!/usr/bin/env python3
"""Geospatial helpers: distance, deterministic jitter, sun position (SunCalc algorithm)."""

from __future__ import annotations

import hashlib
import math
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd

FUSO_RN = timezone(timedelta(hours=-3))
RN_BBOX = (-7.0, -38.7, -4.7, -34.9)  # lat_min, lon_min, lat_max, lon_max
FACHADAS = {"norte": 0.0, "leste": 90.0, "sul": 180.0, "oeste": 270.0}
JITTER_M = {"rua": 30.0, "bairro": 250.0, "cidade": 800.0}
_RAIO_TERRA_KM = 6371.0088
_METROS_POR_GRAU = 111_320.0
_RAD = math.pi / 180.0
_OBLIQUIDADE = _RAD * 23.4397
_HORIZONTE_GRAUS = -0.833  # refração + raio do disco solar


def dentro_do_rn(lat: float, lon: float) -> bool:
    lat_min, lon_min, lat_max, lon_max = RN_BBOX
    return lat_min <= lat <= lat_max and lon_min <= lon <= lon_max


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * _RAIO_TERRA_KM * math.asin(min(1.0, math.sqrt(a)))


def deslocar(prop_id: str, lat: float, lon: float, precisao: str) -> tuple[float, float]:
    """Shift a point by a deterministic offset so co-located properties do not stack."""
    digest = hashlib.md5(prop_id.encode("utf-8")).digest()  # noqa: S324 - not security
    angulo = int.from_bytes(digest[:4], "big") / 2**32 * 2 * math.pi
    raio = JITTER_M[precisao] * math.sqrt(int.from_bytes(digest[4:8], "big") / 2**32)
    dlat = raio * math.cos(angulo) / _METROS_POR_GRAU
    dlon = raio * math.sin(angulo) / (_METROS_POR_GRAU * math.cos(math.radians(lat)))
    return round(lat + dlat, 6), round(lon + dlon, 6)


def posicao_solar(momento: datetime, lat: float, lon: float) -> dict[str, float]:
    """Sun compass azimuth (0=N, 90=E) and elevation in degrees. Naive datetimes are RN time."""
    if momento.tzinfo is None:
        momento = momento.replace(tzinfo=FUSO_RN)
    dias = momento.timestamp() / 86400.0 - 0.5 + 2440588 - 2451545
    anomalia = _RAD * (357.5291 + 0.98560028 * dias)
    centro = _RAD * (
        1.9148 * math.sin(anomalia) + 0.02 * math.sin(2 * anomalia) + 0.0003 * math.sin(3 * anomalia)
    )
    long_ecl = anomalia + centro + _RAD * 102.9372 + math.pi
    declinacao = math.asin(math.sin(_OBLIQUIDADE) * math.sin(long_ecl))
    ascensao = math.atan2(math.sin(long_ecl) * math.cos(_OBLIQUIDADE), math.cos(long_ecl))
    phi = _RAD * lat
    horario = _RAD * (280.16 + 360.9856235 * dias) + _RAD * lon - ascensao
    elevacao = math.asin(
        math.sin(phi) * math.sin(declinacao) + math.cos(phi) * math.cos(declinacao) * math.cos(horario)
    )
    azimute_sul = math.atan2(
        math.sin(horario), math.cos(horario) * math.sin(phi) - math.tan(declinacao) * math.cos(phi)
    )
    return {
        "azimute_graus": round((math.degrees(azimute_sul) + 180.0) % 360.0, 2),
        "elevacao_graus": round(math.degrees(elevacao), 2),
    }


def _hhmm(minuto: int) -> str:
    return f"{minuto // 60:02d}:{minuto % 60:02d}"


def resumo_solar(dia: date, lat: float, lon: float) -> dict[str, Any]:
    """Sunrise, sunset, day length, peak elevation and direct-sun hours per facade."""
    inicio = datetime(dia.year, dia.month, dia.day, tzinfo=FUSO_RN)
    acima: list[int] = []
    maxima = -90.0
    fachadas = {nome: 0.0 for nome in FACHADAS}
    for minuto in range(1440):
        pos = posicao_solar(inicio + timedelta(minutes=minuto), lat, lon)
        maxima = max(maxima, pos["elevacao_graus"])
        if pos["elevacao_graus"] > _HORIZONTE_GRAUS:
            acima.append(minuto)
        if minuto % 10 == 0 and pos["elevacao_graus"] > 0:
            for nome, normal in FACHADAS.items():
                if math.cos(math.radians(pos["azimute_graus"] - normal)) > 1e-9:
                    fachadas[nome] += 1 / 6
    if not acima:
        return {"nascer": None, "por": None, "duracao_horas": 0.0,
                "elevacao_maxima_graus": round(maxima, 2),
                "horas_sol_por_fachada": {k: 0.0 for k in FACHADAS}}
    return {
        "nascer": _hhmm(acima[0]),
        "por": _hhmm(acima[-1]),
        "duracao_horas": round(len(acima) / 60.0, 2),
        "elevacao_maxima_graus": round(maxima, 2),
        "horas_sol_por_fachada": {k: round(v, 1) for k, v in fachadas.items()},
    }


def load_geocodes(path: str | Path | None = None) -> pd.DataFrame:
    """Load ``data/geocode_cache.csv`` indexed by ``prop_id``; empty frame if missing."""
    csv = Path(path) if path else Path(__file__).resolve().parent.parent / "data" / "geocode_cache.csv"
    colunas = ["lat", "lon", "precisao_geo"]
    if not csv.is_file():
        return pd.DataFrame(columns=colunas, index=pd.Index([], name="prop_id"))
    return pd.read_csv(csv, dtype={"prop_id": str}).set_index("prop_id")[colunas]
```

- [ ] **Step 4:** `uv run pytest tests/test_geo.py -v` → PASS. Se algum limite numérico falhar por margem pequena, confira primeiro a fórmula contra o algoritmo do SunCalc (não afrouxe o teste sem entender a diferença). `uv run ruff check src/geo.py tests/test_geo.py`.
- [ ] **Step 5: Commit** `git commit -m "feat: geometria e posição solar (src/geo.py)"`

---

### Task 3: Geocodificação do catálogo

**Files:**
- Create: `data/geocode_properties.py`, `tests/test_geocode.py`
- Generated (versionados): `data/geocode_cache.csv`, `data/geocode_queries.json`

**Interfaces:**
- Consumes: `src.geo.dentro_do_rn`, `src.geo.deslocar`, `src.geo.RN_BBOX`
- Produces: `data/geocode_cache.csv` com cabeçalho `prop_id,lat,lon,precisao_geo` (coordenadas já deslocadas; `precisao_geo ∈ {rua, bairro, cidade}`; imóveis sem resultado em nenhum nível ficam fora do arquivo).
- Funções: `consultas_para(titulo, bairro, cidade) -> list[tuple[str, str]]` (pares `(precisao, consulta)` em ordem de tentativa); `geocodificar(df, buscar, cache: dict) -> pd.DataFrame`, onde `buscar(consulta: str) -> tuple[float, float] | None`.

Regras de `consultas_para`:
- Limpe o título: remova trechos entre parênteses e tudo a partir de `" - "`; normalize espaços.
- Só gere a consulta de nível `rua` se o título limpo começar (sem diferenciar maiúsculas/acentos) por `rua`, `r.`, `avenida`, `av`, `av.`, `travessa`, `alameda`, `rodovia`, `estrada` ou `praca`. Títulos de imobiliária como `"Candelária - Natal - RN"` pulam para `bairro`.
- Consultas: `"{rua}, {bairro}, {cidade}, RN, Brasil"`, `"{bairro}, {cidade}, RN, Brasil"`, `"{cidade}, RN, Brasil"`. Omita o nível `bairro` se o bairro for vazio/NaN.

Regras de `geocodificar`:
- Para cada imóvel, tente as consultas em ordem; use `cache[consulta]` se a chave existir (valor `[lat, lon]` ou `None`), senão chame `buscar` e grave o resultado no cache (inclusive `None`).
- Rejeite resultados com `dentro_do_rn` falso (trate como `None`).
- No primeiro nível com resultado, aplique `deslocar(prop_id, lat, lon, precisao)` e registre.

`buscar` real (`buscar_nominatim`): `GET https://nominatim.openstreetmap.org/search` com `params={"q": consulta, "format": "jsonv2", "limit": 1, "countrycodes": "br", "viewbox": "-38.7,-4.7,-34.9,-7.0", "bounded": 1}`, cabeçalho `User-Agent` das Global Constraints, `timeout=30`, `time.sleep(1.1)` após cada chamada; em erro HTTP ou de rede, espere 5 s e tente mais uma vez; persistindo, levante a exceção (o cache em disco preserva o progresso).

`main()`: carrega `data/real_properties.csv`, carrega `data/geocode_queries.json` se existir, roda `geocodificar` gravando o JSON de consultas a cada 25 chamadas novas e ao final, grava `data/geocode_cache.csv` ordenado por `prop_id` e imprime a contagem por `precisao_geo` e quantos ficaram sem localização.

- [ ] **Step 1: Testes que falham**

```python
# tests/test_geocode.py
import pandas as pd

from data.geocode_properties import consultas_para, geocodificar
from src.geo import haversine_km


def test_consultas_para_rua_com_parenteses() -> None:
    c = consultas_para("Rua Joao Angelo Da Fonseca (Antiga R Projetada 93)", "Centro", "Assú")
    assert c == [
        ("rua", "Rua Joao Angelo Da Fonseca, Centro, Assú, RN, Brasil"),
        ("bairro", "Centro, Assú, RN, Brasil"),
        ("cidade", "Assú, RN, Brasil"),
    ]


def test_consultas_para_titulo_de_imobiliaria_pula_rua() -> None:
    c = consultas_para("Candelária - Natal - RN", "Candelária", "Natal")
    assert [p for p, _ in c] == ["bairro", "cidade"]
    assert [p for p, _ in consultas_para("Lote 3", float("nan"), "Natal")] == ["cidade"]


def test_geocodificar_usa_fallback_cache_e_rejeita_fora_do_rn() -> None:
    df = pd.DataFrame([
        {"prop_id": "r001", "title": "Rua A", "neighborhood": "Centro", "city": "Natal"},
        {"prop_id": "r002", "title": "Rua B", "neighborhood": "Centro", "city": "Natal"},
        {"prop_id": "r003", "title": "Rua C", "neighborhood": "Longe", "city": "Nenhures"},
    ])
    respostas = {
        "Rua A, Centro, Natal, RN, Brasil": (-5.79, -35.21),
        "Rua B, Centro, Natal, RN, Brasil": (-23.5, -46.6),  # fora do RN → rejeitado
        "Centro, Natal, RN, Brasil": (-5.78, -35.20),
    }
    chamadas: list[str] = []

    def buscar(q: str):
        chamadas.append(q)
        return respostas.get(q)

    cache: dict = {}
    out = geocodificar(df, buscar, cache).set_index("prop_id")
    assert out.loc["r001", "precisao_geo"] == "rua"
    assert out.loc["r002", "precisao_geo"] == "bairro"
    assert "r003" not in out.index
    assert haversine_km(-5.79, -35.21, out.loc["r001", "lat"], out.loc["r001", "lon"]) <= 0.031
    assert cache["Rua B, Centro, Natal, RN, Brasil"] is None
    n = len(chamadas)
    geocodificar(df, buscar, cache)
    assert len(chamadas) == n  # segunda execução usa só o cache
```

Crie `data/__init__.py` vazio se o import `data.geocode_properties` falhar.

- [ ] **Step 2:** `uv run pytest tests/test_geocode.py -v` → FAIL.
- [ ] **Step 3:** Implemente `data/geocode_properties.py` conforme as regras acima (≈110 linhas; siga o estilo de `src/catalog.py`: `from __future__ import annotations`, docstrings curtas, `normalize_text` de `src.catalog` para a comparação de prefixos).
- [ ] **Step 4:** `uv run pytest tests/test_geocode.py -v` → PASS; `uv run ruff check data/geocode_properties.py`.
- [ ] **Step 5: Execução real** (em segundo plano; leva de 10 a 25 minutos): `uv run python data/geocode_properties.py`. Esperado: `data/geocode_cache.csv` com pelo menos 780 linhas e a contagem por precisão impressa. Se for interrompido, reexecute: o cache retoma. Anote no commit a contagem por precisão.
- [ ] **Step 6: Verificação dos dados**

```bash
uv run python -c "
import pandas as pd; from src.geo import dentro_do_rn
g = pd.read_csv('data/geocode_cache.csv')
assert g.prop_id.is_unique and all(dentro_do_rn(a, b) for a, b in zip(g.lat, g.lon))
print(len(g), g.precisao_geo.value_counts().to_dict())"
```

- [ ] **Step 7: Commit** `git add data tests/test_geocode.py && git commit -m "feat: geocodificação do catálogo com cache"`

---

### Task 4: Ferramentas MCP geoespaciais

**Files:**
- Modify: `mcp_server/server.py` (imports no topo; após a linha `_ID_TO_POS = {...}`; `buscar_imoveis`; novas ferramentas antes de `@mcp.resource`; `catalog_schema`; docstring do módulo)
- Modify: `src/judge.py:21` (`READ_ONLY_MCP_TOOLS`) — acrescente as 3 novas, pois todas são somente leitura
- Verify/Modify: `src/agents/mcp_tools.py` e os grupos de ferramentas em `src/agents/supervisor.py` — os agentes devem continuar recebendo exatamente as 6 ferramentas originais. Se o adaptador carrega "todas as ferramentas do servidor", adicione uma lista de permissão explícita com os 6 nomes.
- Modify: `tests/test_catalog_and_mcp.py:167` (asserção da lista de ferramentas → 9)
- Create: `tests/test_geo_tools.py`
- Modify: `README.md` seção 3 (tabela de ferramentas: 9 ferramentas, descreva as 3 novas e os novos parâmetros)

**Interfaces:**
- Consumes: `src.geo.haversine_km`, `load_geocodes`, `posicao_solar`, `resumo_solar`, `dentro_do_rn`
- Produces (funções chamáveis diretamente, como as atuais):
  - `localizar_imovel(imovel_id: str) -> dict` → `imovel_id, titulo, cidade, bairro, latitude, longitude, precisao_geo, aviso`
  - `buscar_proximos(imovel_id: str | None = None, latitude: float | None = None, longitude: float | None = None, raio_km: float = 2.0, tipo_imovel: Literal[...] | None = None, preco_maximo: float | None = None) -> dict` → `centro {latitude, longitude}, raio_km, total_encontrados, imoveis[≤5]` (cada um: campos de `_serialize_search_row` + `distancia_km`, `precisao_geo`), `aviso`
  - `insolacao_imovel(imovel_id: str, data: str, hora: str | None = None) -> dict` → `imovel_id, data, latitude, longitude, precisao_geo, nascer, por, duracao_horas, elevacao_maxima_graus, horas_sol_por_fachada, posicao_na_hora {hora, azimute_graus, elevacao_graus, sol_acima_do_horizonte}` (só com `hora`), `aviso`
  - `buscar_imoveis(..., area_minima: float | None = None, deslocamento: int = 0)` → mesmo retorno, mais `deslocamento` no payload apenas quando `> 0`

- [ ] **Step 1: Testes que falham**

```python
# tests/test_geo_tools.py
import asyncio

import mcp_server.server as srv

COM_GEO = srv.df.loc[srv.df["latitude"].notna(), "prop_id"].iloc[0]


def test_nove_ferramentas_registradas() -> None:
    nomes = {t.name for t in asyncio.run(srv.mcp.list_tools())}
    assert {"localizar_imovel", "buscar_proximos", "insolacao_imovel"} <= nomes
    assert len(nomes) == 9


def test_localizar_imovel() -> None:
    r = srv.localizar_imovel(COM_GEO.upper())
    assert r["imovel_id"] == COM_GEO and -7.0 <= r["latitude"] <= -4.7
    assert r["precisao_geo"] in {"rua", "bairro", "cidade"}
    assert ("aviso" in r and r["aviso"]) or r["precisao_geo"] == "rua"
    assert "erro" in srv.localizar_imovel("r9999")


def test_buscar_proximos_ordenado_e_sem_o_proprio() -> None:
    r = srv.buscar_proximos(imovel_id=COM_GEO, raio_km=50)
    ids = [i["imovel_id"] for i in r["imoveis"]]
    dist = [i["distancia_km"] for i in r["imoveis"]]
    assert COM_GEO not in ids and len(ids) <= 5 and dist == sorted(dist)
    assert r["total_encontrados"] >= len(ids)
    por_ponto = srv.buscar_proximos(latitude=-5.79, longitude=-35.21, raio_km=5, tipo_imovel="casa")
    assert all(i["tipo_imovel"] == "casa" and i["distancia_km"] <= 5 for i in por_ponto["imoveis"])


def test_buscar_proximos_erros() -> None:
    assert "erro" in srv.buscar_proximos()
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, latitude=-5.0, longitude=-35.0)
    assert "erro" in srv.buscar_proximos(latitude=-5.79)
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, raio_km=0)
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, raio_km=51)
    assert "erro" in srv.buscar_proximos(latitude=-23.5, longitude=-46.6)


def test_insolacao_imovel() -> None:
    r = srv.insolacao_imovel(COM_GEO, "2026-12-21", "12:00")
    assert r["nascer"] < r["por"] and 11.5 < r["duracao_horas"] < 13
    assert set(r["horas_sol_por_fachada"]) == {"norte", "leste", "sul", "oeste"}
    assert r["posicao_na_hora"]["sol_acima_do_horizonte"] is True
    assert "vizinh" in r["aviso"]
    assert "posicao_na_hora" not in srv.insolacao_imovel(COM_GEO, "2026-12-21")
    assert "erro" in srv.insolacao_imovel(COM_GEO, "21/12/2026")
    assert "erro" in srv.insolacao_imovel(COM_GEO, "2026-12-21", "25:00")
    assert "erro" in srv.insolacao_imovel("r9999", "2026-12-21")


def test_buscar_imoveis_compativel_e_novos_parametros() -> None:
    base = srv.buscar_imoveis(cidade="Natal", tipo_imovel="casa")
    assert "deslocamento" not in base and len(base["imoveis"]) <= 5
    pag = srv.buscar_imoveis(cidade="Natal", tipo_imovel="casa", deslocamento=5)
    assert pag["total_encontrados"] == base["total_encontrados"] and pag["deslocamento"] == 5
    assert not {i["imovel_id"] for i in pag["imoveis"]} & {i["imovel_id"] for i in base["imoveis"]}
    grandes = srv.buscar_imoveis(area_minima=500)
    assert all(i["area_m2"] >= 500 for i in grandes["imoveis"])
    assert grandes["total_encontrados"] < srv.buscar_imoveis()["total_encontrados"]
    assert "erro" in srv.buscar_imoveis(deslocamento=-1)
```

- [ ] **Step 2:** `uv run pytest tests/test_geo_tools.py -v` → FAIL (`KeyError: 'latitude'`).

- [ ] **Step 3: Implementação em `mcp_server/server.py`**

Imports (junto dos existentes): `from datetime import date, datetime, time` e `from src.geo import FUSO_RN, dentro_do_rn, haversine_km, load_geocodes, posicao_solar, resumo_solar`.

Logo após `_ID_TO_POS`:

```python
_GEO = load_geocodes()
df["latitude"] = df["prop_id"].map(_GEO["lat"]).astype(float)
df["longitude"] = df["prop_id"].map(_GEO["lon"]).astype(float)
df["precisao_geo"] = df["prop_id"].map(_GEO["precisao_geo"])

_AVISOS_PRECISAO = {
    "bairro": "Localização aproximada: o ponto representa o bairro, não o endereço exato.",
    "cidade": "Localização aproximada: o ponto representa a cidade, não o endereço exato.",
}
_AVISO_INSOLACAO = (
    "Estimativa geométrica a céu aberto: não considera sombra de edificações vizinhas, "
    "relevo nem nebulosidade, e assume fachadas alinhadas aos pontos cardeais."
)


def _coordenadas(pos: int) -> tuple[float, float, str] | None:
    row = df.iloc[pos]
    if pd.isna(row["latitude"]) or pd.isna(row["longitude"]):
        return None
    return float(row["latitude"]), float(row["longitude"]), str(row["precisao_geo"])
```

Em `_filter_mask`, acrescente o parâmetro `area_minima: float | None = None` e o bloco `if area_minima is not None: mask &= df["area_m2"].ge(area_minima).fillna(False).to_numpy(dtype=bool)`.

Em `buscar_imoveis`: novos parâmetros `area_minima: float | None = None, deslocamento: int = 0` (coloque-os **por último**, depois de `ordenar_por`, para não mudar a ordem posicional); documente-os na docstring; valide `if deslocamento < 0: return {"erro": "deslocamento deve ser maior ou igual a 0."}`; troque `filtered.head(5)` por `filtered.iloc[deslocamento : deslocamento + 5]`; inclua `"deslocamento": deslocamento` no retorno só quando `deslocamento > 0`.

Novas ferramentas (antes de `@mcp.resource`):

```python
@mcp.tool
def localizar_imovel(imovel_id: str) -> dict[str, Any]:
    """Retorna a latitude/longitude de um imóvel e a precisão dessa localização.

    ``precisao_geo`` é ``"rua"`` (ponto na rua do anúncio), ``"bairro"`` ou ``"cidade"``
    (ponto aproximado). Quando houver ``aviso``, repasse-o ao usuário.
    """
    pos = _ID_TO_POS.get(imovel_id.strip().lower())
    if pos is None:
        return {"erro": f"Nenhum imóvel encontrado com o código {imovel_id}."}
    coords = _coordenadas(pos)
    if coords is None:
        return {"erro": f"O imóvel {imovel_id} não possui localização geográfica registrada."}
    lat, lon, precisao = coords
    row = df.iloc[pos]
    return limpar_nulos(
        {
            "imovel_id": row["prop_id"],
            "titulo": row["title"],
            "cidade": row["city"],
            "bairro": row["neighborhood"],
            "latitude": lat,
            "longitude": lon,
            "precisao_geo": precisao,
            "aviso": _AVISOS_PRECISAO.get(precisao),
        }
    )


@mcp.tool
def buscar_proximos(
    imovel_id: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    raio_km: float = 2.0,
    tipo_imovel: Literal["casa", "apartamento", "terreno"] | None = None,
    preco_maximo: float | None = None,
) -> dict[str, Any]:
    """Busca imóveis dentro de um raio (km) em torno de um imóvel OU de um ponto.

    Informe ``imovel_id`` (o próprio imóvel é excluído do resultado) ou o par
    ``latitude``/``longitude`` — nunca os dois. ``raio_km`` vai de 0 (exclusive) a 50
    (padrão 2). Filtros opcionais: ``tipo_imovel`` e ``preco_maximo``. Retorna
    ``total_encontrados`` e os 5 mais próximos com ``distancia_km``. As distâncias são
    aproximadas quando ``precisao_geo`` não é ``"rua"``.
    """
    tem_ponto = latitude is not None or longitude is not None
    if imovel_id is not None and tem_ponto:
        return {"erro": "Informe imovel_id OU latitude/longitude, não ambos."}
    if imovel_id is None and (latitude is None or longitude is None):
        return {"erro": "Informe imovel_id ou o par latitude e longitude."}
    if not (0.0 < raio_km <= 50.0):
        return {"erro": "raio_km deve ser maior que 0 e no máximo 50."}

    excluir: int | None = None
    if imovel_id is not None:
        excluir = _ID_TO_POS.get(imovel_id.strip().lower())
        if excluir is None:
            return {"erro": f"Nenhum imóvel encontrado com o código {imovel_id}."}
        coords = _coordenadas(excluir)
        if coords is None:
            return {"erro": f"O imóvel {imovel_id} não possui localização geográfica registrada."}
        lat0, lon0 = coords[0], coords[1]
    else:
        lat0, lon0 = float(latitude), float(longitude)  # type: ignore[arg-type]
        if not dentro_do_rn(lat0, lon0):
            return {"erro": "O ponto informado está fora do Rio Grande do Norte."}

    mask = _filter_mask(preco_maximo=preco_maximo, tipo_imovel=tipo_imovel)
    mask &= df["latitude"].notna().to_numpy(dtype=bool)
    candidatos: list[tuple[float, int]] = []
    for pos in np.flatnonzero(mask):
        if pos == excluir:
            continue
        row = df.iloc[int(pos)]
        dist = haversine_km(lat0, lon0, float(row["latitude"]), float(row["longitude"]))
        if dist <= raio_km:
            candidatos.append((dist, int(pos)))
    candidatos.sort()
    imoveis = [
        {
            **_serialize_search_row(df.iloc[pos]),
            "distancia_km": round(dist, 2),
            "precisao_geo": str(df.iloc[pos]["precisao_geo"]),
        }
        for dist, pos in candidatos[:5]
    ]
    return {
        "centro": {"latitude": round(lat0, 6), "longitude": round(lon0, 6)},
        "raio_km": float(raio_km),
        "total_encontrados": len(candidatos),
        "imoveis": imoveis,
        "aviso": "Distâncias em linha reta; aproximadas quando precisao_geo não é 'rua'.",
    }


@mcp.tool
def insolacao_imovel(imovel_id: str, data: str, hora: str | None = None) -> dict[str, Any]:
    """Calcula a posição do Sol e as horas de sol direto por fachada de um imóvel em uma data.

    - ``data``: formato ``AAAA-MM-DD``.
    - ``hora`` (opcional): ``HH:MM`` no horário de Brasília; quando informada, retorna
      ``posicao_na_hora`` com azimute (0 = norte, 90 = leste) e elevação em graus.

    Retorna nascer e pôr do Sol, duração do dia, elevação máxima e
    ``horas_sol_por_fachada`` (norte, leste, sul, oeste). É uma estimativa geométrica:
    sempre repasse o ``aviso`` ao usuário. O catálogo NÃO registra a orientação real do
    imóvel (nascente/poente).
    """
    pos = _ID_TO_POS.get(imovel_id.strip().lower())
    if pos is None:
        return {"erro": f"Nenhum imóvel encontrado com o código {imovel_id}."}
    coords = _coordenadas(pos)
    if coords is None:
        return {"erro": f"O imóvel {imovel_id} não possui localização geográfica registrada."}
    try:
        dia = date.fromisoformat(data.strip())
    except ValueError:
        return {"erro": "data deve estar no formato AAAA-MM-DD (ex.: 2026-12-21)."}
    momento: time | None = None
    if hora is not None:
        try:
            momento = time.fromisoformat(hora.strip())
        except ValueError:
            return {"erro": "hora deve estar no formato HH:MM (ex.: 15:30)."}

    lat, lon, precisao = coords
    payload: dict[str, Any] = {
        "imovel_id": df.iloc[pos]["prop_id"],
        "data": dia.isoformat(),
        "latitude": lat,
        "longitude": lon,
        "precisao_geo": precisao,
        **resumo_solar(dia, lat, lon),
    }
    if momento is not None:
        p = posicao_solar(datetime.combine(dia, momento, tzinfo=FUSO_RN), lat, lon)
        payload["posicao_na_hora"] = {
            "hora": momento.strftime("%H:%M"),
            **p,
            "sol_acima_do_horizonte": p["elevacao_graus"] > 0,
        }
    payload["aviso"] = _AVISO_INSOLACAO
    return payload
```

Em `catalog_schema`: troque `"## Ferramentas Disponíveis (6)\n"` por `(9)`, acrescente três linhas descrevendo as novas ferramentas, uma linha de campo `- \`latitude\`, \`longitude\` e \`precisao_geo\` ('rua' | 'bairro' | 'cidade'): via \`localizar_imovel\`.`, e na seção "Atributos NÃO Registrados" troque `**posição solar** (nascente/poente)` por `**orientação solar do imóvel** (nascente/poente — \`insolacao_imovel\` calcula apenas a posição do Sol para o local)`.

- [ ] **Step 4: Preservar o benchmark.** Leia `src/agents/mcp_tools.py`, `single.py`, `verifier.py`, `supervisor.py`. Garanta que cada agente continue recebendo exatamente as ferramentas que recebia (6 no total). Rode `uv run pytest tests/test_agents.py -v`; ajuste com uma lista de permissão se algum agente passar a ver 9. Atualize `tests/test_catalog_and_mcp.py:167` e `READ_ONLY_MCP_TOOLS`.
- [ ] **Step 5:** `uv run pytest -m "not live_judge" -q` → tudo PASS; `uv run ruff check mcp_server src tests`; `uv run fastmcp list mcp_server/server.py` lista 9 ferramentas.
- [ ] **Step 6:** Atualize a seção 3 do `README.md`. **Commit** `git commit -am "feat: ferramentas MCP localizar_imovel, buscar_proximos e insolacao_imovel"` (inclua `tests/test_geo_tools.py`).

---

### Task 5: Exportação para o site (`src/export_site.py`)

**Files:**
- Create: `src/export_site.py`, `tests/test_export_site.py`
- Generated (versionados): `docs/data/imoveis.json`, `docs/data/benchmark.json`, `tests/js/referencia.json`, `docs/.nojekyll` (vazio)

**Interfaces:**
- Consumes: `src.catalog.load_catalog`, `clean_value`; `src.geo.load_geocodes`, `posicao_solar`, `resumo_solar`; `mcp_server.server.simular_compra_financiamento`; `src.questions.PERGUNTAS`; `hpc_results/{benchmark_60_execucoes.csv,executions.jsonl,trajetorias.jsonl}`
- Produces: `montar_imoveis() -> dict`, `montar_benchmark(dir_resultados: Path) -> dict`, `montar_referencia() -> dict`, `montar_passos(sistema, pergunta, execucao, trajetoria) -> list[dict]`; CLI `uv run python -m src.export_site`.

**`docs/data/imoveis.json`**

```json
{"gerado_em": "2026-12-09", "total": 801, "sem_localizacao": 3,
 "estatisticas": {"preco_m2_p95": 4321.0},
 "imoveis": [{"id": "r001", "fonte": "caixa", "segmento": "caixa", "tipo": "casa",
   "cidade": "Acari", "bairro": "Centro", "titulo": "Rua Jose Norte De Medeiros",
   "preco": 86098.58, "avaliacao": 179000.0, "desconto_pct": 51.91, "area_m2": 98.0,
   "quartos": 3, "banheiros": 1, "vagas": 1, "preco_m2": 878.56, "ref_m2": 900.0,
   "nivel_ref": "estado_tipo", "p_vp_mercado": 0.98, "p_vp_caixa": 0.48,
   "aceita_financiamento": false, "modalidade": "Venda Direta Online",
   "leilao": false, "url": "https://...", "lat": -6.43, "lon": -36.64, "precisao_geo": "rua"}]}
```

`leilao` = mesma regra `is_auction` de `simular_compra_financiamento` (fonte caixa e modalidade contendo `leilao` ou `licitacao`, normalizados). Valores ausentes viram `null`. Imóveis sem coordenada entram com `lat`/`lon`/`precisao_geo` nulos e são contados em `sem_localizacao`. Arredonde `lat`/`lon` a 6 casas. Use chaves curtas como acima e `json.dumps(..., ensure_ascii=False, separators=(",", ":"))`.

**`docs/data/benchmark.json`**

```json
{"nota_fidelidade": "A ordem e o conteúdo das mensagens vêm dos registros; a duração de cada passo é a latência total dividida igualmente, e o retorno das ferramentas não foi gravado.",
 "sistemas": [{"id": "langgraph_unico", "nome": "Agente único", "num_agentes": 1,
   "nos": ["usuario", "agente_unico", "mcp"],
   "execucoes": 20, "acertos": 12, "taxa_acerto": 60.0, "taxa_alucinacao": 10.0,
   "latencia_media": 3.09, "tokens_medios": 8885.1, "chamadas_modelo_media": 2.25}],
 "categorias": [{"categoria": "busca_com_filtro", "total": 4,
   "acertos": {"langgraph_unico": 3, "langgraph_verificador": 3, "langgraph_supervisor": 2}}],
 "perguntas": [{"id": 1, "categoria": "busca_com_filtro", "texto": "...",
   "execucoes": {"langgraph_unico": {"veredito": "correta", "acerto": true,
     "justificativa": "...", "latencia": 2.3, "tokens_entrada": 8000, "tokens_saida": 200,
     "chamadas_modelo": 2, "resposta": "...", "imoveis_citados": ["r471"],
     "passos": [{"de": "usuario", "para": "agente_unico", "tipo": "pergunta",
                 "rotulo": "Pergunta", "detalhe": "..."}]}}}]}
```

- Nomes e nós: `langgraph_unico` → "Agente único", `["usuario","agente_unico","mcp"]`; `langgraph_verificador` → "Gerador + verificador", `["usuario","gerador","verificador","mcp"]`; `langgraph_supervisor` → "Supervisor + especialistas", `["usuario","supervisor","pesquisador_mercado","analista_imoveis","analista_financeiro","mcp"]`.
- Agregados por sistema calculados do CSV: `acertos` = soma de `acerto_juiz`; `taxa_alucinacao` = % de `veredito_detalhado == "alucinacao"`; `tokens_medios` = média de `tokens_entrada + tokens_saida`.
- `imoveis_citados`: ids `r\d{3}` distintos na resposta que existem no catálogo, em ordem de aparição.
- `resposta` e `justificativa` cortadas em 1500 caracteres (acrescente `…` se cortar); `detalhe` de cada passo cortado em 600.

**`montar_passos`** (tipos: `pergunta`, `delegacao`, `chamada_ferramenta`, `retorno_ferramenta`, `relatorio`, `rascunho`, `veredito`, `revisao`, `resposta`):

- **unico:** `usuario→agente_unico` (pergunta); para cada item de `detalhes.chamadas_ferramentas`: `agente_unico→mcp` (`chamada_ferramenta`, rótulo = nome da ferramenta, detalhe = JSON dos argumentos) e `mcp→agente_unico` (`retorno_ferramenta`, detalhe `""`); `agente_unico→usuario` (resposta).
- **verificador:** `usuario→gerador`; todas as chamadas de ferramenta (par chamada/retorno, agente `gerador`); para cada veredito `i` em `detalhes.vereditos`: `gerador→verificador` (`rascunho`), `verificador→gerador` (`veredito`, rótulo `"Aprovado"` ou `"Reprovado"`, detalhe = `problemas` unidos por `"; "` seguido de `instrucoes_correcao`), e, se reprovado e não for o último veredito, mais um passo `verificador→gerador` do tipo `revisao` com rótulo `"Pedido de revisão"`; por fim `gerador→usuario` (resposta). Simplificação declarada: o registro não diz em qual rodada cada ferramenta foi chamada, então todas aparecem antes do primeiro veredito.
- **supervisor:** `usuario→supervisor`; para cada delegação `i` em `detalhes.delegacoes` (nome do especialista): `supervisor→especialista` (`delegacao`, detalhe = `relatorios[i].instrucao` se existir); na **primeira** delegação a cada especialista, todas as `chamadas_ferramentas` cujo `agente` é esse especialista (pares chamada/retorno); `especialista→supervisor` (`relatorio`, detalhe = `relatorios[i].relatorio` se existir); por fim `supervisor→usuario` (resposta). Chamadas de ferramenta cujo agente não aparece em nenhuma delegação são anexadas antes da resposta, partindo do agente registrado.
- Todo passo tem as 5 chaves `de, para, tipo, rotulo, detalhe`; `de` e `para` pertencem a `nos` do sistema.

**`tests/js/referencia.json`** (fixture para os testes JS):

```json
{"sol": [{"iso": "2026-12-21T12:00:00-03:00", "lat": -5.79, "lon": -35.21,
          "azimute_graus": 0.0, "elevacao_graus": 0.0}],
 "resumo": [{"data": "2026-03-20", "lat": -5.79, "lon": -35.21, "resumo": {}}],
 "financiamento": [{"entrada": {"preco": 0, "aceita_financiamento": null, "leilao": false,
                    "entrada_pct": 20.0, "prazo_meses": 360, "taxa_juros_anual_pct": 10.5,
                    "sistema": "SAC"}, "saida": {}}]}
```

- `sol`: 12 casos — Natal e Mossoró (−5.19, −37.34), datas 2026‑03‑20, 06‑21 e 12‑21, horas 07:00 e 15:00 — com os valores de `posicao_solar`.
- `resumo`: Natal nas 3 datas, com `resumo_solar`.
- `financiamento`: 6 casos — um imóvel com `accepts_financing` verdadeiro, um falso, um nulo (imobiliária) e um de leilão, em SAC; mais o verdadeiro em PRICE com `entrada_pct=30, prazo_meses=240, taxa_juros_anual_pct=9.0` e em PRICE com taxa 0. `saida` é o retorno integral de `simular_compra_financiamento`.

- [ ] **Step 1: Testes que falham**

```python
# tests/test_export_site.py
import json
import re
from pathlib import Path

from src import export_site
from src.geo import dentro_do_rn

HPC = Path("hpc_results")
SISTEMAS = {"langgraph_unico", "langgraph_verificador", "langgraph_supervisor"}
CHAVES_PASSO = {"de", "para", "tipo", "rotulo", "detalhe"}


def test_imoveis() -> None:
    d = export_site.montar_imoveis()
    assert d["total"] == len(d["imoveis"]) >= 790
    com_geo = [i for i in d["imoveis"] if i["lat"] is not None]
    assert len(com_geo) + d["sem_localizacao"] == d["total"] and len(com_geo) >= 780
    assert all(dentro_do_rn(i["lat"], i["lon"]) for i in com_geo)
    assert all(i["precisao_geo"] in {"rua", "bairro", "cidade"} for i in com_geo)
    r001 = next(i for i in d["imoveis"] if i["id"] == "r001")
    assert r001["cidade"] == "Acari" and r001["preco"] == 86098.58 and r001["leilao"] is False
    assert d["estatisticas"]["preco_m2_p95"] > 0
    json.dumps(d, allow_nan=False)  # nenhum NaN


def test_benchmark() -> None:
    b = export_site.montar_benchmark(HPC)
    assert {s["id"] for s in b["sistemas"]} == SISTEMAS
    verif = next(s for s in b["sistemas"] if s["id"] == "langgraph_verificador")
    assert verif["execucoes"] == 20 and verif["acertos"] == 14 and verif["taxa_acerto"] == 70.0
    assert len(b["perguntas"]) == 20 and b["nota_fidelidade"]
    for p in b["perguntas"]:
        assert set(p["execucoes"]) == SISTEMAS
        for sid, e in p["execucoes"].items():
            nos = set(next(s for s in b["sistemas"] if s["id"] == sid)["nos"])
            passos = e["passos"]
            assert passos[0]["de"] == "usuario" and passos[0]["tipo"] == "pergunta"
            assert passos[-1]["para"] == "usuario" and passos[-1]["tipo"] == "resposta"
            assert all(set(s) == CHAVES_PASSO and {s["de"], s["para"]} <= nos for s in passos)
            assert all(re.fullmatch(r"r\d{3}", i) for i in e["imoveis_citados"])
            assert len(e["resposta"]) <= 1501
    json.dumps(b, allow_nan=False)


def test_passos_do_supervisor_seguem_delegacoes() -> None:
    b = export_site.montar_benchmark(HPC)
    e = b["perguntas"][0]["execucoes"]["langgraph_supervisor"]
    tipos = [s["tipo"] for s in e["passos"]]
    assert tipos.count("delegacao") == tipos.count("relatorio") >= 1
    assert tipos.count("chamada_ferramenta") == tipos.count("retorno_ferramenta")


def test_referencia() -> None:
    r = export_site.montar_referencia()
    assert len(r["sol"]) == 12 and len(r["resumo"]) == 3 and len(r["financiamento"]) == 6
    assert any(c["saida"].get("financiamento_permitido") is False for c in r["financiamento"])
    assert any(c["saida"].get("comissao_leiloeiro_brl", 0) > 0 for c in r["financiamento"])
```

- [ ] **Step 2:** `uv run pytest tests/test_export_site.py -v` → FAIL.
- [ ] **Step 3:** Implemente `src/export_site.py` conforme os esquemas acima. Importe `mcp_server.server` dentro de `montar_referencia` (não no topo) para reutilizar `simular_compra_financiamento` e a regra de leilão; para `montar_imoveis`, use `load_catalog()` + `load_geocodes()` diretamente. `main()` grava os três JSON e cria `docs/.nojekyll`. Não importe de `src/__init__` símbolos que puxem `src.judge` desnecessariamente.
- [ ] **Step 4:** `uv run pytest tests/test_export_site.py -v` → PASS. `uv run python -m src.export_site` → três arquivos gravados; `docs/data/imoveis.json` deve ter menos de 400 KB e `benchmark.json` menos de 600 KB (se passar, reduza os cortes de texto).
- [ ] **Step 5: Commit** `git add src/export_site.py tests docs && git commit -m "feat: exportação dos dados para o site estático"`

---

### Task 6: Módulos JS puros (`sol.js`, `financiamento.js`, `replay.js`)

**Files:**
- Create: `docs/js/sol.js`, `docs/js/financiamento.js`, `docs/js/replay.js`, `tests/js/sol.test.mjs`, `tests/js/financiamento.test.mjs`, `tests/js/replay.test.mjs`

**Interfaces (ES modules, sem dependências, sem acesso a DOM):**

```js
// sol.js
export const FACHADAS = { norte: 0, leste: 90, sul: 180, oeste: 270 };
export function posicaoSolar(date /* Date */, lat, lon)      // → { azimute, elevacao } em graus
export function dataNoRN(dataISO /* "AAAA-MM-DD" */, minutos) // → Date (UTC−3 fixo)
export function resumoSolar(dataISO, lat, lon)               // → { nascer, por, duracaoHoras, elevacaoMaxima, horasPorFachada }
export function deslocarMetros(lat, lon, lesteM, norteM)     // → [lon, lat]
export function pegadaQuadrada(lat, lon, ladoM)              // → anel fechado [[lon,lat] × 5]
export function ladoDaPegada(areaM2)                         // → min(sqrt(area), 40), mínimo 4
export function poligonoSombra(lat, lon, ladoM, alturaM, pos) // → anel fechado ou null
export function pontosDoArco(dataISO, lat, lon, raioM, passoMin = 20) // → [{ lon, lat, alturaM, minutos }]
// financiamento.js
export function simular({ preco, aceita_financiamento, leilao, entrada_pct = 20, prazo_meses = 360, taxa_juros_anual_pct = 10.5, sistema = "SAC" })
//   → mesmas chaves numéricas da ferramenta MCP: itbi_registro_est_brl, comissao_leiloeiro_brl,
//     custo_total_a_vista_brl, financiamento_permitido, valor_entrada_brl, valor_financiado_brl,
//     desembolso_inicial_total_brl, primeira_parcela_brl, ultima_parcela_brl, total_juros_brl,
//     total_pago_financiamento_brl; ou { erro } com as mesmas validações de faixa
export function serieParcelas(resultado, pontos = 60) // → [{ mes, parcela }] amostrado para o gráfico
// replay.js
export function duracaoPasso(execucao)            // → latencia / passos.length (segundos)
export function estadoEm(execucao, tSeg)          // → { indice, progresso (0..1), concluido, fracaoTotal }
export function contadoresEm(execucao, tSeg)      // → { chamadasFerramenta, tokens, chamadasModelo } proporcionais/contados até t
export function duracaoMaxima(execucoesPorSistema) // → maior latencia entre os sistemas
```

Regras:
- `posicaoSolar`: porte linha a linha de `src.geo.posicao_solar` (use `date.getTime() / 86400000 - 0.5 + 2440588 - 2451545`). **Sem** arredondamento interno.
- `resumoSolar`: mesma amostragem do Python (1440 minutos; fachadas a cada 10 min; horizonte −0,833°); `nascer`/`por` em `"HH:MM"`; `horasPorFachada` arredondado a 1 casa; `duracaoHoras` a 2.
- `deslocarMetros`: `dLat = norteM / 111320`, `dLon = lesteM / (111320 * cos(lat))`.
- `poligonoSombra`: `null` se `pos.elevacao <= 0.5` ou `alturaM <= 0`. Comprimento `L = min(alturaM / tan(elevacao), 600)`. Direção da sombra = azimute + 180°. Deslocamento: `leste = L * sin(dir)`, `norte = L * cos(dir)`. O polígono é o fecho convexo dos 4 vértices da pegada e dos 4 vértices deslocados (implemente o fecho convexo por cadeia monótona em coordenadas métricas locais e converta de volta).
- `pontosDoArco`: para cada instante entre nascer e pôr (passo `passoMin`), ponto a distância horizontal `raioM * cos(elev)` na direção do azimute e `alturaM = raioM * sin(elev)`.
- `simular`: porte de `simular_compra_financiamento` (linhas 354–476 de `mcp_server/server.py`), com `round2 = x => Math.round((x + Number.EPSILON) * 100) / 100`. `aceita_financiamento === false` → `financiamento_permitido: false` e campos de financiamento `null`.
- `estadoEm`: `indice = min(floor(t / d), n − 1)`, `progresso = (t − indice·d) / d` limitado a [0, 1], `concluido = t >= latencia`.
- `contadoresEm`: `chamadasFerramenta` = nº de passos `chamada_ferramenta` com índice ≤ `indice`; `tokens` = `round((tokens_entrada + tokens_saida) × fracaoTotal)`; `chamadasModelo` = `round(chamadas_modelo × fracaoTotal)`; ao concluir, valores totais exatos.

- [ ] **Step 1: Testes que falham**

```js
// tests/js/sol.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as sol from "../../docs/js/sol.js";

const ref = JSON.parse(readFileSync(new URL("./referencia.json", import.meta.url)));
const perto = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("posicaoSolar confere com o Python", () => {
  for (const c of ref.sol) {
    const p = sol.posicaoSolar(new Date(c.iso), c.lat, c.lon);
    perto(p.azimute, c.azimute_graus, 0.02);
    perto(p.elevacao, c.elevacao_graus, 0.02);
  }
});

test("resumoSolar confere com o Python", () => {
  for (const c of ref.resumo) {
    const r = sol.resumoSolar(c.data, c.lat, c.lon);
    assert.equal(r.nascer, c.resumo.nascer);
    assert.equal(r.por, c.resumo.por);
    perto(r.duracaoHoras, c.resumo.duracao_horas, 0.02);
    for (const f of Object.keys(sol.FACHADAS))
      perto(r.horasPorFachada[f], c.resumo.horas_sol_por_fachada[f], 0.11);
  }
});

test("dataNoRN usa UTC-3", () => {
  assert.equal(sol.dataNoRN("2026-12-21", 720).toISOString(), "2026-12-21T15:00:00.000Z");
});

test("sombra aponta para o lado oposto ao Sol e some à noite", () => {
  const lat = -5.79, lon = -35.21;
  const anel = sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: 45 }); // Sol a leste
  assert.deepEqual(anel[0], anel.at(-1));
  const minLon = Math.min(...anel.map((p) => p[0]));
  const maxLon = Math.max(...anel.map((p) => p[0]));
  const m = (dLon) => dLon * 111320 * Math.cos((lat * Math.PI) / 180);
  perto(m(lon - minLon), 35, 0.5); // 30 m de sombra + meia pegada, para oeste
  perto(m(maxLon - lon), 5, 0.5);
  assert.equal(sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: -5 }), null);
  assert.equal(sol.poligonoSombra(lat, lon, 10, 0, { azimute: 90, elevacao: 45 }), null);
  const longa = sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: 1 });
  assert.ok(m(lon - Math.min(...longa.map((p) => p[0]))) <= 606);
});

test("arco e pegada", () => {
  assert.equal(sol.ladoDaPegada(10000), 40);
  assert.equal(sol.ladoDaPegada(100), 10);
  assert.equal(sol.pegadaQuadrada(-5.79, -35.21, 10).length, 5);
  const arco = sol.pontosDoArco("2026-03-20", -5.79, -35.21, 300);
  assert.ok(arco.length >= 30 && arco.every((p) => p.alturaM >= 0 && p.alturaM <= 300));
  assert.ok(Math.max(...arco.map((p) => p.alturaM)) > 280);
});
```

```js
// tests/js/financiamento.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { simular, serieParcelas } from "../../docs/js/financiamento.js";

const ref = JSON.parse(readFileSync(new URL("./referencia.json", import.meta.url)));
const CAMPOS = ["itbi_registro_est_brl", "comissao_leiloeiro_brl", "custo_total_a_vista_brl",
  "valor_entrada_brl", "valor_financiado_brl", "desembolso_inicial_total_brl",
  "primeira_parcela_brl", "ultima_parcela_brl", "total_juros_brl", "total_pago_financiamento_brl"];

test("simular confere com a ferramenta MCP", () => {
  for (const c of ref.financiamento) {
    const r = simular(c.entrada);
    assert.equal(r.financiamento_permitido, c.saida.financiamento_permitido);
    for (const k of CAMPOS)
      if (c.saida[k] == null) assert.equal(r[k] ?? null, null, k);
      else assert.ok(Math.abs(r[k] - c.saida[k]) <= 0.01, `${k}: ${r[k]} vs ${c.saida[k]}`);
  }
});

test("validações e série", () => {
  assert.ok(simular({ preco: 1e5, entrada_pct: 100 }).erro);
  assert.ok(simular({ preco: 1e5, prazo_meses: 421 }).erro);
  assert.ok(simular({ preco: 1e5, taxa_juros_anual_pct: 36 }).erro);
  const sac = simular({ preco: 200000, aceita_financiamento: true, leilao: false });
  const serie = serieParcelas(sac, 12);
  assert.equal(serie[0].mes, 1);
  assert.equal(serie.at(-1).mes, 360);
  assert.ok(Math.abs(serie[0].parcela - sac.primeira_parcela_brl) < 0.01);
  assert.ok(Math.abs(serie.at(-1).parcela - sac.ultima_parcela_brl) < 0.01);
  assert.ok(serie[0].parcela > serie.at(-1).parcela);
});
```

```js
// tests/js/replay.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as replay from "../../docs/js/replay.js";

const passo = (tipo) => ({ de: "a", para: "b", tipo, rotulo: "", detalhe: "" });
const exec = { latencia: 8, tokens_entrada: 900, tokens_saida: 100, chamadas_modelo: 4,
  passos: ["pergunta", "chamada_ferramenta", "retorno_ferramenta", "resposta"].map(passo) };

test("estadoEm", () => {
  assert.equal(replay.duracaoPasso(exec), 2);
  assert.deepEqual(replay.estadoEm(exec, 0), { indice: 0, progresso: 0, concluido: false, fracaoTotal: 0 });
  const meio = replay.estadoEm(exec, 3);
  assert.equal(meio.indice, 1);
  assert.equal(meio.progresso, 0.5);
  assert.equal(meio.fracaoTotal, 0.375);
  const fim = replay.estadoEm(exec, 99);
  assert.equal(fim.indice, 3);
  assert.equal(fim.progresso, 1);
  assert.equal(fim.concluido, true);
  assert.equal(fim.fracaoTotal, 1);
});

test("contadoresEm e duracaoMaxima", () => {
  assert.deepEqual(replay.contadoresEm(exec, 0), { chamadasFerramenta: 0, tokens: 0, chamadasModelo: 0 });
  assert.deepEqual(replay.contadoresEm(exec, 4), { chamadasFerramenta: 1, tokens: 500, chamadasModelo: 2 });
  assert.deepEqual(replay.contadoresEm(exec, 8), { chamadasFerramenta: 1, tokens: 1000, chamadasModelo: 4 });
  assert.equal(replay.duracaoMaxima({ a: exec, b: { ...exec, latencia: 20 } }), 20);
});
```

- [ ] **Step 2:** `node --test tests/js/` → FAIL (módulos inexistentes).
- [ ] **Step 3:** Implemente os três módulos conforme Interfaces e Regras.
- [ ] **Step 4:** `node --test tests/js/` → todos PASS.
- [ ] **Step 5: Commit** `git add docs/js tests/js && git commit -m "feat: módulos JS puros de Sol, financiamento e replay"`

---

### Task 7: Esqueleto da página e mapa 3D

**Files:**
- Create: `docs/index.html`, `docs/css/styles.css`, `docs/js/main.js`, `docs/js/mapa.js`
- Create: `.claude/launch.json` (servidor de pré-visualização; não versionar se `.claude/` estiver no `.gitignore`)

**Interfaces:**
- Consumes: `docs/data/imoveis.json`
- Produces:
  - `main.js`: `export const estado = { imoveis: [], porId: new Map(), filtrados: [], selecionado: null, dataISO, minutos, andares, benchmark: null }` e um barramento simples `export function emitir(evento, dados)` / `export function ouvir(evento, fn)` com os eventos `"filtro"`, `"selecao"`, `"sol"`, `"dados"`.
  - `mapa.js`: `export async function criarMapa(container) → { atualizarImoveis(lista), selecionar(imovel | null), voarPara(imovel), enquadrar("natal" | "rn"), aplicarSol({ azimute, elevacao }), mostrarVolume(imovel, andares, pos, dataISO), tour(lista, aoMudar) → cancelar() }`; emite `"selecao"` ao clicar em um imóvel.

**Estrutura do `index.html`** (título `<title>Imóveis RN ao Sol</title>`, `lang="pt-BR"`):

```html
<header class="topo">…título, subtítulo de uma linha, links âncora "Mapa" e "Arena dos agentes", link do repositório…</header>
<main>
  <section id="mapa-secao" aria-label="Mapa 3D dos imóveis">
    <div id="mapa"></div>
    <aside id="filtros" class="painel" aria-label="Filtros"></aside>
    <aside id="ficha" class="painel" aria-label="Imóvel selecionado" hidden></aside>
    <div id="legenda" class="painel"></div>
    <div id="barra-solar" class="painel" aria-label="Simulador solar"></div>
    <div id="aviso-mapa" role="status" hidden></div>
  </section>
  <section id="arena" aria-label="Arena dos agentes"></section>
</main>
<footer>…fontes de dados (Caixa, imobiliárias, OpenStreetMap, OpenFreeMap) e nota de precisão…</footer>
```

Scripts: `https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js` (+ CSS correspondente), `https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js`, e `<script type="module" src="js/main.js">`.

**Design visual (tokens em `:root`):**

- Tema escuro único: `--fundo: #0e1116`, `--painel: rgba(22, 27, 34, 0.92)`, `--borda: #2b323c`, `--texto: #e6e9ee`, `--texto-suave: #9aa4b2`, `--destaque: #f2c14e` (Sol e seleção).
- Escala divergente de P/VP (segura para daltonismo), usada em toda a página: `#1b9e9a` (≤ 0,6) → `#7fcdbb` (0,8) → `#d9d9d9` (1,0) → `#fdae61` (1,3) → `#e8601c` (≥ 1,6); sem dado: `#5c6570`.
- Cores fixas por arquitetura: único `#6aa5ff`, verificador `#c58af9`, supervisor `#5fd38d`.
- Tipografia do sistema (`system-ui`), números com `font-variant-numeric: tabular-nums`. Painéis com `border-radius: 10px`, `backdrop-filter: blur(6px)`, 16 px de respiro.
- Layout desktop: mapa ocupa `100vh` menos o cabeçalho; filtros à esquerda (300 px), ficha à direita (360 px), barra solar centralizada embaixo, legenda no canto inferior esquerdo acima da barra. Abaixo de 820 px de largura: filtros e ficha viram gavetas inferiores com alça; a barra solar ocupa a largura toda.
- Foco visível em todos os controles (`outline: 2px solid var(--destaque)`).

**Mapa (`mapa.js`):**

- `new maplibregl.Map({ container, style: "https://tiles.openfreemap.org/styles/dark", center: [-35.25, -5.85], zoom: 10.3, pitch: 55, bearing: -15, antialias: true })`. Se o estilo `dark` falhar ao carregar (evento `error` antes de `load`), tente `https://tiles.openfreemap.org/styles/positron`. Adicione `NavigationControl` com `visualizePitch`.
- Edifícios OSM: camada `fill-extrusion` sobre a fonte vetorial do estilo (`source-layer: "building"`), `minzoom: 14`, altura `["coalesce", ["get", "render_height"], 6]`, cor `#3a4350`, opacidade 0,7. Descubra o id da fonte com `Object.keys(map.getStyle().sources)`.
- Fonte GeoJSON `imoveis-pontos` (pontos) e `imoveis-colunas` (polígonos quadrados gerados com `pegadaQuadrada`: lado 120 m para `rua`, 220 m para `bairro`/`cidade`). Propriedades: `id`, `pvp` (`p_vp_mercado` ou −1), `altura` (`min(preco_m2, p95) / p95 × 2500 + 60` metros), `aprox` (0/1).
- Camadas: `imoveis-circulos` (círculos, `maxzoom: 10.5`, raio 3–6 por zoom), `imoveis-colunas` (`fill-extrusion`, `minzoom: 9.5`, altura `["get","altura"]`, cor pela escala de P/VP com `interpolate`, opacidade 0,9; `aprox = 1` usa opacidade reduzida via uma segunda camada filtrada com opacidade 0,45).
- Seleção: `feature-state` `selecionado` não funciona para opacidade de extrusão por feição; use duas camadas filtradas — `imoveis-colunas` com filtro `["!=", ["get","id"], idSelecionado]` e opacidade 0,25 quando há seleção, e uma camada `imovel-selecionado` com contorno `--destaque`. Clique em coluna ou círculo → `emitir("selecao", imovel)`; clique no vazio → `emitir("selecao", null)`. Cursor `pointer` ao passar.
- `voarPara(imovel)`: `flyTo({ center, zoom: 16.5, pitch: 62, duration: 2200 })` (com `prefers-reduced-motion`, `jumpTo`).
- `enquadrar("rn")`: `fitBounds([[-38.7, -7.0], [-34.9, -4.7]], { pitch: 45 })`.
- Sem WebGL (`!maplibregl.supported?.()` ou exceção no construtor) ou falha dos dois estilos: mostre `#aviso-mapa` com "Não foi possível carregar o mapa 3D neste navegador. A lista de imóveis e a Arena continuam disponíveis." e renderize em `#mapa` uma tabela dos 50 primeiros imóveis filtrados (id, cidade, tipo, preço, P/VP).

**Legenda:** barra de gradiente do P/VP com rótulos "abaixo do mercado · na média · acima", a linha "Altura = preço por m²", e a amostra translúcida "Localização aproximada (bairro ou cidade)".

- [ ] **Step 1:** Crie `.claude/launch.json` com uma configuração `site` (`runtimeExecutable: "python3"`, `runtimeArgs: ["-m", "http.server", "8765", "--directory", "docs"]`, `port: 8765`).
- [ ] **Step 2:** Escreva `index.html`, `styles.css`, `main.js` (carrega `data/imoveis.json` com `fetch`, preenche `estado`, cria o mapa, emite `"dados"`), `mapa.js` (tudo acima exceto `aplicarSol`, `mostrarVolume` e `tour`, que ficam como métodos sem efeito até as Tasks 9 e 10 — declare-os e documente que são implementados depois).
- [ ] **Step 3: Verificação no navegador** (preview `site`): a página carrega sem erros no console; colunas coloridas aparecem na Grande Natal; clicar em uma coluna a destaca e esmaece as outras; "ver o RN inteiro" enquadra o estado; em 375 px de largura não há rolagem horizontal. Capture uma captura de tela de desktop e uma de celular.
- [ ] **Step 4: Commit** `git commit -m "feat: página base e mapa 3D dos imóveis"`

---

### Task 8: Filtros e ficha do imóvel (`painel.js`)

**Files:**
- Create: `docs/js/painel.js`
- Modify: `docs/js/main.js`, `docs/css/styles.css`

**Interfaces:**
- Consumes: `estado`, `emitir`, `ouvir`; API do mapa (`atualizarImoveis`, `selecionar`, `voarPara`)
- Produces: `export function criarPainel({ filtrosEl, fichaEl })`; função pura exportada `export function filtrar(imoveis, f)` com `f = { cidade, tipo, segmento, precoMax, quartosMin, financiamento }` (valores vazios/`null` não filtram; `financiamento ∈ {"", "sim", "nao", "nao_informado"}`).
- Create: `tests/js/painel.test.mjs` para `filtrar` (o módulo não pode tocar em `document` no escopo de topo).

- [ ] **Step 1: Teste que falha**

```js
// tests/js/painel.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { filtrar } from "../../docs/js/painel.js";

const base = [
  { id: "r1", cidade: "Natal", tipo: "casa", segmento: "caixa", preco: 100, quartos: 3, aceita_financiamento: true },
  { id: "r2", cidade: "Natal", tipo: "terreno", segmento: "imobiliaria", preco: 500, quartos: 0, aceita_financiamento: null },
  { id: "r3", cidade: "Mossoró", tipo: "casa", segmento: "caixa", preco: 300, quartos: 2, aceita_financiamento: false },
];
const ids = (f) => filtrar(base, f).map((i) => i.id);

test("filtrar", () => {
  assert.deepEqual(ids({}), ["r1", "r2", "r3"]);
  assert.deepEqual(ids({ cidade: "Natal" }), ["r1", "r2"]);
  assert.deepEqual(ids({ tipo: "casa", precoMax: 200 }), ["r1"]);
  assert.deepEqual(ids({ quartosMin: 3 }), ["r1"]);
  assert.deepEqual(ids({ segmento: "imobiliaria" }), ["r2"]);
  assert.deepEqual(ids({ financiamento: "sim" }), ["r1"]);
  assert.deepEqual(ids({ financiamento: "nao" }), ["r3"]);
  assert.deepEqual(ids({ financiamento: "nao_informado" }), ["r2"]);
  assert.deepEqual(ids({ cidade: "Macaíba" }), []);
});
```

- [ ] **Step 2:** `node --test tests/js/painel.test.mjs` → FAIL. Implemente `filtrar` → PASS.
- [ ] **Step 3: Painel de filtros.** Título "Filtrar imóveis"; `<select>` de cidade (opção "Todas as cidades" + cidades em ordem alfabética com contagem), botões segmentados de tipo (Todos/Casa/Apartamento/Terreno) e de segmento (Todos/Caixa/Imobiliária), `<input type="range">` de preço máximo (do mínimo ao máximo do catálogo, passo de R$ 10 mil, rótulo com o valor formatado; no máximo = sem limite), `<select>` de quartos mínimos (Qualquer, 1+, 2+, 3+, 4+), `<select>` de financiamento (Todos / Aceita / Não aceita / Não informado). Abaixo: contador "N de 801 imóveis", mini-histograma de preço/m² do conjunto filtrado (12 barras em SVG, barras coloridas pela mediana de P/VP do intervalo), botão secundário "Limpar filtros", botão "Ver o RN inteiro" e botão primário "Tour das oportunidades" (ligado na Task 10). Cada mudança atualiza `estado.filtrados`, chama `mapa.atualizarImoveis` e emite `"filtro"`. Conjunto vazio: mensagem "Nenhum imóvel com esses filtros." e o botão de limpar em destaque. Se `sem_localizacao > 0`, nota "N imóveis sem localização não aparecem no mapa."
- [ ] **Step 4: Ficha.** Ao receber `"selecao"` com imóvel: mostra `#ficha`, chama `mapa.selecionar` e `mapa.voarPara`. Conteúdo: título, "tipo · bairro, cidade", selo da fonte, selo de precisão ("Localização na rua" / "Localização aproximada: bairro" / "…: cidade"); grade de números (preço, área, R$/m², quartos, banheiros, vagas); bloco de valuation com uma barra horizontal do P/VP de mercado posicionada na mesma escala de cor, a frase "X% abaixo/acima da mediana de referência (nível)", e, para Caixa, avaliação, desconto e modalidade; link "Ver anúncio original" (`target="_blank" rel="noopener"`); abas "Sol" e "Financiamento" (`role="tablist"`, navegáveis por setas) com contêineres vazios `#aba-sol` e `#aba-fin`, preenchidos nas Tasks 9 e 10; botão de fechar (também `Esc`) que emite `"selecao", null`. Formate moeda com `Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })`.
- [ ] **Step 5: Verificação no navegador:** filtrar por Natal + casa muda o contador e o mapa; faixa de preço no mínimo mostra o estado vazio; selecionar abre a ficha com os dados de `r001` iguais aos de `uv run fastmcp call mcp_server/server.py detalhes_imovel '{"imovel_id":"r001"}'`; `Esc` fecha; tudo operável por teclado.
- [ ] **Step 6: Commit** `git commit -m "feat: filtros e ficha do imóvel"`

---

### Task 9: Simulador solar

**Files:**
- Modify: `docs/js/mapa.js` (`aplicarSol`, `mostrarVolume`), `docs/js/painel.js` (aba Sol), `docs/js/main.js` (barra solar), `docs/css/styles.css`

**Interfaces:**
- Consumes: `sol.js` (todas as funções), `estado.dataISO`, `estado.minutos`, `estado.andares`
- Produces: evento `"sol"` com `{ dataISO, minutos, pos }` emitido a cada mudança de data/hora/andares.

**Barra solar (`#barra-solar`):** campo `<input type="date">` (padrão: hoje); atalhos "Equinócio (20 mar)", "Solstício de junho (21 jun)", "Solstício de dezembro (21 dez)" do ano corrente; `<input type="range" min="0" max="1439" step="5">` com rótulo `HH:MM` e marcas de nascer e pôr do Sol sobre o trilho (faixa clara entre eles); botão reproduzir/pausar (um dia em 20 s, via `requestAnimationFrame`; desabilitado com `prefers-reduced-motion`); leitura "Azimute 123° · Elevação 45°" ou "Sol abaixo do horizonte". Sem imóvel selecionado, a posição é calculada para o centro do mapa.

**`aplicarSol(pos)`:**
- `map.setLight({ anchor: "map", position: [1.5, pos.azimute, Math.max(5, 90 - pos.elevacao)], intensity: dia ? 0.25 + 0.45 * sin(elev) : 0.08, color: corPorElevacao })` — cor quente (`#ffb36b`) abaixo de 12°, branca acima de 30°, interpolada entre os dois; noite: `#7d8fb3`.
- Tinta do céu: um `<div class="ceu">` sobre o mapa (`pointer-events: none`, `mix-blend-mode: soft-light`) cujo gradiente muda com a elevação — noite azul-escuro, crepúsculo âmbar no lado do azimute, dia neutro. Se `map.setSky` existir, use-o também.

**`mostrarVolume(imovel, andares, pos, dataISO)`** (fontes GeoJSON próprias: `sel-volume`, `sel-sombra`, `sel-arco`, `sel-sol`):
- Volume: `pegadaQuadrada(lat, lon, ladoDaPegada(area_m2))` extrudado a `andares × 3` m, cor `--destaque`. Terreno (`andares = 0`): só o contorno da pegada como camada `line`.
- Sombra: `poligonoSombra(...)` como camada `fill` preta com opacidade 0,35 (abaixo do volume). `null` → fonte vazia.
- Arco: `pontosDoArco(dataISO, lat, lon, 260)`; cada ponto vira um cubo flutuante (`pegadaQuadrada` de 5 m, `fill-extrusion-base = alturaM`, `fill-extrusion-height = alturaM + 5`), cor `--destaque` com opacidade 0,55. Recalcule só quando `dataISO` ou o imóvel mudar.
- Sol: cubo de 16 m na posição atual do arco (mesma construção com raio 260 m), cor `#ffd866`; oculto quando a elevação ≤ 0.
- `imovel = null` limpa as quatro fontes.

**Aba Sol da ficha (`#aba-sol`):** nascer, pôr, duração do dia e elevação máxima para a data; controle "Andares simulados" (`range` de 0 a 30; padrão 1 casa, 8 apartamento, 0 terreno) com o texto "O catálogo não informa a altura do imóvel: o número de andares é uma hipótese sua (3 m por andar)."; **rosa de insolação** em SVG: quatro pétalas (N, L, S, O) com comprimento proporcional às horas de sol direto (máximo = duração do dia), rótulo "N · 5,2 h" em cada uma, e uma agulha amarela no azimute atual do Sol; nota "Estimativa a céu aberto, com fachadas alinhadas aos pontos cardeais; não considera prédios vizinhos nem relevo." e, se `precisao_geo ≠ "rua"`, "Localização aproximada: os horários valem para a região, não para o endereço exato."

- [ ] **Step 1:** Implemente a barra solar e o estado (`dataISO`, `minutos`), emitindo `"sol"`.
- [ ] **Step 2:** Implemente `aplicarSol` e a tinta do céu; ligue ao evento `"sol"`.
- [ ] **Step 3:** Implemente `mostrarVolume`; ligue a `"selecao"`, `"sol"` e ao controle de andares.
- [ ] **Step 4:** Implemente a aba Sol e a rosa de insolação.
- [ ] **Step 5: Verificação no navegador:** selecione um apartamento em Natal; às 07:00 a sombra aponta para oeste e é longa; ao meio-dia é curta; às 17:00 aponta para leste; às 22:00 não há sombra nem Sol e o mapa escurece; 21 dez → arco ao sul do imóvel, 21 jun → ao norte; reproduzir anima Sol, sombra, luz e céu juntos; mudar andares de 8 para 20 alonga a sombra; os valores da aba Sol batem com `uv run fastmcp call mcp_server/server.py insolacao_imovel '{"imovel_id":"<id>","data":"2026-12-21"}'`. Capture telas de manhã, meio-dia e fim de tarde.
- [ ] **Step 6: Commit** `git commit -m "feat: simulador de Sol e sombra"`

---

### Task 10: Financiamento e tour das oportunidades

**Files:**
- Modify: `docs/js/painel.js` (aba Financiamento, botão do tour), `docs/js/mapa.js` (`tour`), `docs/css/styles.css`

**Interfaces:**
- Consumes: `financiamento.js` (`simular`, `serieParcelas`), `Chart` global
- Produces: `mapa.tour(lista, aoMudar) → cancelar()`; função pura `export function escolherTour(imoveis, n = 5)` em `painel.js` (menor `p_vp_mercado` não nulo entre `precisao_geo === "rua"`, completando com `"bairro"` se faltar; desempate por `id`).

- [ ] **Step 1: Teste que falha** (acrescente a `tests/js/painel.test.mjs`)

```js
import { escolherTour } from "../../docs/js/painel.js";

test("escolherTour prioriza rua e completa com bairro", () => {
  const im = [
    { id: "a", p_vp_mercado: 0.9, precisao_geo: "rua", lat: 1 },
    { id: "b", p_vp_mercado: 0.2, precisao_geo: "bairro", lat: 1 },
    { id: "c", p_vp_mercado: 0.5, precisao_geo: "rua", lat: 1 },
    { id: "d", p_vp_mercado: null, precisao_geo: "rua", lat: 1 },
    { id: "e", p_vp_mercado: 0.1, precisao_geo: "cidade", lat: 1 },
    { id: "f", p_vp_mercado: 0.3, precisao_geo: "rua", lat: null },
  ];
  assert.deepEqual(escolherTour(im, 3).map((i) => i.id), ["c", "a", "b"]);
  assert.deepEqual(escolherTour(im, 1).map((i) => i.id), ["c"]);
});
```

- [ ] **Step 2:** `node --test tests/js/` → FAIL; implemente `escolherTour` → PASS.
- [ ] **Step 3: Aba Financiamento (`#aba-fin`).** Controles: entrada (%) `range` 0–90 passo 5 (padrão 20), prazo (meses) `range` 12–420 passo 12 (padrão 360), taxa anual (%) `number` 0–35 passo 0,1 (padrão 10,5), alternância SAC/PRICE. Resultado: primeira e última parcela, total de juros, total pago, e "Desembolso inicial" decomposto em entrada + ITBI/registro (4,5%) + comissão de leiloeiro (5%, só se `leilao`). Gráfico de linha (Chart.js) de `serieParcelas`. `aceita_financiamento === false`: em vez dos controles, o aviso "Este imóvel da Caixa não aceita financiamento bancário; a compra deve ser feita integralmente com recursos próprios." e o custo total à vista. `null`: nota "O anúncio não informa se aceita financiamento; simulação estimada." Destrua a instância anterior do gráfico ao trocar de imóvel.
- [ ] **Step 4: Tour.** `mapa.tour(lista, aoMudar)`: para cada imóvel, `voarPara`, chama `aoMudar(imovel, i)` e espera 5 s; devolve `cancelar`. O painel mostra uma faixa "Oportunidade 2 de 5 — r123 · 38% abaixo da mediana" com botão "Parar"; qualquer interação do usuário com o mapa (`dragstart`, `wheel`) ou `Esc` cancela. Com `prefers-reduced-motion`, o tour avança apenas por botões "Anterior/Próximo". O tour usa `escolherTour(estado.imoveis)` (catálogo inteiro, não o filtro).
- [ ] **Step 5: Verificação no navegador:** para três imóveis (um financiável, um bloqueado, um de leilão), os números da aba batem com `uv run fastmcp call mcp_server/server.py simular_compra_financiamento '{"imovel_id":"<id>"}'`; o tour percorre 5 imóveis e para ao arrastar o mapa.
- [ ] **Step 6: Commit** `git commit -m "feat: simulador de financiamento e tour das oportunidades"`

---

### Task 11: Arena dos agentes com replay animado

**Files:**
- Create: `docs/js/arena.js`
- Modify: `docs/js/main.js` (carrega `data/benchmark.json`, cria a arena), `docs/css/styles.css`

**Interfaces:**
- Consumes: `replay.js` (`duracaoPasso`, `estadoEm`, `contadoresEm`, `duracaoMaxima`), `Chart`, `estado.porId`, `emitir("selecao", imovel)`
- Produces: `export function criarArena(container, benchmark)`.

**Layout da seção `#arena`:**

1. **Cabeçalho:** título "Arena dos agentes", parágrafo de 2 frases explicando que três arquiteturas responderam às mesmas 20 perguntas com o mesmo modelo local e as mesmas ferramentas MCP.
2. **Três cartões** (um por sistema, borda superior na cor da arquitetura): nome, nº de agentes, taxa de acerto em destaque (`14/20 · 70%`), alucinação, latência média, tokens médios.
3. **Dois gráficos lado a lado:** dispersão acerto × tokens médios com um ponto por arquitetura (rótulo direto ao lado do ponto, sem legenda separada; segundo eixo alternável para latência por um botão segmentado "Tokens | Latência"); e matriz categoria × sistema como tabela HTML com células sombreadas pela taxa e o texto `3/4`.
4. **Replay:**
   - Seletor de pergunta: 20 botões numerados agrupados por categoria (rótulo da categoria acima de cada grupo); cada botão mostra três pontinhos coloridos (verde = acerto, cinza = erro) com `aria-label` descritivo. Texto da pergunta selecionada abaixo.
   - Três colunas, uma por arquitetura. Em cada uma: um SVG (`viewBox="0 0 320 240"`) com os nós do sistema, o registro em texto do passo atual e os contadores (chamadas ao modelo, ferramentas, tokens, tempo decorrido).
   - Posições dos nós: `usuario` no topo ao centro; agente principal (`agente_unico`, `gerador`, `supervisor`) no centro; `verificador` à direita do gerador; os três especialistas em linha abaixo do supervisor; `mcp` na base ao centro. Rótulos legíveis: "Usuário", "Agente", "Gerador", "Verificador", "Supervisor", "Pesquisador de mercado", "Analista de imóveis", "Analista financeiro", "Servidor MCP".
   - Arestas: linhas finas `--borda` entre todos os pares que trocam mensagens em qualquer execução daquele sistema.
   - Animação: para o passo atual, um círculo (pulso) percorre a aresta de `de` para `para` conforme `progresso`; cor por tipo — pergunta/resposta `--texto`, delegação/relatório cor da arquitetura, ferramenta `--destaque`, veredito aprovado `#5fd38d`, reprovado/revisão `#ff7b72`. O nó de origem e o de destino ficam com opacidade total; os demais a 0,35. Arestas já percorridas ficam levemente mais claras (continuidade). Pequeno rótulo junto ao pulso com `rotulo`.
   - Registro: lista `<ol>` com os passos já ocorridos ("Supervisor → Pesquisador de mercado · Delegação" + `detalhe` recolhível em `<details>`), o atual em destaque, rolando para mantê-lo visível; `aria-live="polite"` apenas no modo passo a passo.
   - **Linha do tempo compartilhada** abaixo das três colunas: botão reproduzir/pausar, "passo anterior" / "próximo passo" (avança para a próxima fronteira de passo entre os três sistemas), velocidade (0,5× / 1× / 2× / 4×), `<input type="range">` de 0 a `duracaoMaxima` em segundos e leitura `3,2 s / 9,6 s`. Sobre o trilho, três marcadores coloridos indicando quando cada arquitetura termina. O relógio avança em tempo real × velocidade via `requestAnimationFrame`; cada coluna usa `estadoEm(execucao, t)`.
   - Ao concluir (`concluido`), a coluna revela a resposta (recolhida em 6 linhas, com "ver tudo"), o selo do veredito do juiz (correta / parcial / incorreta / alucinação) e a justificativa. Cada `imovel_id` citado vira um botão; clicar rola até `#mapa-secao` e emite `"selecao"` com o imóvel (ignore ids sem coordenada, mostrando-os como texto simples).
   - Nota fixa com `benchmark.nota_fidelidade`.
   - `prefers-reduced-motion`: sem reprodução automática nem pulso; apenas "anterior/próximo", com o nó ativo destacado.
5. Falha ao carregar `benchmark.json`: a seção mostra "Não foi possível carregar os resultados do benchmark." e o mapa continua funcionando.

- [ ] **Step 1:** Cartões, gráficos e matriz. Verifique os números contra `hpc_results/benchmark_summary.md` (verificador 14/20 = 70%; único e supervisor 12/20 = 60%).
- [ ] **Step 2:** Seletor de perguntas e desenho estático dos três grafos.
- [ ] **Step 3:** Relógio compartilhado, pulsos, registro e contadores.
- [ ] **Step 4:** Estado final (resposta, veredito, links para o mapa) e modo sem movimento.
- [ ] **Step 5: Verificação no navegador:** pergunta 1 reproduz do início ao fim; o agente único termina antes do supervisor; arrastar a linha do tempo para trás reverte grafos, registro e contadores de forma consistente; ao final os contadores são iguais aos totais do JSON; clicar em um id citado leva o mapa ao imóvel e abre a ficha; uma pergunta de categoria `pegadinha` e uma `fora_do_escopo` (possivelmente sem chamada de ferramenta) funcionam sem erro; console sem erros. Capture uma tela no meio da animação.
- [ ] **Step 6: Commit** `git commit -m "feat: Arena dos agentes com replay animado da comunicação"`

---

### Task 12: Acabamento, documentação e relatório de custo

**Files:**
- Modify: `README.md` (nova seção "7. Dashboard 3D (GitHub Pages)" e a árvore da seção 1), `docs/css/styles.css`, arquivos JS conforme os achados
- Modify: `dev/cost/usage.md` (regenerado)

- [ ] **Step 1: Revisão de acessibilidade e responsividade.** Em 375×812 e 1440×900: sem rolagem horizontal; painéis não cobrem controles do mapa; contraste AA dos textos sobre os painéis; ordem de tabulação lógica; todos os botões com nome acessível; `prefers-reduced-motion` respeitado (emule e confira tour, reprodução solar e replay). Corrija o que encontrar.
- [ ] **Step 2: Caminho de erro.** Renomeie temporariamente `docs/data/benchmark.json` e recarregue: a Arena mostra a mensagem de erro e o mapa funciona. Restaure o arquivo. Bloqueie `tiles.openfreemap.org` (ou altere a URL do estilo temporariamente) e confira o aviso com a tabela.
- [ ] **Step 3: Caminho relativo.** Sirva a partir da raiz do repositório (`python3 -m http.server 8766`) e abra `http://localhost:8766/docs/`: tudo deve carregar (simula o subcaminho do GitHub Pages).
- [ ] **Step 4: README.** Nova seção com: o que a página mostra; como regenerar os dados (`uv run python data/geocode_properties.py`, `uv run python -m src.export_site`); como ver localmente (`python3 -m http.server 8765 --directory docs`); como rodar os testes JS (`node --test tests/js/`); como publicar (Settings → Pages → Deploy from a branch → `main` / `/docs`) e a URL resultante; limitações declaradas (precisão da geocodificação, altura hipotética, sombra sem vizinhos, tempo por passo estimado no replay). Atualize a árvore de arquivos da seção 1 e a contagem de ferramentas.
- [ ] **Step 5: Suíte completa.** `uv run pytest -m "not live_judge" -q`, `uv run ruff check .`, `node --test tests/js/` → tudo PASS.
- [ ] **Step 6: Relatório de custo.** `uv run python tools/track_usage.py` → `dev/cost/usage.md` atualizado.
- [ ] **Step 7: Commit** `git commit -am "docs: README do dashboard e relatório de uso de tokens"`

---

## Cobertura da spec

| Seção da spec | Tarefa |
|---|---|
| 4.1 Geocodificação | 2, 3 |
| 4.2 Exportação | 5 |
| 5 Ferramentas MCP | 2, 4 |
| 6.1 Mapa 3D | 7 |
| 6.2 Painéis | 7, 8 |
| 6.3 Simulador solar | 6, 9 |
| 6.4 Voo guiado | 10 |
| 6.5 Financiamento | 6, 10 |
| 6.6 Arena e replay animado | 5, 6, 11 |
| 6.7 Gestalt | 7 (tokens e layout), 8, 9, 11 |
| 6.8 Acessibilidade e responsividade | 7, 12 |
| 7 Tratamento de erros | 7, 8, 11, 12 |
| 8 Testes | todas |
| 9 Rastreamento de custo | 1, 12 |

Fora deste plano (ação manual de quem administra o repositório): ativar o GitHub Pages em Settings → Pages.
