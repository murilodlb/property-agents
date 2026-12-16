#!/usr/bin/env python3
"""Safe probe & discovery CLI for Rio Grande do Norte (RN) real-estate agency websites."""

from __future__ import annotations

import argparse
import logging
import re
import sys
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup, Tag

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from data.scrape_real_properties import (  # noqa: E402
    HEADERS,
    AgencyScraper,
    RawProperty,
    _canonical_url,
    sanitize_items,
)
from data.scraping.pagination_and_sitemaps import (  # noqa: E402
    _parse_robots,
    fetch_sitemap_listing_urls,
)
from data.scraping.registry import get_site_spec, normalize_domain  # noqa: E402

log = logging.getLogger("discover_rn_agencies")

PROBE_PATHS: tuple[str, ...] = ("/", "/imoveis/a-venda", "/comprar", "/imoveis/venda")

SKIP_PORTALS: tuple[str, ...] = (
    "zapimoveis",
    "vivareal",
    "olx",
    "imovelweb",
    "quintoandar",
    "chavesnamao",
    "loft.com.br",
    "wimoveis",
    "123i.com.br",
    "casamineira",
    "properati",
    "trovit",
    "mitula",
    "nuroa",
    "mercadolivre",
    "facebook",
    "instagram",
    "youtube",
    "google",
    "gov.br",
    "wikipedia",
    "duckduckgo",
    "bing",
    "yahoo",
    "twitter",
    "x.com",
    "linkedin",
    "tiktok",
    "pinterest",
    "whatsapp",
    "wa.me",
    "w3.org",
    "schema.org",
)

_DISCOVERY_QUERIES: tuple[str, ...] = (
    "imobiliária Natal RN imóveis à venda",
    "imobiliária Parnamirim RN imóveis à venda",
    "imobiliária Mossoró RN imóveis à venda",
)


@dataclass
class ProbeReport:
    """Result of probing a candidate RN agency domain without bypassing access controls."""

    domain: str
    status: str
    card_count: int = 0
    sitemap_url_count: int = 0
    valid_rn_sample: int = 0
    recommended_urls: list[str] = field(default_factory=list)


def _is_excluded_domain(domain: str) -> bool:
    """Return True for portals, social media, non-agency domains, or registered domains."""
    if not domain or "." not in domain:
        return True
    if get_site_spec(domain) is not None:
        return True
    for portal in SKIP_PORTALS:
        if "." in portal:
            if domain == portal or domain.endswith(f".{portal}"):
                return True
        elif re.search(rf"(?:^|\.){re.escape(portal)}(?:\.|$)", domain):
            return True
    return False


def _unwrap_search_href(href: str) -> str:
    """Extract target URL from search-engine redirect wrappers when present."""
    clean = href.strip()
    if clean.startswith("//"):
        clean = f"https:{clean}"
    parts = urlsplit(clean)
    if parts.query:
        params = parse_qs(parts.query)
        for key in ("uddg", "q", "url"):
            vals = params.get(key)
            if vals and vals[0].startswith(("http://", "https://")):
                return unquote(vals[0])
    return clean


def extract_candidate_domains_from_search_html(html: str) -> list[str]:
    """Extract non-portal, unregistered candidate agency domains from search HTML."""
    soup = BeautifulSoup(html, "html.parser")
    candidates: list[str] = []
    seen: set[str] = set()

    for tag in soup.find_all("a", href=True):
        if not isinstance(tag, Tag):
            continue
        href = tag.get("href")
        if not isinstance(href, str) or not href.strip():
            continue
        target = _unwrap_search_href(href)
        parts = urlsplit(target)
        if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
            continue
        domain = normalize_domain(target)
        if _is_excluded_domain(domain) or domain in seen:
            continue
        seen.add(domain)
        candidates.append(domain)
    return candidates


