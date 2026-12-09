#!/usr/bin/env python3
"""Geocodifica o catálogo de imóveis via Nominatim, com cache de consultas em disco."""

from __future__ import annotations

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
from src.geo import dentro_do_rn, deslocar  # noqa: E402

DATA_DIR = Path(__file__).resolve().parent
CATALOGO_CSV = DATA_DIR / "real_properties.csv"
CONSULTAS_JSON = DATA_DIR / "geocode_queries.json"
SAIDA_CSV = DATA_DIR / "geocode_cache.csv"

USER_AGENT = "property-agents-rn-dashboard/0.1 (projeto academico)"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
VIEWBOX = "-38.7,-4.7,-34.9,-7.0"
PREFIXOS_RUA = {
    "rua",
    "r.",
    "avenida",
    "av",
    "av.",
    "travessa",
    "alameda",
    "rodovia",
    "estrada",
    "praca",
}
SALVAR_A_CADA = 25

Buscar = Callable[[str], "tuple[float, float] | None"]


def _limpar_titulo(titulo: str) -> str:
    """Remove trechos entre parênteses e tudo a partir de ' - '; normaliza espaços."""
    texto = re.sub(r"\([^)]*\)", " ", titulo)
    texto = texto.split(" - ")[0]
    return " ".join(texto.split())


def consultas_para(titulo: str, bairro: object, cidade: str) -> list[tuple[str, str]]:
    """Pares ``(precisao, consulta)`` em ordem de tentativa: rua, bairro, cidade."""
    consultas: list[tuple[str, str]] = []
    rua = _limpar_titulo(titulo if isinstance(titulo, str) else "")
    primeira = normalize_text(rua).split(" ")[0] if rua else ""
    bairro_txt = bairro.strip() if isinstance(bairro, str) else ""
    if primeira in PREFIXOS_RUA:
        consultas.append(("rua", f"{rua}, {bairro_txt}, {cidade}, RN, Brasil"))
    if bairro_txt:
        consultas.append(("bairro", f"{bairro_txt}, {cidade}, RN, Brasil"))
    consultas.append(("cidade", f"{cidade}, RN, Brasil"))
    return consultas


def geocodificar(df: pd.DataFrame, buscar: Buscar, cache: dict) -> pd.DataFrame:
    """Geocodifica cada imóvel no primeiro nível com resultado dentro do RN."""
    linhas = []
    for row in df.itertuples(index=False):
        for precisao, consulta in consultas_para(row.title, row.neighborhood, row.city):
            if consulta not in cache:
                cache[consulta] = buscar(consulta)
            achado = cache[consulta]
            if achado is not None and not dentro_do_rn(achado[0], achado[1]):
                achado = None
                cache[consulta] = None
            if achado is not None:
                lat, lon = deslocar(row.prop_id, achado[0], achado[1], precisao)
                linhas.append(
                    {"prop_id": row.prop_id, "lat": lat, "lon": lon, "precisao_geo": precisao}
                )
                break
    return pd.DataFrame(linhas, columns=["prop_id", "lat", "lon", "precisao_geo"])


def buscar_nominatim(consulta: str) -> tuple[float, float] | None:
    """Consulta o Nominatim (1 req/s); uma nova tentativa após 5 s em caso de erro."""
    params = {
        "q": consulta,
        "format": "jsonv2",
        "limit": 1,
        "countrycodes": "br",
        "viewbox": VIEWBOX,
        "bounded": 1,
    }
    for tentativa in range(2):
        try:
            resp = requests.get(
                NOMINATIM_URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=30
            )
            resp.raise_for_status()
            dados = resp.json()
            time.sleep(1.1)
            return (float(dados[0]["lat"]), float(dados[0]["lon"])) if dados else None
        except (requests.RequestException, ValueError):
            if tentativa == 1:
                raise
            time.sleep(5)
    return None  # inalcançável


def _salvar_consultas(cache: dict) -> None:
    CONSULTAS_JSON.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding="utf-8")


def main() -> None:
    df = pd.read_csv(CATALOGO_CSV)
    cache: dict = {}
    if CONSULTAS_JSON.exists():
        cache = json.loads(CONSULTAS_JSON.read_text(encoding="utf-8"))
    primeiras = [
        consultas_para(r.title, r.neighborhood, r.city)[0][1] for r in df.itertuples(index=False)
    ]
    novas = 0

    def buscar(consulta: str) -> tuple[float, float] | None:
        nonlocal novas
        resultado = buscar_nominatim(consulta)
        cache[consulta] = resultado
        novas += 1
        if novas % SALVAR_A_CADA == 0:
            _salvar_consultas(cache)
            feitos = sum(q in cache for q in primeiras)
            print(
                f"{novas} consultas novas; imóveis com 1ª consulta resolvida: "
                f"{feitos}/{len(primeiras)} (faltam {len(primeiras) - feitos})",
                flush=True,
            )
        return resultado

    try:
        geo = geocodificar(df, buscar, cache)
    finally:
        _salvar_consultas(cache)
    geo = geo.sort_values("prop_id").reset_index(drop=True)
    geo.to_csv(SAIDA_CSV, index=False)
    print(geo["precisao_geo"].value_counts().to_dict())
    print(f"sem localização: {len(df) - len(geo)} de {len(df)}")


if __name__ == "__main__":
    main()
