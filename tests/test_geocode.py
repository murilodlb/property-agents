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
    df = pd.DataFrame(
        [
            {"prop_id": "r001", "title": "Rua A", "neighborhood": "Centro", "city": "Natal"},
            {"prop_id": "r002", "title": "Rua B", "neighborhood": "Centro", "city": "Natal"},
            {"prop_id": "r003", "title": "Rua C", "neighborhood": "Longe", "city": "Nenhures"},
        ]
    )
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
