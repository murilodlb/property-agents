from bs4 import BeautifulSoup, Tag

from data.scraping.locations import (
    detect_city_and_neighborhood,
    detect_foreign_state,
)
from data.scraping.metrics import (
    extract_annotated_card_text,
    extract_metrics_from_text,
    extract_room_counts,
)


def test_suite_and_bathroom_summing_vs_explicit_total() -> None:
    # Core bug reported: 3 suítes + 1 banheiro social = 4 bathrooms total
    r1 = extract_room_counts("Casa 240 m², 3 quartos, 3 suítes, 1 banheiro, 2 vagas")
    assert r1 == {"bedrooms": 3, "suites": 3, "bathrooms": 4, "garage_spots": 2}

    # Bedroom-qualified "sendo N suíte(s)" + separate social bathroom
    r2 = extract_room_counts("Apartamento 98 m², 3 quartos (sendo 1 suíte), 1 banheiro e 2 vagas")
    assert r2 == {"bedrooms": 3, "suites": 1, "bathrooms": 2, "garage_spots": 2}

    # Suites + lavabo, no "banheiro" word
    r3 = extract_room_counts("Casa duplex com 3 suítes e 1 lavabo, 2 vagas de garagem")
    assert r3 == {"bedrooms": 3, "suites": 3, "bathrooms": 4, "garage_spots": 2}

    # Suites only (no "banheiro" or "lavabo" token) -> bathrooms == suites (not None)
    r4 = extract_room_counts("Apartamento 53 m², 2 quartos (sendo 2 suítes) e 1 vaga")
    assert r4 == {"bedrooms": 2, "suites": 2, "bathrooms": 2, "garage_spots": 1}

    # Review Focus #2: explicit total-bathroom prose must NOT double-count suites
    r5 = extract_room_counts("Apartamento 146 m², 3 quartos, 4 banheiros (sendo 3 suítes), 2 vagas")
    assert r5["bathrooms"] == 4 and r5["suites"] == 3

    r6 = extract_room_counts("Cobertura com 3 suítes e 5 banheiros no total, 3 vagas")
    assert r6["bathrooms"] == 5 and r6["suites"] == 3


def test_suite_before_bedrooms_does_not_understate_bedrooms() -> None:
    r = extract_room_counts("Com 1 suíte, 3 dormitórios, 1 wc social, 2 vagas")
    assert r["bedrooms"] == 3
    assert r["suites"] == 1
    assert r["bathrooms"] == 2


def test_duplicate_responsive_badges_do_not_double_count_bathrooms() -> None:
    # Review Focus #1: mobile + desktop badge rows inside the same card
    dup = "120 m² 3 Quartos 3 Suítes 1 Banheiro 2 Vagas | 3 Quartos 3 Suítes 1 Banheiro 2 Vagas"
    m = extract_metrics_from_text(dup, prop_type="casa")
    assert m["area_m2"] == 120.0
    assert m["bedrooms"] == 3
    assert m["suites"] == 3
    assert m["bathrooms"] == 4
    assert m["garage_spots"] == 2


def test_zero_suites_without_bathroom_stays_none_and_caixa_wc_preserved() -> None:
    # Review Focus #3b: "0 suítes" without bathroom info must NOT yield 0 bathrooms
    r_zero = extract_room_counts("Apartamento 2 quartos, 0 suítes, 1 vaga", prop_type="apartamento")
    assert r_zero["bedrooms"] == 2
    assert r_zero["suites"] == 0
    assert r_zero["bathrooms"] is None

    # Caixa description with WC + WC Emp + 2 lavabo(s)
    r_caixa = extract_room_counts(
        "Apartamento, 236.22 de área privativa, 3 qto(s), "
        "a.serv, WC, WC Emp, 2 lavabo(s), 3 vaga(s) de garagem."
    )
    assert r_caixa == {"bedrooms": 3, "suites": None, "bathrooms": 4, "garage_spots": 3}

    # Terreno domain rule
    assert extract_room_counts("Terreno 300 m²", prop_type="terreno") == {
        "bedrooms": 0,
        "suites": 0,
        "bathrooms": 0,
        "garage_spots": 0,
    }


def test_extract_annotated_card_text_recovers_icon_labels() -> None:
    # Review Focus #3a: numbers next to title/aria-label/class icons with no visible word
    html = """
    <article class="property-card">
      <h3>Casa em Candelária</h3>
      <ul class="specs">
        <li title="Área útil"><span>220m²</span></li>
        <li title="Quartos"><i class="icon-bed"></i><span>4</span></li>
        <li aria-label="Suítes"><i class="icon-suite"></i><span>3</span></li>
        <li data-original-title="Banheiros"><i class="icon-bath"></i><span>1</span></li>
        <li><img alt="Vagas" /><span>2</span></li>
      </ul>
    </article>
    """
    card = BeautifulSoup(html, "html.parser").find("article")
    assert isinstance(card, Tag)
    annotated = extract_annotated_card_text(card)
    m = extract_metrics_from_text(annotated, prop_type="casa")
    assert m["area_m2"] == 220.0
    assert m["bedrooms"] == 4
    assert m["suites"] == 3
    assert m["bathrooms"] == 4
    assert m["garage_spots"] == 2


def test_mossoro_and_greater_natal_neighborhood_detection() -> None:
    city, nb = detect_city_and_neighborhood(
        "Apartamento 3 quartos em Nova Betânia - Mossoró - RN"
    )
    assert city == "Mossoró" and nb == "Nova Betânia"

    city2, nb2 = detect_city_and_neighborhood(
        "Casa duplex em Vida Nova",
        fallbacks=["https://www.paivaefernandes.com.br/imoveis/a-venda/casa/parnamirim"],
    )
    assert city2 == "Parnamirim" and nb2 == "Vida Nova"


def test_strict_rn_rejects_unrecognized_city_without_rn_marker() -> None:
    # Review Focus #4: multi-state portal or sitemap URL without "- SP" must not become "Natal"
    city, _ = detect_city_and_neighborhood(
        "Casa 3 quartos Centro",
        fallbacks=["https://portal.kenlo.com.br/imovel/casa-pirassununga-3-quartos/CA001"],
        strict_rn=True,
    )
    assert city == ""

    assert detect_foreign_state("Apartamento Manaíra - João Pessoa/PB") is True
    assert detect_foreign_state("https://agencia.com.br/imoveis/pb/joao-pessoa/apto-123") is True
    assert detect_foreign_state("Cód. AP1234-PB em Ponta Negra - Natal - RN") is False


def test_accent_folded_slugs_and_strict_rn_with_marker() -> None:
    city, nb = detect_city_and_neighborhood(
        "Casa em condomínio",
        fallbacks=["https://agencia.com.br/imoveis/sao-goncalo-do-amarante/nova-betania"],
        strict_rn=True,
    )
    assert city == "São Gonçalo do Amarante"
    assert nb == "Nova Betânia"

    city_rn, _ = detect_city_and_neighborhood(
        "Casa em Bairro Desconhecido - RN",
        strict_rn=True,
    )
    assert city_rn == "Natal"

    city_cm, _ = detect_city_and_neighborhood("Terreno em ceara-mirim")
    assert city_cm == "Ceará-Mirim"
