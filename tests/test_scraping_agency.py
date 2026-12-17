import gzip
from pathlib import Path
from unittest.mock import MagicMock

import pandas as pd
import pytest
from bs4 import BeautifulSoup, Tag

from data.discover_rn_agencies import (
    extract_candidate_domains_from_search_html,
    probe_agency_domain,
)
from data.scrape_real_properties import (
    AgencyScraper,
    RawProperty,
    _extract_external_code,
    sanitize_items,
)
from data.scraping.pagination_and_sitemaps import (
    discover_next_page_url,
    fetch_sitemap_listing_urls,
    is_sale_detail_url,
)
from data.scraping.registry import (
    RN_AGENCY_REGISTRY,
    build_default_agency_urls,
    get_site_spec,
)


def test_discover_next_page_url_prefers_html_links_over_blind_guess() -> None:
    # Laravel / Livewire style ?page=2 discovered from anchor
    soup_page = BeautifulSoup(
        '<nav><a href="/imoveis/a-venda/natal-rn?page=2">2</a></nav>',
        "html.parser",
    )
    assert (
        discover_next_page_url(soup_page, "https://ibeda.com.br/imoveis/a-venda/natal-rn", 2)
        == "https://ibeda.com.br/imoveis/a-venda/natal-rn?page=2"
    )

    # rel="next" link tag
    soup_rel = BeautifulSoup(
        '<link rel="next" href="https://agencia.com.br/venda/page/3/" />',
        "html.parser",
    )
    assert (
        discover_next_page_url(soup_rel, "https://agencia.com.br/venda/page/2/", 3)
        == "https://agencia.com.br/venda/page/3/"
    )

    # Fallback when HTML has no pagination anchors: Suzana Nery path vs Kenlo ?pagina=N
    empty = BeautifulSoup("<html></html>", "html.parser")
    assert (
        discover_next_page_url(empty, "https://suzananeryimoveis.com.br/comprar/rn/natal/", 2)
        == "https://suzananeryimoveis.com.br/comprar/rn/natal/pagina-2/"
    )
    assert (
        discover_next_page_url(
            empty, "https://www.pereseperes.com.br/imoveis/a-venda/casa/natal", 2
        )
        == "https://www.pereseperes.com.br/imoveis/a-venda/casa/natal?pagina=2"
    )


def test_sitemap_harvester_handles_gzip_malformed_robots_and_filters() -> None:
    # Review Focus #5: gzipped child sitemap + malformed XML + rentals/blog/disallowed filtering
    robots = (
        b"User-agent: *\n"
        b"Disallow: /imovel/privado-\n"
        b"Sitemap: https://emobiimobiliaria.com.br/sitemap_index.xml\n"
    )
    index_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://emobiimobiliaria.com.br/post-sitemap.xml</loc></sitemap>
      <sitemap><loc>https://emobiimobiliaria.com.br/imovel-sitemap.xml.gz</loc></sitemap>
      <sitemap><loc>https://emobiimobiliaria.com.br/broken-sitemap.xml</loc></sitemap>
    </sitemapindex>"""
    imovel_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://emobiimobiliaria.com.br/imovel/apartamento-ponta-negra-id-101</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/casa-aluguel-tirol-id-102</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/privado-id-103</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/blog/mercado-imobiliario</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/casa-venda-lagoa-nova-id-104</loc></url>
      <url><loc>https://outrosite.com.br/imovel/casa-id-999</loc></url>
    </urlset>"""

    payloads: dict[str, bytes | None] = {
        "https://emobiimobiliaria.com.br/robots.txt": robots,
        "https://emobiimobiliaria.com.br/sitemap_index.xml": index_xml,
        "https://emobiimobiliaria.com.br/imovel-sitemap.xml.gz": gzip.compress(imovel_xml),
        "https://emobiimobiliaria.com.br/post-sitemap.xml": b"<urlset></urlset>",
        "https://emobiimobiliaria.com.br/broken-sitemap.xml": b"<not-valid-xml",
    }
    urls = fetch_sitemap_listing_urls(
        "https://emobiimobiliaria.com.br/",
        lambda u: payloads.get(u),
        max_urls=10,
    )
    assert urls == [
        "https://emobiimobiliaria.com.br/imovel/apartamento-ponta-negra-id-101",
        "https://emobiimobiliaria.com.br/imovel/casa-venda-lagoa-nova-id-104",
    ]
    assert is_sale_detail_url(urls[0], "emobiimobiliaria.com.br") is True


def test_discover_next_page_url_chaining_and_edge_cases() -> None:
    empty = BeautifulSoup("<html></html>", "html.parser")

    # Suzana Nery step-by-step chaining never nests /pagina-2/pagina-3/
    assert (
        discover_next_page_url(
            empty, "https://suzananeryimoveis.com.br/comprar/rn/natal/pagina-2/", 3
        )
        == "https://suzananeryimoveis.com.br/comprar/rn/natal/pagina-3/"
    )

    # Replaces existing ?pagina=N while preserving other query parameters
    assert (
        discover_next_page_url(
            empty, "https://www.pereseperes.com.br/imoveis/a-venda?ordem=preco&pagina=2", 3
        )
        == "https://www.pereseperes.com.br/imoveis/a-venda?ordem=preco&pagina=3"
    )

    # External rel="next" ignored; same-host "Próxima" / "›" accepted when carrying next_page_num
    soup = BeautifulSoup(
        '<link rel="next" href="https://externo.com.br/venda?page=3" />'
        '<a href="#">›</a>'
        '<a href="/imoveis/venda?page=3">Próxima</a>',
        "html.parser",
    )
    assert (
        discover_next_page_url(soup, "https://agencia.com.br/imoveis/venda?page=2", 3)
        == "https://agencia.com.br/imoveis/venda?page=3"
    )


