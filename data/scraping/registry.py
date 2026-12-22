"""Curated Rio Grande do Norte (RN) real-estate agency registry and helpers."""

from __future__ import annotations

from dataclasses import dataclass

from data.scraping.pagination_and_sitemaps import _normalize_host


@dataclass(frozen=True)
class AgencySiteSpec:
    """Declarative scraping configuration for a curated RN real-estate domain."""

    domain: str
    seed_urls: tuple[str, ...]
    default_city: str = "Natal"
    strict_rn: bool = False
    force_sitemap: bool = False
    is_aggregator: bool = False


def _kenlo_paths(
    base_url: str,
    prop_types: tuple[str, ...],
    cities: tuple[str, ...],
) -> tuple[str, ...]:
    if not cities:
        return tuple(f"{base_url}/imoveis/a-venda/{ptype}" for ptype in prop_types)
    return tuple(
        f"{base_url}/imoveis/a-venda/{ptype}/{city}"
        for city in cities
        for ptype in prop_types
    )


RN_AGENCY_REGISTRY: tuple[AgencySiteSpec, ...] = (
    AgencySiteSpec(
        domain="pereseperes.com.br",
        seed_urls=_kenlo_paths(
            "https://www.pereseperes.com.br",
            ("apartamento", "casa", "terreno"),
            ("natal", "parnamirim"),
        ),
    ),
    AgencySiteSpec(
        domain="gilmaramaralimoveis.com.br",
        seed_urls=_kenlo_paths(
            "https://www.gilmaramaralimoveis.com.br",
            ("apartamento", "casa", "terreno"),
            (),
        ),
    ),
    AgencySiteSpec(
        domain="dnnegociosimobiliarios.com.br",
        seed_urls=_kenlo_paths(
            "https://www.dnnegociosimobiliarios.com.br",
            ("apartamento", "casa", "terreno"),
            (),
        ),
    ),
    AgencySiteSpec(
        domain="marizaldaimoveis.com.br",
        seed_urls=(
            *_kenlo_paths(
                "https://www.marizaldaimoveis.com.br",
                ("apartamento", "casa", "terreno"),
                ("parnamirim",),
            ),
            *_kenlo_paths(
                "https://www.marizaldaimoveis.com.br",
                ("apartamento", "casa"),
                ("natal",),
            ),
        ),
    ),
    AgencySiteSpec(
        domain="barettaimoveis.com.br",
        seed_urls=(
            "https://www.barettaimoveis.com.br/imovel/venda/apartamento/mossoro",
            "https://www.barettaimoveis.com.br/imovel/venda/casa/mossoro",
            "https://www.barettaimoveis.com.br/imovel/venda/terreno/mossoro",
        ),
        default_city="Mossoró",
    ),
    AgencySiteSpec(
        domain="paivaefernandes.com.br",
        seed_urls=_kenlo_paths(
            "https://www.paivaefernandes.com.br",
            ("apartamento", "casa", "terreno"),
            (),
        ),
        default_city="Parnamirim",
    ),
    AgencySiteSpec(
        domain="portal.kenlo.com.br",
        seed_urls=(
            *_kenlo_paths(
                "https://portal.kenlo.com.br",
                ("apartamento", "casa", "terreno"),
                ("natal", "parnamirim", "mossoro"),
            ),
            "https://portal.kenlo.com.br/imoveis/a-venda/casa/sao-goncalo-do-amarante",
            "https://portal.kenlo.com.br/imoveis/a-venda/terreno/macaiba",
            "https://portal.kenlo.com.br/imoveis/a-venda/casa/extremoz",
        ),
        strict_rn=True,
        is_aggregator=True,
    ),
    AgencySiteSpec(
        domain="ibeda.com.br",
        seed_urls=(
            "https://ibeda.com.br/imoveis/a-venda/natal-rn",
            "https://ibeda.com.br/imoveis/a-venda/parnamirim-rn",
            "https://ibeda.com.br/terreno-lote-em-condominio/a-venda/natal-rn",
            "https://ibeda.com.br/terreno-lote-em-condominio/a-venda/parnamirim-rn",
        ),
    ),
    AgencySiteSpec(
        domain="suzananeryimoveis.com.br",
        seed_urls=(
            "https://suzananeryimoveis.com.br/comprar/rn/natal/",
            "https://suzananeryimoveis.com.br/comprar/rn/parnamirim/",
            "https://suzananeryimoveis.com.br/comprar/rn/nisia-floresta/centro/terreno/",
            "https://suzananeryimoveis.com.br/comprar/parnamirim/centro/terreno",
        ),
    ),
    AgencySiteSpec(
        domain="imoveispontanegra.com.br",
        seed_urls=("https://www.imoveispontanegra.com.br/",),
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="emobiimobiliaria.com.br",
        seed_urls=("https://emobiimobiliaria.com.br/",),
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="caiofernandes.com.br",
        seed_urls=("https://www.caiofernandes.com.br/",),
        strict_rn=True,
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="aliancaimobiliaria.com.br",
        seed_urls=("https://www.aliancaimobiliaria.com.br/",),
        strict_rn=True,
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="nlimoveis.com.br",
        seed_urls=("https://www.nlimoveis.com.br/",),
        strict_rn=True,
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="habitacionalonline.com.br",
        seed_urls=("https://www.habitacionalonline.com.br/",),
        strict_rn=True,
        force_sitemap=True,
    ),
    AgencySiteSpec(
        domain="portalimobiliaria.net.br",
        seed_urls=("https://www.portalimobiliaria.net.br/",),
        strict_rn=True,
        force_sitemap=True,
    ),
)

_SPEC_BY_DOMAIN: dict[str, AgencySiteSpec] = {spec.domain: spec for spec in RN_AGENCY_REGISTRY}

DOMAIN_CONFIGS: dict[str, dict[str, str]] = {
    spec.domain: {"force_sitemap": "true"}
    for spec in RN_AGENCY_REGISTRY
    if spec.force_sitemap
}

AGGREGATOR_SOURCES: tuple[str, ...] = tuple(
    spec.domain for spec in RN_AGENCY_REGISTRY if spec.is_aggregator
)


def normalize_domain(url_or_domain: str) -> str:
    """Return lowercased domain name without leading ``www.`` from a URL or host string."""
    raw = url_or_domain.strip()
    if raw.startswith("//"):
        raw = f"https:{raw}"
    return _normalize_host(raw)


def get_site_spec(url_or_domain: str) -> AgencySiteSpec | None:
    """Look up the curated ``AgencySiteSpec`` matching ``url_or_domain``, or None."""
    if not url_or_domain or not url_or_domain.strip():
        return None
    return _SPEC_BY_DOMAIN.get(normalize_domain(url_or_domain))


def build_default_agency_urls() -> list[str]:
    """Return the deduplicated list of seed catalog URLs from ``RN_AGENCY_REGISTRY``."""
    urls: list[str] = []
    seen: set[str] = set()
    for spec in RN_AGENCY_REGISTRY:
        for url in spec.seed_urls:
            if url not in seen:
                seen.add(url)
                urls.append(url)
    return urls
