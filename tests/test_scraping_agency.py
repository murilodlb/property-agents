import gzip

from bs4 import BeautifulSoup

from data.scraping.pagination_and_sitemaps import (
    discover_next_page_url,
    fetch_sitemap_listing_urls,
    is_sale_detail_url,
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