def test_is_sale_detail_url_variants_and_sitemap_fallback_caps() -> None:
    assert is_sale_detail_url("https://www.agencia.com.br/imoveis/casa/1234", "agencia.com.br")
    assert is_sale_detail_url("https://agencia.com.br/comprar/rn/natal/9876", "agencia.com.br")
    assert (
        is_sale_detail_url(
            "https://agencia.com.br/imovel/casa-natal?pagina=2", "agencia.com.br"
        )
        is False
    )
    assert (
        is_sale_detail_url(
            "https://agencia.com.br/imovel/locacao-sala-12", "agencia.com.br"
        )
        is False
    )
    assert (
        is_sale_detail_url(
            "https://agencia.com.br/wp-content/uploads/123", "agencia.com.br"
        )
        is False
    )

    # Missing robots.txt -> falls back to /sitemap.xml, prioritizes property sitemaps, honors caps
    visited: list[str] = []
    index_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://agencia.com.br/post-sitemap.xml</loc></sitemap>
      <sitemap><loc>https://agencia.com.br/imoveis-sitemap.xml</loc></sitemap>
      <sitemap><loc>https://agencia.com.br/outro-sitemap.xml</loc></sitemap>
    </sitemapindex>"""
    imoveis_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://agencia.com.br/imovel/casa-1</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-1</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-2</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-3</loc></url>
    </urlset>"""

    def _fetch(url: str) -> bytes | None:
        visited.append(url)
        return {
            "https://agencia.com.br/sitemap.xml": index_xml,
            "https://agencia.com.br/imoveis-sitemap.xml": imoveis_xml,
            "https://agencia.com.br/outro-sitemap.xml": b"<urlset></urlset>",
        }.get(url)

    urls = fetch_sitemap_listing_urls(
        "https://agencia.com.br/comprar",
        _fetch,
        max_urls=2,
        max_child_sitemaps=1,
    )
    assert urls == [
        "https://agencia.com.br/imovel/casa-1",
        "https://agencia.com.br/imovel/casa-2",
    ]
    assert "https://agencia.com.br/post-sitemap.xml" not in visited
    assert "https://agencia.com.br/outro-sitemap.xml" not in visited


def _mock_resp(text: str, status: int = 200) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status
    resp.text = text
    resp.content = text.encode("utf-8")
    resp.headers = {}
    return resp


