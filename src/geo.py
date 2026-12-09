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
        1.9148 * math.sin(anomalia)
        + 0.02 * math.sin(2 * anomalia)
        + 0.0003 * math.sin(3 * anomalia)
    )
    long_ecl = anomalia + centro + _RAD * 102.9372 + math.pi
    declinacao = math.asin(math.sin(_OBLIQUIDADE) * math.sin(long_ecl))
    ascensao = math.atan2(math.sin(long_ecl) * math.cos(_OBLIQUIDADE), math.cos(long_ecl))
    phi = _RAD * lat
    horario = _RAD * (280.16 + 360.9856235 * dias) + _RAD * lon - ascensao
    elevacao = math.asin(
        math.sin(phi) * math.sin(declinacao)
        + math.cos(phi) * math.cos(declinacao) * math.cos(horario)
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
        return {
            "nascer": None,
            "por": None,
            "duracao_horas": 0.0,
            "elevacao_maxima_graus": round(maxima, 2),
            "horas_sol_por_fachada": {k: 0.0 for k in FACHADAS},
        }
    return {
        "nascer": _hhmm(acima[0]),
        "por": _hhmm(acima[-1]),
        "duracao_horas": round(len(acima) / 60.0, 2),
        "elevacao_maxima_graus": round(maxima, 2),
        "horas_sol_por_fachada": {k: round(v, 1) for k, v in fachadas.items()},
    }


def load_geocodes(path: str | Path | None = None) -> pd.DataFrame:
    """Load ``data/geocode_cache.csv`` indexed by ``prop_id``; empty frame if missing."""
    csv = (
        Path(path)
        if path
        else Path(__file__).resolve().parent.parent / "data" / "geocode_cache.csv"
    )
    colunas = ["lat", "lon", "precisao_geo"]
    if not csv.is_file():
        return pd.DataFrame(columns=colunas, index=pd.Index([], name="prop_id"))
    return pd.read_csv(csv, dtype={"prop_id": str}).set_index("prop_id")[colunas]
