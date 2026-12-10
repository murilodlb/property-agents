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