def test_parse_detail_page_and_sitemap_fallback_when_homepage_is_js_shell() -> None:
    sitemap_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://emobiimobiliaria.com.br/imovel/apartamento-capim-macio-natal-id-77</loc></url>
    </urlset>"""
    detail_html = """
    <html>
      <head>
        <title>Apartamento à venda em Capim Macio, Natal - RN - Cód. EM77</title>
        <meta name="description" content="Apartamento 105 m², 3 quartos sendo 3 suítes, \
1 banheiro social, 2 vagas por R$ 680.000,00." />
      </head>
      <body><h1>Apartamento em Capim Macio</h1><div>R$ 680.000,00</div></body>
    </html>
    """
    shell_html = "<html><body><div id='app'></div></body></html>"
    detail_url = "https://emobiimobiliaria.com.br/imovel/apartamento-capim-macio-natal-id-77"
    pages = {
        "https://emobiimobiliaria.com.br/": _mock_resp(shell_html),
        "https://emobiimobiliaria.com.br/robots.txt": _mock_resp("User-agent: *\nAllow: /\n"),
        "https://emobiimobiliaria.com.br/sitemap.xml": _mock_resp(sitemap_xml),
        detail_url: _mock_resp(detail_html),
    }
    scraper = AgencyScraper(
        urls=["https://emobiimobiliaria.com.br/"],
        max_pages=2,
        delay_s=0.0,
        use_sitemaps=True,
        max_sitemap_urls=10,
    )
    scraper._fetch = lambda u: ("ok", pages[u]) if u in pages else ("not_found", None)  # type: ignore[method-assign]
    items = scraper.run()
    assert len(items) == 1
    it = items[0]
    assert it.city == "Natal" and it.neighborhood == "Capim Macio"
    assert it.price_brl == 680_000.0 and it.area_m2 == 105.0
    assert it.bedrooms == 3 and it.bathrooms == 4 and it.garage_spots == 2


def test_enrich_missing_metrics_fills_missing_bathrooms_even_when_area_present() -> None:
    # Regression for ibeda.com.br cards: area_m2 came from URL slug (79m2), but bathrooms was None
    detail_html = """
    <html><head>
      <title>Apartamento em Ponta Negra - Natal/RN</title>
      <meta property="og:description"
        content="79m², 3 quartos, 2 suítes, 1 banheiro social, 2 vagas." />
    </head><body><h1>Apartamento Ponta Negra</h1></body></html>
    """
    url = "https://ibeda.com.br/imovel/apartamento-a-venda-3-quartos-ponta-negra-natal-rn-79m2-id-11"
    item = RawProperty(
        source="ibeda.com.br",
        external_code="11",
        title="Apartamento em Ponta Negra",
        prop_type="apartamento",
        city="Natal",
        neighborhood="Ponta Negra",
        price_brl=450_000.0,
        area_m2=79.0,
        bedrooms=3,
        bathrooms=None,
        garage_spots=None,
        url=url,
    )
    scraper = AgencyScraper(urls=[], delay_s=0.0, max_detail_fetches=10)
    scraper._fetch = lambda u: ("ok", _mock_resp(detail_html)) if u == url else ("not_found", None)  # type: ignore[method-assign]
    scraper.enrich_missing_metrics([item])
    assert item.bathrooms == 3  # 2 suítes + 1 banheiro social
    assert item.garage_spots == 2


def test_sanitize_items_drops_empty_city_from_strict_rn() -> None:
    bad = RawProperty(
        source="portal.kenlo.com.br",
        title="Casa 3 quartos",
        prop_type="casa",
        city="",
        price_brl=300_000.0,
        area_m2=120.0,
    )
    assert sanitize_items([bad]) == []


def test_save_agencies_snapshot(tmp_path: Path) -> None:
    from data.scrape_real_properties import save_agencies_snapshot

    snap_path = tmp_path / "agencies_snapshot.csv"
    items = [
        RawProperty(
            source="caixa",
            external_code="CX1",
            title="Casa Caixa",
            prop_type="casa",
            city="Natal",
            neighborhood="Tirol",
            price_brl=250_000.0,
            area_m2=100.0,
        ),
        RawProperty(
            source="ibeda.com.br",
            external_code="10",
            title="Apartamento Ponta Negra",
            prop_type="apartamento",
            city="Natal",
            neighborhood="Ponta Negra",
            price_brl=420_000.0,
            area_m2=80.0,
            bedrooms=2,
            bathrooms=2,
            garage_spots=1,
            url="https://ibeda.com.br/imovel/apto-10",
        ),
        RawProperty(
            source="ibeda.com.br",
            external_code="10",
            title="Apartamento Ponta Negra",
            prop_type="apartamento",
            city="Natal",
            neighborhood="",
            price_brl=420_000.0,
            area_m2=80.0,
            url="https://ibeda.com.br/imovel/apto-10",
        ),
        RawProperty(
            source="portal.kenlo.com.br",
            external_code="CA99",
            title="Casa sem cidade RN",
            prop_type="casa",
            city="",
            price_brl=350_000.0,
            area_m2=130.0,
        ),
        RawProperty(
            source="pereseperes.com.br",
            external_code="TE01-PEP",
            title="Terreno em Cotovelo",
            prop_type="terreno",
            city="Parnamirim",
            neighborhood="Cotovelo",
            price_brl=180_000.0,
            area_m2=360.0,
            url="https://www.pereseperes.com.br/imovel/terreno-cotovelo/TE01-PEP",
        ),
    ]
    count = save_agencies_snapshot(items, snap_path)
    assert count == 2
    assert snap_path.is_file()
    df = pd.read_csv(snap_path)
    assert len(df) == 2
    assert "caixa" not in set(df["source"])
    assert list(df["prop_id"]) == ["r001", "r002"]


def test_parse_card_uses_annotated_icons_and_strict_rn_for_aggregator() -> None:
    card_html = """
    <article class="property-card">
      <h3>Casa em Condomínio</h3>
      <a href="/imovel/casa-pirassununga-id-55">Ver imóvel</a>
      <span class="price">R$ 550.000,00</span>
      <ul class="specs">
        <li title="Área"><span>180 m²</span></li>
        <li title="Quartos"><i class="icon-bed"></i><span>4</span></li>
        <li aria-label="Suítes"><i class="icon-suite"></i><span>3</span></li>
        <li data-original-title="Banheiros"><i class="icon-bath"></i><span>1</span></li>
        <li><img alt="Vagas" /><span>2</span></li>
      </ul>
    </article>
    """
    card = BeautifulSoup(card_html, "html.parser").find("article")
    assert isinstance(card, Tag)

    strict_scraper = AgencyScraper(urls=[], strict_rn_domains={"portal.kenlo.com.br"})
    strict_item = strict_scraper._parse_card(
        card, "portal.kenlo.com.br", "https://portal.kenlo.com.br/imoveis"
    )
    assert strict_item is not None
    assert strict_item.city == ""
    assert strict_item.bathrooms == 4  # 3 suítes + 1 banheiro via icon hints
    assert strict_item.bedrooms == 4
    assert strict_item.garage_spots == 2
    assert sanitize_items([strict_item]) == []


def test_detail_text_and_parse_detail_page_ignore_related_carousel_and_rentals() -> None:
    html_with_related = """
    <html>
      <head>
        <title>Casa à venda em Tirol, Natal - RN - Cód. T42</title>
        <meta name="description" content="Casa com 160 m² em Tirol." />
      </head>
      <body>
        <h1>Casa em Tirol</h1>
        <div class="price">R$ 750.000,00</div>
        <ul class="specs">
          <li title="Quartos"><span>3</span></li>
          <li aria-label="Suítes"><span>2</span></li>
          <li title="Banheiros"><span>1</span></li>
          <li><img alt="Vagas" /><span>2</span></li>
        </ul>
        <section class="imoveis-relacionados">
          <article class="card">Mansão 500 m², 6 quartos, 8 banheiros por R$ 3.500.000,00</article>
        </section>
        <div id="semelhantes">Cobertura 400 m², 5 suítes, R$ 2.900.000,00</div>
      </body>
    </html>
    """
    scraper = AgencyScraper(urls=[])
    item = scraper.parse_detail_page(
        html_with_related,
        "https://agencia.com.br/imovel/casa-tirol-id-42",
        "agencia.com.br",
    )
    assert item is not None
    assert item.price_brl == 750_000.0
    assert item.area_m2 == 160.0
    assert item.bedrooms == 3
    assert item.bathrooms == 3  # 2 suítes + 1 banheiro, NOT 8 from related carousel
    assert item.garage_spots == 2
    assert item.city == "Natal" and item.neighborhood == "Tirol"
    assert item.external_code == "T42"

    rental_html = """
    <html>
      <head><title>Apartamento para locação em Ponta Negra, Natal - RN</title></head>
      <body><h1>Apartamento para aluguel</h1><div>R$ 30.000,00/mês</div></body>
    </html>
    """
    assert (
        scraper.parse_detail_page(
            rental_html,
            "https://agencia.com.br/imovel/apto-aluguel-1",
            "agencia.com.br",
        )
        is None
    )

    json_ld_html = """
    <html>
      <head>
        <title>Apartamento em Candelária, Natal - RN</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Apartment",
            "name": "Apartamento em Candelária, Natal - RN",
            "description": "95 m², 3 quartos",
            "sku": "LD95",
            "url": "https://agencia.com.br/imovel/apto-candelaria-95",
            "offers": {"@type": "Offer", "price": "510000"}
          }
        </script>
      </head>
      <body>
        <h1>Apartamento Candelária</h1>
        <ul class="specs">
          <li title="Suítes"><span>2</span></li>
          <li title="Banheiros"><span>1</span></li>
          <li title="Vagas"><span>2</span></li>
        </ul>
      </body>
    </html>
    """
    ld_item = scraper.parse_detail_page(
        json_ld_html,
        "https://agencia.com.br/imovel/apto-candelaria-95",
        "agencia.com.br",
    )
    assert ld_item is not None
    assert ld_item.external_code == "LD95"
    assert ld_item.area_m2 == 95.0
    assert ld_item.bathrooms == 3
    assert ld_item.garage_spots == 2


def test_agency_scraper_adaptive_pagination_and_enrichment_priority() -> None:
    page1_html = """
    <html><body>
      <article class="card">
        <h3>Casa em Lagoa Nova</h3>
        <a href="/imovel/casa-1">Ver</a>
        <span>R$ 400.000,00 - 120 m² - 3 quartos - 2 banheiros - Natal - RN</span>
      </article>
      <nav><a href="/imoveis?page=2">2</a></nav>
    </body></html>
    """
    # Page 2 deliberately points back to page 1 to verify visited-URL loop guard stops immediately
    page2_html = """
    <html><body>
      <article class="card">
        <h3>Apartamento em Tirol</h3>
        <a href="/imovel/apto-2">Ver</a>
        <span>R$ 520.000,00 - 90 m² - 2 quartos - 2 banheiros - Natal - RN</span>
      </article>
      <link rel="next" href="/imoveis" />
    </body></html>
    """
    fetches: list[str] = []
    pages = {
        "https://agencia.com.br/imoveis": _mock_resp(page1_html),
        "https://agencia.com.br/imoveis?page=2": _mock_resp(page2_html),
    }

    def _fake_fetch(url: str) -> tuple[str, MagicMock | None]:
        fetches.append(url)
        return ("ok", pages[url]) if url in pages else ("not_found", None)

    scraper = AgencyScraper(
        urls=["https://agencia.com.br/imoveis"],
        max_pages=5,
        delay_s=0.0,
        use_sitemaps=False,
    )
    scraper._fetch = _fake_fetch  # type: ignore[method-assign]
    items = scraper.run()
    assert len(items) == 2
    assert fetches == [
        "https://agencia.com.br/imoveis",
        "https://agencia.com.br/imoveis?page=2",
    ]

    # Enrichment priority: missing area_m2 must be fetched before missing bathrooms under budget=1
    item_no_bath = RawProperty(
        source="agencia.com.br",
        title="Apto com área",
        prop_type="apartamento",
        city="Natal",
        price_brl=300_000.0,
        area_m2=70.0,
        bathrooms=None,
        url="https://agencia.com.br/imovel/sem-banheiro",
    )
    item_no_area = RawProperty(
        source="agencia.com.br",
        title="Casa sem área",
        prop_type="casa",
        city="Natal",
        price_brl=450_000.0,
        area_m2=None,
        bathrooms=2,
        url="https://agencia.com.br/imovel/sem-area",
    )
    detail_fetches: list[str] = []

    def _fake_detail_fetch(url: str) -> tuple[str, MagicMock | None]:
        detail_fetches.append(url)
        html = "<html><head><title>Casa 150 m², 3 quartos</title></head><body></body></html>"
        return ("ok", _mock_resp(html))

    enrich_scraper = AgencyScraper(urls=[], delay_s=0.0, max_detail_fetches=1)
    enrich_scraper._fetch = _fake_detail_fetch  # type: ignore[method-assign]
    filled = enrich_scraper.enrich_missing_metrics([item_no_bath, item_no_area])
    assert filled == 1
    assert detail_fetches == ["https://agencia.com.br/imovel/sem-area"]
    assert item_no_area.area_m2 == 150.0


def test_cli_defaults_and_sitemap_flags() -> None:
    from data.scrape_real_properties import build_parser

    parser = build_parser()
    defaults = parser.parse_args([])
    assert defaults.max_pages == 8
    assert defaults.max_detail_fetches == 250
    assert defaults.use_sitemaps is True
    assert defaults.max_sitemap_urls == 120
    assert defaults.save_agencies_snapshot is None

    disabled = parser.parse_args(
        ["--no-sitemaps", "--max-sitemap-urls", "40", "--save-agencies-snapshot", "snap.csv"]
    )
    assert disabled.use_sitemaps is False
    assert disabled.max_sitemap_urls == 40
    assert disabled.save_agencies_snapshot == "snap.csv"


def test_parse_detail_page_does_not_misclassify_residential_prose_as_comercial() -> None:
    # Residential descriptions often say "prédio com elevador", "perto de lojas", "ótimo ponto"
    apt_html = """
    <html>
      <head>
        <title>Apartamento à venda em Capim Macio, Natal - RN - Cód. AP90</title>
        <meta name="description"
          content="Lindo apartamento de 90 m², 3 quartos, prédio com elevador, \
perto de lojas e ótimo ponto." />
      </head>
      <body>
        <h1>Apartamento em Capim Macio</h1>
        <div>R$ 540.000,00</div>
      </body>
    </html>
    """
    scraper = AgencyScraper(urls=[])
    item = scraper.parse_detail_page(
        apt_html,
        "https://agencia.com.br/imovel/apartamento-capim-macio-id-90",
        "agencia.com.br",
    )
    assert item is not None
    assert item.prop_type == "apartamento"
    assert item.area_m2 == 90.0
    assert item.price_brl == 540_000.0

    comercial_html = """
    <html>
      <head><title>Sala Comercial no Centro, Natal - RN</title></head>
      <body><h1>Sala Comercial</h1><div>R$ 250.000,00 - 45 m²</div></body>
    </html>
    """
    assert (
        scraper.parse_detail_page(
            comercial_html,
            "https://agencia.com.br/imovel/sala-comercial-centro-id-12",
            "agencia.com.br",
        )
        is None
    )


def test_delay_s_enforced_across_sitemap_and_failed_detail_fetches(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sleep_calls: list[float] = []
    monkeypatch.setattr("data.scrape_real_properties.time.sleep", sleep_calls.append)

    robots = b"User-agent: *\nSitemap: https://agencia.com.br/sitemap_index.xml\n"
    sitemap_index = """<?xml version="1.0" encoding="UTF-8"?>
    <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://agencia.com.br/imovel-sitemap.xml</loc></sitemap>
    </sitemapindex>"""
    imovel_sitemap = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://agencia.com.br/imovel/casa-missing-id-1</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-ok-id-2</loc></url>
    </urlset>"""
    detail_ok_html = """
    <html>
      <head><title>Casa em Tirol, Natal - RN</title></head>
      <body><h1>Casa em Tirol</h1>
        <div>120 m² - 3 quartos - 2 banheiros - R$ 480.000,00</div>
      </body>
    </html>
    """

    def _bytes_resp(raw: bytes) -> MagicMock:
        resp = MagicMock()
        resp.status_code = 200
        resp.content = raw
        resp.text = raw.decode("utf-8")
        resp.headers = {}
        return resp

    pages: dict[str, MagicMock] = {
        "https://agencia.com.br/": _mock_resp("<html><body><div id='app'></div></body></html>"),
        "https://agencia.com.br/robots.txt": _bytes_resp(robots),
        "https://agencia.com.br/sitemap_index.xml": _mock_resp(sitemap_index),
        "https://agencia.com.br/imovel-sitemap.xml": _mock_resp(imovel_sitemap),
        "https://agencia.com.br/imovel/casa-ok-id-2": _mock_resp(detail_ok_html),
    }
    fetch_calls: list[str] = []

    def _fake_fetch(url: str) -> tuple[str, MagicMock | None]:
        fetch_calls.append(url)
        return ("ok", pages[url]) if url in pages else ("not_found", None)

    scraper = AgencyScraper(
        urls=["https://agencia.com.br/"],
        max_pages=2,
        delay_s=0.25,
        use_sitemaps=True,
        max_sitemap_urls=10,
    )
    scraper._fetch = _fake_fetch  # type: ignore[method-assign]
    items = scraper.run()
    assert len(items) == 1
    assert len(fetch_calls) == 6  # home, robots, index, child sitemap, 404 detail, ok detail
    assert sleep_calls == [0.25] * len(fetch_calls)

    sleep_calls.clear()
    enrich_fetches: list[str] = []

    def _fake_enrich_fetch(url: str) -> tuple[str, MagicMock | None]:
        enrich_fetches.append(url)
        if url.endswith("not-found"):
            return ("not_found", None)
        if url.endswith("bad-html"):
            bad = _mock_resp("")
            bad.text = None  # triggers TypeError in BeautifulSoup
            return ("ok", bad)
        ok_html = "<html><head><title>Casa 140 m², 3 quartos, 2 banheiros</title></head></html>"
        return ("ok", _mock_resp(ok_html))

    enrich_items = [
        RawProperty(
            source="agencia.com.br",
            title="Casa 1",
            prop_type="casa",
            city="Natal",
            price_brl=300_000.0,
            area_m2=None,
            url="https://agencia.com.br/imovel/not-found",
        ),
        RawProperty(
            source="agencia.com.br",
            title="Casa 2",
            prop_type="casa",
            city="Natal",
            price_brl=310_000.0,
            area_m2=None,
            url="https://agencia.com.br/imovel/bad-html",
        ),
        RawProperty(
            source="agencia.com.br",
            title="Casa 3",
            prop_type="casa",
            city="Natal",
            price_brl=320_000.0,
            area_m2=None,
            url="https://agencia.com.br/imovel/ok",
        ),
    ]
    enrich_scraper = AgencyScraper(urls=[], delay_s=0.25, max_detail_fetches=10)
    enrich_scraper._fetch = _fake_enrich_fetch  # type: ignore[method-assign]
    filled = enrich_scraper.enrich_missing_metrics(enrich_items)
    assert filled == 1
    assert len(enrich_fetches) == 3
    assert sleep_calls == [0.25] * 3