def _origin_and_domain(domain_or_url: str) -> tuple[str, str]:
    raw = domain_or_url.strip()
    if not raw:
        return "", ""
    if raw.startswith("//"):
        raw = f"https:{raw}"
    if "://" in raw:
        parts = urlsplit(raw)
        netloc = parts.netloc
        scheme = parts.scheme or "https"
        origin = f"{scheme}://{netloc}" if netloc else ""
    else:
        host = raw.split("/")[0]
        origin = f"https://{host}" if host else ""
    return origin, normalize_domain(raw)


def _dedupe_urls(urls: Sequence[str]) -> list[str]:
    deduped: list[str] = []
    seen: set[str] = set()
    for url in urls:
        if url not in seen:
            seen.add(url)
            deduped.append(url)
    return deduped


def _resp_bytes(resp: requests.Response | None) -> bytes | None:
    """Extract raw response bytes from a Response-like object, or None."""
    if resp is None:
        return None
    raw_content = getattr(resp, "content", None)
    if isinstance(raw_content, bytes):
        return raw_content
    raw_text = getattr(resp, "text", None)
    return raw_text.encode("utf-8") if isinstance(raw_text, str) else None


def _is_valid_same_domain_detail_url(
    url: str,
    domain: str,
    probe_url: str,
    rp: RobotFileParser | None,
) -> bool:
    """True when ``url`` is an allowed same-domain HTTP(S) URL distinct from ``probe_url``."""
    if not url:
        return False
    parts = urlsplit(url)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return False
    if normalize_domain(url) != domain:
        return False
    if _canonical_url(url) == _canonical_url(probe_url):
        return False
    return rp is None or rp.can_fetch("*", url)