def test_rn_agency_registry_covers_all_residential_types_and_cities() -> None:
    urls = build_default_agency_urls()
    domains = {spec.domain for spec in RN_AGENCY_REGISTRY}
    # Existing 8 + newly added Natal/Parnamirim/Mossoró agencies
    assert len(domains) >= 14
    assert {
        "pereseperes.com.br",
        "gilmaramaralimoveis.com.br",
        "dnnegociosimobiliarios.com.br",
    } <= domains
    assert {
        "barettaimoveis.com.br",
        "paivaefernandes.com.br",
        "caiofernandes.com.br",
        "nlimoveis.com.br",
    } <= domains

    # Previously terreno-only agencies now query apartamento and casa too
    for dom in (
        "gilmaramaralimoveis.com.br",
        "dnnegociosimobiliarios.com.br",
        "marizaldaimoveis.com.br",
    ):
        spec = get_site_spec(dom)
        assert spec is not None
        joined = " ".join(spec.seed_urls)
        assert "apartamento" in joined and "casa" in joined and "terreno" in joined

    # Aggregator portal.kenlo.com.br is marked strict_rn + is_aggregator and city-scoped
    kenlo = get_site_spec("portal.kenlo.com.br")
    assert kenlo is not None and kenlo.strict_rn is True and kenlo.is_aggregator is True
    assert all(
        any(
            c in u
            for c in ("natal", "parnamirim", "mossoro", "macaiba", "extremoz", "sao-goncalo")
        )
        for u in kenlo.seed_urls
    )
    assert len(urls) >= 35


def test_probe_agency_domain_and_search_html_extractor() -> None:
    search_html = """
    <html><body>
      <a href="https://www.zapimoveis.com.br/venda/rn+natal">Zap</a>
      <a href="https://www.novaimobiliariarn.com.br/imoveis/a-venda/natal">Nova RN</a>
      <a href="https://www.facebook.com/novaimobiliaria">FB</a>
    </body></html>
    """
    cands = extract_candidate_domains_from_search_html(search_html)
    assert "novaimobiliariarn.com.br" in cands
    assert "zapimoveis.com.br" not in cands  # national anti-bot portals excluded
    assert "facebook.com" not in cands

    sitemap = """<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://novaimobiliariarn.com.br/imovel/casa-natal-id-1</loc></url>
    </urlset>"""
    detail = """<html><head><title>Casa em Tirol - Natal/RN</title>
      <meta name="description" content="Casa 180 m², 3 suítes, 1 banheiro, R$ 550.000" />
    </head><body><h1>Casa Tirol</h1><div>R$ 550.000</div></body></html>"""
    fake_pages = {
        "https://novaimobiliariarn.com.br/": ("ok", _mock_resp("<html></html>")),
        "https://novaimobiliariarn.com.br/imoveis/a-venda": ("not_found", None),
        "https://novaimobiliariarn.com.br/comprar": ("not_found", None),
        "https://novaimobiliariarn.com.br/robots.txt": (
            "ok",
            _mock_resp("User-agent: *\nAllow: /\n"),
        ),
        "https://novaimobiliariarn.com.br/sitemap.xml": ("ok", _mock_resp(sitemap)),
        "https://novaimobiliariarn.com.br/imovel/casa-natal-id-1": ("ok", _mock_resp(detail)),
    }
    report = probe_agency_domain(
        "novaimobiliariarn.com.br",
        fetch_fn=lambda u: fake_pages.get(u, ("not_found", None)),
    )
    assert report.status == "productive"
    assert report.sitemap_url_count == 1
    assert report.valid_rn_sample == 1
    assert "https://novaimobiliariarn.com.br/" in report.recommended_urls

    # Blocked (403) domain must be reported as blocked and NEVER recommended
    blocked = probe_agency_domain(
        "bloqueada.com.br",
        fetch_fn=lambda u: ("blocked", None),
    )
    assert blocked.status == "blocked"
    assert blocked.recommended_urls == []

    # Registered RN domains, gov.br, wikipedia, loft, and wrapped DDG redirect links
    extra_search = """
    <html><body>
      <a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.outraagencia.com.br%2Fvenda">Outra</a>
      <a href="https://www.pereseperes.com.br/imoveis/a-venda/casa/natal">Already registered</a>
      <a href="https://www.loft.com.br/venda/rn">Loft</a>
      <a href="https://natal.gov.br/">Gov</a>
      <a href="https://pt.wikipedia.org/wiki/Natal">Wiki</a>
    </body></html>
    """
    extra_cands = extract_candidate_domains_from_search_html(extra_search)
    assert extra_cands == ["outraagencia.com.br"]