def probe_agency_domain(
    domain_or_url: str,
    *,
    fetch_fn: Callable[[str], tuple[str, requests.Response | None]] | None = None,
    sample_detail_limit: int = 3,
) -> ProbeReport:
    """Probe standard catalog paths, XML sitemaps, and sample detail pages for RN listings.

    Respects ``robots.txt`` Disallow rules before probing catalog or detail URLs and never
    bypasses HTTP 401/403 blocks: any blocked response terminates probing cleanly and
    returns ``status="blocked"`` when no productive catalog was accessed.
    """
    origin, domain = _origin_and_domain(domain_or_url)
    if not origin or not domain:
        return ProbeReport(domain=domain, status="unreachable")

    scraper = AgencyScraper(
        urls=[],
        delay_s=0.0 if fetch_fn is not None else 1.0,
        max_retries=2,
        strict_rn_domains={domain},
    )
    fetch = fetch_fn if fetch_fn is not None else scraper._fetch_throttled

    robots_url = f"{origin}/robots.txt"
    robots_status, robots_resp = fetch(robots_url)
    if robots_status == "blocked":
        return ProbeReport(domain=domain, status="blocked")
    robots_bytes = _resp_bytes(robots_resp) if robots_status == "ok" else None
    _, rp = _parse_robots(origin, lambda _u: robots_bytes)

    saw_ok = False
    saw_blocked = False
    ok_urls: list[str] = []
    productive_catalog_urls: list[str] = []
    catalog_items: list[RawProperty] = []
    seen_card_sigs: set[tuple[str, float | None]] = set()
    card_detail_to_catalog: dict[str, str] = {}

    for path in PROBE_PATHS:
        probe_url = f"{origin}{path}"
        if rp is not None and not rp.can_fetch("*", probe_url):
            log.debug("Ignorando %s por regra de robots.txt", probe_url)
            continue
        status, resp = fetch(probe_url)
        if status == "blocked":
            saw_blocked = True
            break
        if status != "ok" or resp is None:
            continue

        saw_ok = True
        ok_urls.append(probe_url)
        try:
            soup = BeautifulSoup(resp.text, "html.parser")
            page_items = scraper._extract_json_ld(
                soup, domain, probe_url, strict_rn=True
            ) + scraper._extract_html_cards(soup, domain, probe_url)
        except Exception as exc:
            log.debug("HTML ilegível ao sondar %s (%s: %s)", probe_url, type(exc).__name__, exc)
            continue

        for item in page_items:
            sig = scraper._signature(item)
            if sig not in seen_card_sigs:
                seen_card_sigs.add(sig)
                catalog_items.append(item)
            if _is_valid_same_domain_detail_url(item.url, domain, probe_url, rp):
                card_detail_to_catalog.setdefault(item.url, probe_url)

        if sanitize_items(page_items):
            productive_catalog_urls.append(probe_url)

    if saw_blocked and not saw_ok:
        return ProbeReport(domain=domain, status="blocked")

    def _fetch_bytes(target_url: str) -> bytes | None:
        nonlocal saw_blocked
        if target_url == robots_url:
            return robots_bytes
        if saw_blocked:
            return None
        st, resp = fetch(target_url)
        if st == "blocked":
            saw_blocked = True
            return None
        if st != "ok":
            return None
        return _resp_bytes(resp)

    sitemap_urls = (
        [] if saw_blocked else fetch_sitemap_listing_urls(origin, _fetch_bytes, max_urls=120)
    )

    detail_candidates = list(sitemap_urls)
    seen_detail_canon = {_canonical_url(u) for u in detail_candidates}
    for card_detail_url in card_detail_to_catalog:
        canon = _canonical_url(card_detail_url)
        if canon not in seen_detail_canon:
            seen_detail_canon.add(canon)
            detail_candidates.append(card_detail_url)

    valid_detail_items: list[RawProperty] = []
    valid_from_sitemap = False
    catalog_urls_from_details: list[str] = []

    if not saw_blocked and sample_detail_limit > 0:
        for detail_url in detail_candidates[:sample_detail_limit]:
            if rp is not None and not rp.can_fetch("*", detail_url):
                log.debug("Ignorando detalhe %s por regra de robots.txt", detail_url)
                continue
            st, resp = fetch(detail_url)
            if st == "blocked":
                saw_blocked = True
                break
            if st != "ok" or resp is None:
                continue
            try:
                parsed = scraper.parse_detail_page(resp.text, detail_url, domain, strict_rn=True)
            except Exception as exc:
                log.debug(
                    "Detalhe ilegível ao sondar %s (%s: %s)", detail_url, type(exc).__name__, exc
                )
                continue
            if parsed is not None and sanitize_items([parsed]):
                valid_detail_items.append(parsed)
                if detail_url in card_detail_to_catalog:
                    catalog_urls_from_details.append(card_detail_to_catalog[detail_url])
                else:
                    valid_from_sitemap = True

    valid_cards = sanitize_items(catalog_items)
    valid_unique: list[RawProperty] = []
    valid_sigs: set[tuple[str, float | None]] = set()
    for item in [*valid_cards, *valid_detail_items]:
        sig = scraper._signature(item)
        if sig not in valid_sigs:
            valid_sigs.add(sig)
            valid_unique.append(item)

    recommended: list[str] = []
    if productive_catalog_urls:
        recommended.extend(productive_catalog_urls)
    if catalog_urls_from_details:
        recommended.extend(catalog_urls_from_details)
    if valid_from_sitemap and not recommended:
        root_url = f"{origin}/"
        recommended.append(root_url if root_url in ok_urls or not ok_urls else ok_urls[0])
    recommended = _dedupe_urls(recommended)

    valid_rn_sample = len(valid_unique)
    if saw_blocked and not recommended:
        status = "blocked"
        recommended = []
    elif recommended and valid_rn_sample > 0:
        status = "productive"
    elif saw_ok or sitemap_urls:
        status = "empty"
    else:
        status = "unreachable"

    return ProbeReport(
        domain=domain,
        status=status,
        card_count=len(catalog_items),
        sitemap_url_count=len(sitemap_urls),
        valid_rn_sample=valid_rn_sample,
        recommended_urls=recommended,
    )