def test_agency_scraper_applies_registry_default_city_strict_rn_and_force_sitemap() -> None:
    card_html = """
    <article class="property-card">
      <h3>Casa em Bairro Nobre</h3>
      <a href="/imovel/casa-nobre-10">Ver imóvel</a>
      <span>R$ 420.000,00 - 130 m² - 3 quartos - 2 banheiros</span>
    </article>
    """
    card = BeautifulSoup(card_html, "html.parser").find("article")
    assert isinstance(card, Tag)

    scraper = AgencyScraper(urls=[], delay_s=0.0, sitemap_fallback_threshold=1)
    mossoro_item = scraper._parse_card(
        card,
        "barettaimoveis.com.br",
        "https://www.barettaimoveis.com.br/imoveis/a-venda/casa",
    )
    assert mossoro_item is not None
    assert mossoro_item.city == "Mossoró"

    parnamirim_item = scraper._parse_card(
        card,
        "paivaefernandes.com.br",
        "https://www.paivaefernandes.com.br/imoveis/a-venda/casa",
    )
    assert parnamirim_item is not None
    assert parnamirim_item.city == "Parnamirim"

    strict_item = scraper._parse_card(
        card,
        "caiofernandes.com.br",
        "https://www.caiofernandes.com.br/",
    )
    assert strict_item is not None
    assert strict_item.city == ""

    # force_sitemap=True harvests sitemap even when catalog yields >= sitemap_fallback_threshold
    catalog_html = """
    <html><body>
      <article class="property-card">
        <h3>Casa em Tirol, Natal - RN</h3>
        <a href="/imovel/casa-tirol-id-1">Ver</a>
        <span>R$ 500.000,00 - 140 m² - 3 quartos - 2 banheiros</span>
      </article>
    </body></html>
    """
    sitemap_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://emobiimobiliaria.com.br/imovel/apartamento-capim-macio-id-2</loc></url>
    </urlset>"""
    detail_html = """
    <html>
      <head><title>Apartamento em Capim Macio, Natal - RN</title></head>
      <body><h1>Apartamento</h1><div>R$ 610.000,00 - 95 m² - 3 quartos - 2 banheiros</div></body>
    </html>
    """
    pages = {
        "https://emobiimobiliaria.com.br/": _mock_resp(catalog_html),
        "https://emobiimobiliaria.com.br/robots.txt": _mock_resp("User-agent: *\nAllow: /\n"),
        "https://emobiimobiliaria.com.br/sitemap.xml": _mock_resp(sitemap_xml),
        "https://emobiimobiliaria.com.br/imovel/apartamento-capim-macio-id-2": _mock_resp(
            detail_html
        ),
    }
    force_scraper = AgencyScraper(
        urls=["https://emobiimobiliaria.com.br/"],
        max_pages=1,
        delay_s=0.0,
        use_sitemaps=True,
        sitemap_fallback_threshold=1,
    )
    force_scraper._fetch = lambda u: ("ok", pages[u]) if u in pages else ("not_found", None)  # type: ignore[method-assign]
    items = force_scraper.run()
    assert len(items) == 2
    assert {it.city for it in items} == {"Natal"}

    # Explicit overrides for default_city_by_domain and force_sitemap_domains
    custom_scraper = AgencyScraper(
        urls=[],
        default_city_by_domain={"customagencia.com.br": "Caicó"},
        force_sitemap_domains={"customagencia.com.br"},
    )
    custom_item = custom_scraper._parse_card(
        card,
        "customagencia.com.br",
        "https://customagencia.com.br/imoveis",
    )
    assert custom_item is not None
    assert custom_item.city == "Caicó"
    assert "customagencia.com.br" in custom_scraper.force_sitemap_domains


def test_discover_rn_agencies_cli_writes_productive_urls_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from data.discover_rn_agencies import ProbeReport
    from data.discover_rn_agencies import main as discover_main
    from data.scrape_real_properties import _read_urls_file

    def _fake_probe(domain_or_url: str, **_: object) -> ProbeReport:
        clean = domain_or_url.lower().removeprefix("www.")
        if clean == "boaagencia.com.br":
            return ProbeReport(
                domain=clean,
                status="productive",
                card_count=4,
                sitemap_url_count=0,
                valid_rn_sample=4,
                recommended_urls=["https://boaagencia.com.br/imoveis/a-venda"],
            )
        return ProbeReport(
            domain=clean,
            status="blocked",
            card_count=0,
            sitemap_url_count=0,
            valid_rn_sample=0,
            recommended_urls=[],
        )

    monkeypatch.setattr("data.discover_rn_agencies.probe_agency_domain", _fake_probe)
    out_file = tmp_path / "discovered_urls.txt"
    exit_code = discover_main(
        [
            "--domains",
            "boaagencia.com.br",
            "bloqueada.com.br",
            "--output-urls",
            str(out_file),
        ]
    )
    assert exit_code == 0
    assert _read_urls_file(str(out_file)) == ["https://boaagencia.com.br/imoveis/a-venda"]


def test_probe_agency_domain_enforces_live_delay_and_robots_txt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # (a) Default live delay_s >= 1.0 when fetch_fn is None
    sleep_calls: list[float] = []
    monkeypatch.setattr("data.scrape_real_properties.time.sleep", sleep_calls.append)
    monkeypatch.setattr(
        AgencyScraper,
        "_fetch",
        lambda _self, _url: ("not_found", None),
    )
    dead_report = probe_agency_domain("exemplo-delay.com.br")
    assert dead_report.status == "unreachable"
    assert len(sleep_calls) >= 5  # robots.txt + 4 PROBE_PATHS + sitemap probes
    assert all(delay >= 1.0 for delay in sleep_calls)

    # (b) robots.txt Disallow blocks catalog/card/sitemap URLs, caches robots.txt, and
    # external-domain card URLs are never fetched
    robots_txt = (
        "User-agent: *\n"
        "Disallow: /imoveis/a-venda\n"
        "Disallow: /imovel/privado-\n"
        "Sitemap: https://respeitarobots.com.br/sitemap.xml\n"
    )
    home_html = """
    <html><body>
      <article class="property-card">
        <h3>Casa Privada em Tirol</h3>
        <a href="/imovel/privado-1">Ver</a>
        <span>R$ 450.000,00 - Natal - RN</span>
      </article>
      <article class="property-card">
        <h3>Casa Externa</h3>
        <a href="https://externo.com.br/imovel/casa-ext">Ver</a>
        <span>R$ 460.000,00 - Natal - RN</span>
      </article>
      <article class="property-card">
        <h3>Casa Aberta em Tirol</h3>
        <a href="/imovel/casa-tirol-2">Ver</a>
        <span>R$ 520.000,00 - Natal - RN</span>
      </article>
    </body></html>
    """
    sitemap_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://respeitarobots.com.br/imovel/privado-99</loc></url>
      <url><loc>https://respeitarobots.com.br/imovel/casa-natal-3</loc></url>
    </urlset>"""
    detail_html = """
    <html>
      <head><title>Casa em Tirol, Natal - RN</title></head>
      <body><h1>Casa Tirol</h1><div>160 m² - 3 quartos - 2 banheiros - R$ 520.000,00</div></body>
    </html>
    """
    pages = {
        "https://respeitarobots.com.br/robots.txt": _mock_resp(robots_txt),
        "https://respeitarobots.com.br/": _mock_resp(home_html),
        "https://respeitarobots.com.br/imoveis/a-venda": _mock_resp(detail_html),
        "https://respeitarobots.com.br/sitemap.xml": _mock_resp(sitemap_xml),
        "https://respeitarobots.com.br/imovel/privado-1": _mock_resp(detail_html),
        "https://respeitarobots.com.br/imovel/privado-99": _mock_resp(detail_html),
        "https://respeitarobots.com.br/imovel/casa-tirol-2": _mock_resp(detail_html),
        "https://respeitarobots.com.br/imovel/casa-natal-3": _mock_resp(detail_html),
    }
    fetched_urls: list[str] = []

    def _tracking_fetch(url: str) -> tuple[str, MagicMock | None]:
        fetched_urls.append(url)
        return ("ok", pages[url]) if url in pages else ("not_found", None)

    report = probe_agency_domain(
        "respeitarobots.com.br",
        fetch_fn=_tracking_fetch,
        sample_detail_limit=5,
    )
    assert fetched_urls.count("https://respeitarobots.com.br/robots.txt") == 1
    assert "https://respeitarobots.com.br/imoveis/a-venda" not in fetched_urls
    assert "https://respeitarobots.com.br/imovel/privado-1" not in fetched_urls
    assert "https://respeitarobots.com.br/imovel/privado-99" not in fetched_urls
    assert "https://externo.com.br/imovel/casa-ext" not in fetched_urls
    assert "https://respeitarobots.com.br/imovel/casa-tirol-2" in fetched_urls
    assert "https://respeitarobots.com.br/imovel/casa-natal-3" in fetched_urls
    assert report.status == "productive"
    assert report.valid_rn_sample >= 1

    # (c) 401/403 on robots.txt marks domain blocked immediately without probing catalog paths
    blocked_fetches: list[str] = []
    blocked_rep = probe_agency_domain(
        "robotsbloqueado.com.br",
        fetch_fn=lambda u: (blocked_fetches.append(u) or ("blocked", None)),
    )
    assert blocked_rep.status == "blocked"
    assert blocked_fetches == ["https://robotsbloqueado.com.br/robots.txt"]

    # (d) 404 on robots.txt proceeds with all paths allowed
    no_robots_pages = {
        "https://semrobots.com.br/": _mock_resp(
            """<html><body><article class="property-card">
              <h3>Apartamento em Lagoa Nova, Natal - RN</h3>
              <a href="/imovel/apto-10">Ver</a>
              <span>R$ 410.000,00 - 85 m² - 2 quartos - 2 banheiros</span>
            </article></body></html>"""
        ),
    }
    def _no_robots_fetch(url: str) -> tuple[str, MagicMock | None]:
        return ("ok", no_robots_pages[url]) if url in no_robots_pages else ("not_found", None)

    no_robots_rep = probe_agency_domain("semrobots.com.br", fetch_fn=_no_robots_fetch)
    assert no_robots_rep.status == "productive"
    assert no_robots_rep.recommended_urls == ["https://semrobots.com.br/"]


def test_reject_category_index_urls_and_pages() -> None:
    assert (
        is_sale_detail_url(
            "https://www.barettaimoveis.com.br/imovel/venda/casa/mossoro",
            "barettaimoveis.com.br",
        )
        is False
    )
    assert (
        is_sale_detail_url(
            "https://www.barettaimoveis.com.br/imovel/casa-mossoro-CA0750-PEP",
            "barettaimoveis.com.br",
        )
        is True
    )
    baretta = get_site_spec("barettaimoveis.com.br")
    assert baretta is not None
    assert baretta.seed_urls == (
        "https://www.barettaimoveis.com.br/imovel/venda/apartamento/mossoro",
        "https://www.barettaimoveis.com.br/imovel/venda/casa/mossoro",
        "https://www.barettaimoveis.com.br/imovel/venda/terreno/mossoro",
    )

    category_html = """
    <html>
      <head><title>Imóveis Disponíveis, Venda, Casa, Mossoró</title></head>
      <body>
        <h1>Imóveis Disponíveis, Venda, Casa, Mossoró</h1>
        <div>R$ 350.000,00 - 120 m²</div>
      </body>
    </html>
    """
    scraper = AgencyScraper(urls=[])
    assert (
        scraper.parse_detail_page(
            category_html,
            "https://www.barettaimoveis.com.br/imovel/venda/casa/mossoro",
            "barettaimoveis.com.br",
        )
        is None
    )