def _discover_domains_via_web(delay_s: float = 1.0) -> list[str]:
    """Query public search HTML politely for candidate RN agencies (never bypasses blocks)."""
    discovered: list[str] = []
    seen: set[str] = set()
    session = requests.Session()
    session.headers.update(HEADERS)

    for query in _DISCOVERY_QUERIES:
        try:
            resp = session.get(
                "https://html.duckduckgo.com/html/",
                params={"q": query},
                timeout=20,
            )
        except requests.RequestException as exc:
            log.warning("Falha na busca web para %r: %s", query, exc)
            continue
        if resp.status_code in (401, 403, 429):
            log.warning(
                "Busca web bloqueada/limitada (HTTP %d); encerrando descoberta web sem contorno.",
                resp.status_code,
            )
            break
        if resp.status_code >= 400:
            log.warning("Busca web retornou HTTP %d para %r", resp.status_code, query)
            continue
        for dom in extract_candidate_domains_from_search_html(resp.text):
            if dom not in seen:
                seen.add(dom)
                discovered.append(dom)
        time.sleep(delay_s)

    return discovered


def _read_domains_file(path: str) -> list[str]:
    with open(path, encoding="utf-8") as f:
        return [line.strip() for line in f if line.strip() and not line.lstrip().startswith("#")]


def _format_summary_table(reports: Sequence[ProbeReport]) -> str:
    header = (
        f"{'DOMÍNIO':<34} {'STATUS':<12} {'CARDS':>5} {'SITEMAP':>7} "
        f"{'RN_VÁLIDOS':>10}  URLs RECOMENDADAS"
    )
    sep = "-" * len(header)
    lines = [header, sep]
    for rep in reports:
        urls_str = ", ".join(rep.recommended_urls) if rep.recommended_urls else "-"
        lines.append(
            f"{rep.domain:<34} {rep.status:<12} {rep.card_count:>5} "
            f"{rep.sitemap_url_count:>7} {rep.valid_rn_sample:>10}  {urls_str}"
        )
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Sonda e descoberta segura de sites de imobiliárias no RN",
    )
    parser.add_argument(
        "--domains",
        nargs="*",
        default=[],
        help="Domínios ou URLs de imobiliárias candidatas para sondar",
    )
    parser.add_argument(
        "--domains-file",
        type=str,
        default=None,
        help="Arquivo .txt com um domínio ou URL por linha",
    )
    parser.add_argument(
        "--discover-web",
        action="store_true",
        default=False,
        help="Descobrir domínios candidatos no RN via busca web pública",
    )
    parser.add_argument(
        "--output-urls",
        type=str,
        default=None,
        help="Salvar URLs recomendadas (uma por linha) para scrape_real_properties.py --urls-file",
    )
    parser.add_argument(
        "--sample-detail-limit",
        type=int,
        default=3,
        help="Máximo de páginas de detalhe amostradas por domínio (padrão: 3)",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)

    if args.sample_detail_limit < 0:
        parser.error("--sample-detail-limit deve ser >= 0")

    candidates: list[str] = list(args.domains)
    if args.domains_file:
        domains_path = Path(args.domains_file)
        if not domains_path.is_file():
            parser.error(f"--domains-file não encontrado: {args.domains_file}")
        candidates.extend(_read_domains_file(str(domains_path)))

    if args.discover_web:
        candidates.extend(_discover_domains_via_web())

    unique_candidates: list[str] = []
    seen_domains: set[str] = set()
    for raw in candidates:
        norm = normalize_domain(raw)
        if norm and norm not in seen_domains:
            seen_domains.add(norm)
            unique_candidates.append(raw.strip())

    if not unique_candidates:
        print("Nenhum domínio informado; use --domains, --domains-file ou --discover-web.")
        return 0

    reports = [
        probe_agency_domain(cand, sample_detail_limit=args.sample_detail_limit)
        for cand in unique_candidates
    ]
    print(_format_summary_table(reports))

    if args.output_urls:
        productive_urls = _dedupe_urls(
            [
                url
                for rep in reports
                if rep.status == "productive"
                for url in rep.recommended_urls
            ]
        )
        out_path = Path(args.output_urls)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        payload = "\n".join(productive_urls) + ("\n" if productive_urls else "")
        out_path.write_text(payload, encoding="utf-8")
        print(f"\n[Descoberta] {len(productive_urls)} URL(s) produtiva(s) salva(s) em {out_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