def test_code_extract_avoids_substring_collisions() -> None:
    code = _extract_external_code(
        "Imóvel reformado e refinado, código interno /imovel/terreno-HB1445"
    )
    assert code == "HB1445"


def test_harvest_domain_sitemap_aborts_immediately_on_blocked() -> None:
    # (a) 403 on sitemap.xml aborts immediately without fetching further sitemaps/details
    fetches_sitemap_blocked: list[str] = []

    def _fetch_sitemap_blocked(url: str) -> tuple[str, MagicMock | None]:
        fetches_sitemap_blocked.append(url)
        if url.endswith("robots.txt"):
            return ("not_found", None)
        if url.endswith("sitemap.xml"):
            return ("blocked", None)
        return ("ok", _mock_resp("<urlset></urlset>"))

    scraper1 = AgencyScraper(urls=[], delay_s=0.0, use_sitemaps=True, max_sitemap_urls=10)
    scraper1._fetch = _fetch_sitemap_blocked  # type: ignore[method-assign]
    res1 = scraper1._harvest_domain_sitemap(
        "https://bloqueada.com.br/", "bloqueada.com.br", set(), set()
    )
    assert res1 == []
    assert fetches_sitemap_blocked == [
        "https://bloqueada.com.br/robots.txt",
        "https://bloqueada.com.br/sitemap.xml",
    ]

    # (b) 403 during detail fetch loop aborts immediately before remaining detail URLs
    sitemap_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://agencia.com.br/imovel/casa-id-1</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-id-2</loc></url>
      <url><loc>https://agencia.com.br/imovel/casa-id-3</loc></url>
    </urlset>"""
    fetches_detail_blocked: list[str] = []

    def _fetch_detail_blocked(url: str) -> tuple[str, MagicMock | None]:
        fetches_detail_blocked.append(url)
        if url.endswith("robots.txt"):
            return ("ok", _mock_resp("User-agent: *\nSitemap: https://agencia.com.br/sitemap.xml\n"))
        if url.endswith("sitemap.xml"):
            return ("ok", _mock_resp(sitemap_xml))
        return ("blocked", None)

    scraper2 = AgencyScraper(urls=[], delay_s=0.0, use_sitemaps=True, max_sitemap_urls=10)
    scraper2._fetch = _fetch_detail_blocked  # type: ignore[method-assign]
    res2 = scraper2._harvest_domain_sitemap(
        "https://agencia.com.br/", "agencia.com.br", set(), set()
    )
    assert res2 == []
    assert fetches_detail_blocked == [
        "https://agencia.com.br/robots.txt",
        "https://agencia.com.br/sitemap.xml",
        "https://agencia.com.br/imovel/casa-id-1",
    ]

