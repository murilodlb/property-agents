"""
Modular Real-Estate Scraper for Natal & Rio Grande do Norte (RN).
Supports:
  --mode caixa      (Caixa Econômica Federal RN official CSV catalog)
  --mode agencies   (Local Natal/RN real estate agencies via URL list)
  --mode combined   (Merges both sources into a single real_properties.csv)

Offline agency merge: pass --agencies-csv path/to/file.csv together with --mode combined
(or --mode agencies) to load the existing non-Caixa rows (source != "caixa") from that CSV
instead of re-scraping the live agency websites.
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import os
import re
import sys
import time
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse, urlsplit

import pandas as pd
import requests
from bs4 import BeautifulSoup, Tag

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from data.scraping.locations import (  # noqa: E402
    _CODE_IN_TEXT_RE as _CODE_IN_TEXT_RE,
)
from data.scraping.locations import (  # noqa: E402
    CAIXA_CITY_MAP as CAIXA_CITY_MAP,
)
from data.scraping.locations import (  # noqa: E402
    KNOWN_NEIGHBORHOODS as KNOWN_NEIGHBORHOODS,
)
from data.scraping.locations import (  # noqa: E402
    KNOWN_RN_CITIES as KNOWN_RN_CITIES,
)
from data.scraping.locations import (  # noqa: E402
    detect_city_and_neighborhood as detect_city_and_neighborhood,
)
from data.scraping.locations import (  # noqa: E402
    detect_foreign_state as detect_foreign_state,
)
from data.scraping.locations import (  # noqa: E402
    normalize_city_name as normalize_city_name,
)
from data.scraping.metrics import (  # noqa: E402
    extract_annotated_card_text as extract_annotated_card_text,
)
from data.scraping.metrics import (  # noqa: E402
    extract_metrics_from_text as extract_metrics_from_text,
)
from data.scraping.metrics import (  # noqa: E402
    extract_room_counts as extract_room_counts,
)
from data.scraping.metrics import (  # noqa: E402
    is_terreno_url as is_terreno_url,
)
from data.scraping.metrics import (  # noqa: E402
    normalize_prop_type as normalize_prop_type,
)
from data.scraping.metrics import (  # noqa: E402
    parse_brl_number as parse_brl_number,
)
from data.scraping.metrics import (  # noqa: E402
    resolve_prop_type as resolve_prop_type,
)
from data.scraping.pagination_and_sitemaps import (  # noqa: E402
    discover_next_page_url,
    fetch_sitemap_listing_urls,
)
from data.scraping.registry import (  # noqa: E402
    AGGREGATOR_SOURCES as AGGREGATOR_SOURCES,
)
from data.scraping.registry import (  # noqa: E402
    DOMAIN_CONFIGS as DOMAIN_CONFIGS,
)
from data.scraping.registry import (  # noqa: E402
    RN_AGENCY_REGISTRY,
    build_default_agency_urls,
    normalize_domain,
)

log = logging.getLogger("scrape_real_properties")


class ScrapeError(Exception):
    """Fatal, user-facing error (bad input file, nothing collected, unwritable output)."""


# ─── DEFAULT LOCAL NATAL / RN AGENCY URLS ───────────────────────────────────
DEFAULT_AGENCY_URLS: list[str] = build_default_agency_urls()

CAIXA_RN_CSV_URL = "https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_RN.csv"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
}


@dataclass
class RawProperty:
    prop_id: str = ""
    source: str = ""
    external_code: str = ""
    title: str = ""
    prop_type: str = ""
    city: str = ""
    neighborhood: str = ""
    price_brl: float | None = None
    appraisal_value_brl: float | None = None
    discount_pct: float | None = None
    area_m2: float | None = None
    bedrooms: int | None = None
    bathrooms: int | None = None
    garage_spots: int | None = None
    sale_modality: str = ""
    accepts_financing: bool | None = None
    url: str = ""


# ─── PARSING HELPERS ────────────────────────────────────────────────────────

_SOLD_RE = re.compile(r"\bvendido\b", flags=re.IGNORECASE)


def _get_row_val(row: pd.Series, col_map: dict[str, str], *key_parts: str) -> str:
    """Safely extracts a string value from a DataFrame row by partial column name."""
    for part in key_parts:
        for k, orig_col in col_map.items():
            if part in k:
                val = row[orig_col]
                if val is not None and not (isinstance(val, float) and pd.isna(val)):
                    s = str(val).strip()
                    if s:
                        return s
    return ""


# ─── PIPELINE 1: CAIXA ECONÔMICA FEDERAL (RN) ───────────────────────────────


class CaixaScraper:
    """Downloads or reads Caixa's Lista_imoveis_RN.csv and parses RN properties."""

    def __init__(self, local_csv_path: str | Path | None = None):
        self.local_csv_path = local_csv_path
        self.row_errors = 0

    def fetch_raw_csv_text(self) -> str:
        """Reads the local Caixa CSV (preferred) or downloads it. Raises OSError on failure."""
        if self.local_csv_path:
            path = Path(self.local_csv_path)
            if path.is_file():
                print(f"[Caixa] Lendo arquivo local: {path}")
                return path.read_bytes().decode("latin-1", errors="replace")
            log.warning("[Caixa] Arquivo local não encontrado (%s); tentando baixar.", path)

        print(f"[Caixa] Baixando catálogo RN: {CAIXA_RN_CSV_URL}")
        resp = requests.get(CAIXA_RN_CSV_URL, headers=HEADERS, timeout=45)
        resp.raise_for_status()
        return resp.content.decode("latin-1", errors="replace")

    @staticmethod
    def _find_header_index(lines: list[str]) -> int | None:
        for idx, line in enumerate(lines):
            has_header_marker = (
                "N° do imóvel" in line
                or "Nº do imóvel" in line
                or "UF;Cidade;Bairro" in line
                or ("Cidade" in line and "Bairro" in line)
            )
            if has_header_marker and ";" in line:
                return idx
        return None

    def _parse_row(self, row: pd.Series, col_map: dict[str, str]) -> RawProperty | None:
        """Converts one Caixa CSV row into a RawProperty (None when it should be skipped)."""
        ext_code = _get_row_val(row, col_map, "imóvel", "imovel")
        city = normalize_city_name(_get_row_val(row, col_map, "cidade"))
        neighborhood = _get_row_val(row, col_map, "bairro").title()
        address = _get_row_val(row, col_map, "endereço", "endereco")
        price = parse_brl_number(_get_row_val(row, col_map, "preço", "preco"))
        appraisal = parse_brl_number(_get_row_val(row, col_map, "avaliação", "avaliacao"))
        discount = parse_brl_number(_get_row_val(row, col_map, "desconto"))
        desc = _get_row_val(row, col_map, "descrição", "descricao")
        modality = _get_row_val(row, col_map, "modalidade")
        link = _get_row_val(row, col_map, "link")
        financing_raw = _get_row_val(row, col_map, "financiamento").lower()
        accepts_financing: bool | None = None
        if financing_raw == "sim":
            accepts_financing = True
        elif financing_raw in ("não", "nao"):
            accepts_financing = False

        if not price or price < 15000:
            return None

        ptype = normalize_prop_type(desc) or normalize_prop_type(address) or "casa"
        if ptype == "comercial":
            return None

        metrics = extract_metrics_from_text(desc, prop_type=ptype)
        title = (
            address.split(",")[0].strip().title() if address else f"Imóvel Caixa {neighborhood}"
        )
        return RawProperty(
            source="caixa",
            external_code=ext_code,
            title=title[:90],
            prop_type=ptype,
            city=city,
            neighborhood=neighborhood,
            price_brl=price,
            appraisal_value_brl=appraisal,
            discount_pct=discount,
            area_m2=metrics["area_m2"],
            bedrooms=metrics["bedrooms"],
            bathrooms=metrics["bathrooms"],
            garage_spots=metrics["garage_spots"],
            sale_modality=modality or "Venda Caixa",
            accepts_financing=accepts_financing,
            url=link,
        )

    def run(self) -> list[RawProperty]:
        try:
            raw_text = self.fetch_raw_csv_text()
        except (OSError, requests.RequestException) as e:
            log.error(
                "[Caixa] Falha ao obter o CSV da Caixa (%s: %s). "
                "Dica: baixe pelo navegador e passe --caixa-file Lista_imoveis_RN.csv",
                type(e).__name__,
                e,
            )
            return []

        lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
        header_idx = self._find_header_index(lines)
        if header_idx is None:
            log.error("[Caixa] Cabeçalho CSV não encontrado; o arquivo não parece ser da Caixa.")
            return []

        csv_body = "\n".join(lines[header_idx:])
        try:
            df = pd.read_csv(io.StringIO(csv_body), sep=";", on_bad_lines="skip")
        except (pd.errors.ParserError, pd.errors.EmptyDataError, ValueError) as e:
            log.error("[Caixa] CSV ilegível (%s: %s).", type(e).__name__, e)
            return []
        df.columns = [c.strip() for c in df.columns]
        col_map = {c.lower(): c for c in df.columns}

        missing = [k for k in ("cidade", "descri") if not any(k in c for c in col_map)]
        if not any(k in c for c in col_map for k in ("preço", "preco")):
            missing.append("preço")
        if missing:
            log.error(
                "[Caixa] Colunas obrigatórias ausentes: %s (colunas: %s)",
                missing,
                list(df.columns),
            )
            return []

        results: list[RawProperty] = []
        for idx, (_, row) in enumerate(df.iterrows()):
            try:
                item = self._parse_row(row, col_map)
            except Exception as e:  # one malformed row must not abort the whole catalog
                self.row_errors += 1
                log.warning("[Caixa] Linha %d ignorada (%s: %s).", idx, type(e).__name__, e)
                continue
            if item is not None:
                results.append(item)

        print(f"[Caixa] {len(results)} imóveis residenciais/terrenos extraídos no RN.")
        if self.row_errors:
            log.warning("[Caixa] %d linha(s) ignorada(s) por erro de parsing.", self.row_errors)
        return results


# ─── PIPELINE 2: LOCAL NATAL / RN REAL ESTATE AGENCIES ──────────────────────

RETRYABLE_STATUS = {429, 500, 502, 503, 504}
_DETAIL_HREF_RE = re.compile(r"/imovel|/\d{4,}|-id-\d+", flags=re.IGNORECASE)
_JUNK_RE = re.compile(
    r"\b\d+\s+(?:[\wÀ-ÿ]+\s+){0,3}(?:encontrad[oa]s?|resultados?)\b",
    flags=re.IGNORECASE,
)
_GENERIC_TITLES = {"terreno", "casa", "apartamento", "lote", "imóvel", "imovel", "venda"}
_MONTHLY_RENT_RE = re.compile(
    r"R\$\s*[\d\.,]+\s*(?:/\s*m[êe]s|por\s*m[êe]s|\s+ao\s+m[êe]s)",
    flags=re.IGNORECASE,
)
_RENT_KEYWORD_RE = re.compile(
    r"\b(?:aluguel|loca[çc][ãa]o|para\s+alugar|aluga-se)\b",
    flags=re.IGNORECASE,
)
_SALE_KEYWORD_RE = re.compile(
    r"\b(?:venda|à\s+venda|comprar)\b",
    flags=re.IGNORECASE,
)
_RELATED_CONTAINER_RE = re.compile(
    r"relacionad|semelhant|outros[-_ ]?imoveis|recomendad",
    flags=re.IGNORECASE,
)
_SPEC_CONTAINER_RE = re.compile(
    r"spec|ficha|detalhe|detail|caracteristic|atribut|feature"
    r"|imovel[-_ ]?(?:info|dados|desc)|property[-_ ]?(?:info|meta|features|desc)"
    r"|descricao|description|resumo|overview",
    flags=re.IGNORECASE,
)
_PRICE_CONTAINER_RE = re.compile(r"price|pre[çc]o|valor", flags=re.IGNORECASE)
_NON_SALE_PRICE_CONTAINER_RE = re.compile(
    r"condom[íi]n|iptu|parcela|entrada|alug|loca[çc]",
    flags=re.IGNORECASE,
)
_CODE_EXTRACT_RE = re.compile(
    r"(?:\b(?:c[óo]d(?:igo)?\.?|ref\.?)|#)\s*[:.]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{2,14})\b"
    r"|\b([A-Z]{2}\d{3,5}(?:-[A-Z0-9]{2,6})?)\b"
    r"|-id-(\d+)\b"
    r"|/imovel/(\d+)(?:/|$)",
    flags=re.IGNORECASE,
)


def _canonical_url(url: str) -> str:
    """Normalize HTTP(S) URL for comparison (ignore www., trailing slash, and fragment)."""
    parts = urlsplit(url.strip())
    host = (parts.hostname or parts.netloc).lower().removeprefix("www.")
    port = f":{parts.port}" if parts.port else ""
    path = parts.path.rstrip("/") or "/"
    query = f"?{parts.query}" if parts.query else ""
    return f"{parts.scheme.lower()}://{host}{port}{path}{query}"


def _urls_match(a: str, b: str) -> bool:
    """Return True when two URLs refer to the same host (ignoring www.), path, and query."""
    pa, pb = urlsplit(a.strip()), urlsplit(b.strip())
    ha = (pa.hostname or pa.netloc).lower().removeprefix("www.")
    hb = (pb.hostname or pb.netloc).lower().removeprefix("www.")
    return (
        ha == hb
        and (pa.path.rstrip("/") or "/") == (pb.path.rstrip("/") or "/")
        and pa.query == pb.query
    )


def _extract_sale_price(text: str) -> float | None:
    """Extract the highest non-monthly BRL sale price in [25_000, 15_000_000]."""
    text_no_rent = _MONTHLY_RENT_RE.sub("", text)
    if "R$" not in text_no_rent:
        return None
    prices = [
        parse_brl_number(m.group(1)) for m in re.finditer(r"R\$\s*([\d\.,]+)", text_no_rent)
    ]
    valid_sale_prices = [p for p in prices if p and 25000 <= p <= 15000000]
    return max(valid_sale_prices) if valid_sale_prices else None


def _extract_external_code(text: str) -> str:
    """Extract agency listing code from text or URL path."""
    m_code = _CODE_EXTRACT_RE.search(text)
    if not m_code:
        return ""
    return (m_code.group(1) or m_code.group(2) or m_code.group(3) or m_code.group(4) or "").strip()


def _format_listing_title(raw_title: str, ptype: str, city: str, nb: str) -> str:
    """Build a clean, bounded listing title with fallback when raw title is missing or generic."""
    title = " ".join(raw_title.split()).strip()
    if not title or len(title) < 5 or "R$" in title:
        loc = nb or city
        return (f"{ptype.title()} em {loc}" if loc else ptype.title())[:90]
    if title.lower() in _GENERIC_TITLES:
        loc = f"{nb}, {city}" if nb and city else (nb or city)
        return (f"{ptype.title()} em {loc}" if loc else ptype.title())[:90]
    return title[:90]


def _resolve_detail_prop_type(primary_text: str, full_context: str, url: str) -> str:
    """Resolve property type prioritizing title/heading/URL over full prose description."""
    if is_terreno_url(url):
        return resolve_prop_type(primary_text or full_context, full_context, url)
    url_path = urlparse(url).path
    return (
        normalize_prop_type(f"{primary_text} {url_path}")
        or normalize_prop_type(full_context)
        or "apartamento"
    )


def _tag_attr_blob(tag: Tag) -> str:
    """Return space-joined ``id`` and ``class`` attribute values of a BeautifulSoup Tag."""
    if tag.attrs is None:
        return ""
    parts: list[str] = []
    for attr in ("id", "class"):
        val = tag.get(attr)
        if isinstance(val, (list, tuple)):
            parts.extend(str(v) for v in val if v)
        elif isinstance(val, str) and val:
            parts.append(val)
    return " ".join(parts)


def _clean_detail_soup(html: str) -> BeautifulSoup:
    """Parse HTML and strip scripts, nav/footer, and related-listing carousels."""
    soup = BeautifulSoup(html, "html.parser")
    to_remove: list[Tag] = []
    for tag in soup.find_all(True):
        if not isinstance(tag, Tag) or tag.attrs is None:
            continue
        if tag.name in ("script", "style", "noscript", "nav", "footer"):
            to_remove.append(tag)
        elif tag.name not in ("html", "body") and _RELATED_CONTAINER_RE.search(
            _tag_attr_blob(tag)
        ):
            to_remove.append(tag)
    for tag in to_remove:
        if tag.parent is not None:
            tag.decompose()
    return soup


class AgencyScraper:
    """Scrapes local Natal/RN real estate agencies via JSON-LD, HTML cards, and sitemaps.

    Network errors are isolated per URL: transient failures (timeouts, connection errors,
    HTTP 429/5xx) are retried with exponential backoff; HTTP 401/403 is recorded as a block
    and is never worked around; 404/410 simply end pagination. Every failure is collected in
    ``failed_urls`` so the caller can report it. A malformed card never aborts a page.
    """

    def __init__(
        self,
        urls: Iterable[str],
        max_pages: int = 8,
        delay_s: float = 1.0,
        timeout_s: float = 25.0,
        max_retries: int = 3,
        backoff_s: float = 2.0,
        max_detail_fetches: int = 250,
        use_sitemaps: bool = True,
        max_sitemap_urls: int = 120,
        sitemap_fallback_threshold: int = 5,
        strict_rn_domains: set[str] | None = None,
        default_city_by_domain: dict[str, str] | None = None,
        force_sitemap_domains: set[str] | None = None,
    ):
        self.urls = [u.strip() for u in urls if u.strip()]
        self.max_pages = max_pages
        self.delay_s = delay_s
        self.timeout_s = timeout_s
        self.max_retries = max(1, max_retries)
        self.backoff_s = backoff_s
        self.max_detail_fetches = max_detail_fetches
        self.use_sitemaps = use_sitemaps
        self.max_sitemap_urls = max_sitemap_urls
        self.sitemap_fallback_threshold = sitemap_fallback_threshold
        self.strict_rn_domains: set[str] = (
            {
                spec.domain
                for spec in RN_AGENCY_REGISTRY
                if spec.strict_rn or spec.is_aggregator
            }
            if strict_rn_domains is None
            else {normalize_domain(d) for d in strict_rn_domains}
        )
        self.default_city_by_domain: dict[str, str] = (
            {spec.domain: spec.default_city for spec in RN_AGENCY_REGISTRY}
            if default_city_by_domain is None
            else {normalize_domain(k): v for k, v in default_city_by_domain.items()}
        )
        self.force_sitemap_domains: set[str] = (
            {spec.domain for spec in RN_AGENCY_REGISTRY if spec.force_sitemap}
            | {
                normalize_domain(d)
                for d, cfg in DOMAIN_CONFIGS.items()
                if str(cfg.get("force_sitemap", "")).lower() in ("1", "true", "yes")
            }
            if force_sitemap_domains is None
            else {normalize_domain(d) for d in force_sitemap_domains}
        )
        self.session = requests.Session()
        self.session.headers.update(HEADERS)
        self.failed_urls: list[tuple[str, str]] = []
        self.card_errors = 0
        self._catalog_urls: set[str] = set()
        self._fetched_detail_urls: set[str] = set()

    def _default_city_for(self, domain: str) -> str:
        return self.default_city_by_domain.get(normalize_domain(domain), "Natal")

    def _is_strict_rn_domain(self, domain: str) -> bool:
        return normalize_domain(domain) in self.strict_rn_domains

    # ── networking ──────────────────────────────────────────────────────────

    def _record_failure(self, url: str, reason: str) -> None:
        self.failed_urls.append((url, reason))
        log.warning("Falha em %s: %s", url, reason)

    def _fetch(self, url: str) -> tuple[str, requests.Response | None]:
        """GET with retries. Returns (status, response); status is ok/not_found/blocked/failed."""
        reason = "erro desconhecido"
        for attempt in range(1, self.max_retries + 1):
            wait = self.backoff_s * 2 ** (attempt - 1)
            try:
                resp = self.session.get(url, timeout=self.timeout_s)
            except (requests.Timeout, requests.ConnectionError) as exc:
                reason = type(exc).__name__
            except requests.RequestException as exc:
                self._record_failure(url, f"{type(exc).__name__}: {exc}")
                return "failed", None
            else:
                code = resp.status_code
                if code < 400:
                    return "ok", resp
                if code in (404, 410):
                    return "not_found", None
                if code in (401, 403):
                    self._record_failure(
                        url, f"acesso negado (HTTP {code}); possível bloqueio, não será contornado"
                    )
                    return "blocked", None
                reason = f"HTTP {code}"
                if code not in RETRYABLE_STATUS:
                    self._record_failure(url, reason)
                    return "failed", None
                retry_after = resp.headers.get("Retry-After", "") if resp.headers else ""
                if str(retry_after).isdigit():
                    wait = max(wait, float(retry_after))
            if attempt < self.max_retries:
                wait = min(wait, 60.0)
                log.warning("%s em %s; nova tentativa %d/%d em %.0fs", reason, url, attempt + 1,
                            self.max_retries, wait)
                time.sleep(wait)
        self._record_failure(url, f"{reason} após {self.max_retries} tentativas")
        return "failed", None

    def _fetch_throttled(self, url: str) -> tuple[str, requests.Response | None]:
        """Call ``self._fetch`` and always enforce ``self.delay_s`` afterwards."""
        try:
            return self._fetch(url)
        finally:
            time.sleep(self.delay_s)

    @staticmethod
    def _signature(item: RawProperty) -> tuple[str, float | None]:
        """Identity used to detect pages that repeat already-seen listings."""
        return (item.external_code or item.url or item.title[:40], item.price_brl)

    # ── parsing ─────────────────────────────────────────────────────────────

    def _extract_json_ld(
        self,
        soup: BeautifulSoup,
        domain: str,
        page_url: str,
        *,
        strict_rn: bool = False,
    ) -> list[RawProperty]:
        items: list[RawProperty] = []
        for script in soup.find_all("script", type="application/ld+json"):
            try:
                data = json.loads(script.string or "")
            except (ValueError, TypeError):
                continue
            nodes = data if isinstance(data, list) else [data]
            for node in nodes:
                if not isinstance(node, dict):
                    continue
                if "@graph" in node and isinstance(node["@graph"], list):
                    nodes.extend(node["@graph"])
                    continue
                try:
                    item = self._parse_json_ld_node(node, domain, page_url, strict_rn=strict_rn)
                except Exception as exc:  # malformed node: skip it, keep the page
                    self.card_errors += 1
                    log.debug(
                        "Nó JSON-LD ignorado em %s (%s: %s)", page_url, type(exc).__name__, exc
                    )
                    continue
                if item is not None:
                    items.append(item)
        return items

    def _parse_json_ld_node(
        self,
        node: dict[str, Any],
        domain: str,
        page_url: str,
        *,
        strict_rn: bool = False,
    ) -> RawProperty | None:
        ntype = str(node.get("@type", "")).lower()
        valid_types = ("product", "residence", "apartment", "house", "listing", "offer")
        if not any(k in ntype for k in valid_types):
            return None
        name = str(node.get("name") or node.get("headline") or "").strip()
        desc = str(node.get("description") or "").strip()
        full_text = f"{name} {desc}"
        if re.search(r"/\s*m[êe]s\b", full_text, flags=re.IGNORECASE):
            return None
        if _RENT_KEYWORD_RE.search(full_text) and not _SALE_KEYWORD_RE.search(full_text):
            return None
        node_url = urljoin(page_url, str(node.get("url") or page_url))
        if (
            _SOLD_RE.search(full_text)
            or detect_foreign_state(full_text)
            or detect_foreign_state(node_url)
        ):
            return None
        offers = node.get("offers") or {}
        if isinstance(offers, list) and offers:
            offers = offers[0]
        raw_price = offers.get("price") if isinstance(offers, dict) else node.get("price")
        price = parse_brl_number(raw_price)
        if not price or price < 25000:
            return None
        ptype = _resolve_detail_prop_type(name, full_text, node_url)
        if ptype == "comercial":
            return None
        city, nb = detect_city_and_neighborhood(
            full_text,
            default_city=self._default_city_for(domain),
            fallbacks=[urlparse(node_url).path, page_url],
            strict_rn=strict_rn or self._is_strict_rn_domain(domain),
        )
        metrics = extract_metrics_from_text(full_text, prop_type=ptype)
        return RawProperty(
            source=domain,
            external_code=str(node.get("sku") or node.get("identifier") or ""),
            title=_format_listing_title(name, ptype, city, nb),
            prop_type=ptype,
            city=city,
            neighborhood=nb,
            price_brl=price,
            area_m2=metrics["area_m2"],
            bedrooms=metrics["bedrooms"],
            bathrooms=metrics["bathrooms"],
            garage_spots=metrics["garage_spots"],
            sale_modality="Venda Padrão",
            url=node_url,
        )

    @staticmethod
    def _looks_like_container(card: Tag, text: str) -> bool:
        """True for wrapper elements that hold several listing cards.

        Such wrappers carry the prices of every nested card; parsing them as one listing
        yields the highest price in the group paired with the first listing's code.
        """
        codes = {m.split("-")[0] for m in _CODE_IN_TEXT_RE.findall(text)}
        if len(codes) >= 2:
            return True
        ignored_hosts = ("wa.me", "whatsapp.com", "facebook.com", "instagram.com", "youtube.com")
        hrefs: set[str] = set()
        for a in card.find_all("a", href=True):
            href = str(a["href"]).split("#")[0].strip()
            low = href.lower()
            if low.startswith(("tel:", "mailto:", "javascript:")):
                continue
            if any(h in low for h in ignored_hosts):
                continue
            if _DETAIL_HREF_RE.search(href):
                hrefs.add(href)
        return len(hrefs) >= 2

    def _parse_card(self, card: Tag, domain: str, page_url: str) -> RawProperty | None:
        text = " ".join(card.get_text(" ", strip=True).split())
        # Filter out whole-page wrappers or tiny badges
        if len(text) < 35 or len(text) > 1400 or "R$" not in text:
            return None
        # Sold listings, "N imóveis encontrados" headers and multi-card wrappers
        if _SOLD_RE.search(text) or _JUNK_RE.search(text) or self._looks_like_container(card, text):
            return None
        # Listings located outside RN (e.g. "Zona Rural - Bananeiras - PB")
        if detect_foreign_state(text):
            return None

        price = _extract_sale_price(text)
        if price is None:
            return None

        # Link
        a_tag = card if card.name == "a" else card.find("a", href=True)
        href = a_tag.get("href") if isinstance(a_tag, Tag) else None
        link = urljoin(page_url, href) if isinstance(href, str) and href else page_url

        # Skip filter/search widget links (e.g., "?vma=200000" / "Pesquisa por Valor")
        if "vma=" in link or "pesquisa por valor" in text.lower():
            return None

        link_path = urlparse(link).path
        if detect_foreign_state(link_path):
            return None

        annotated = extract_annotated_card_text(card)
        combined_context = f"{text} {link_path}"

        ptype = resolve_prop_type(text, combined_context, page_url)
        if ptype == "comercial":
            return None

        # Card text is the most reliable location signal, then the listing link, then the
        # catalog URL (a Parnamirim search page can contain Nísia Floresta listings).
        city, nb = detect_city_and_neighborhood(
            text,
            default_city=self._default_city_for(domain),
            fallbacks=[link_path, page_url],
            strict_rn=self._is_strict_rn_domain(domain),
        )
        metrics = extract_metrics_from_text(f"{annotated} {link_path}", prop_type=ptype)
        ext_code = _extract_external_code(combined_context)

        heading = card.find(["h1", "h2", "h3", "h4", "strong"])
        raw_title = heading.get_text(" ", strip=True) if isinstance(heading, Tag) else ""
        title = _format_listing_title(raw_title, ptype, city, nb)

        return RawProperty(
            source=domain,
            external_code=ext_code,
            title=title,
            prop_type=ptype,
            city=city,
            neighborhood=nb,
            price_brl=price,
            area_m2=metrics["area_m2"],
            bedrooms=metrics["bedrooms"],
            bathrooms=metrics["bathrooms"],
            garage_spots=metrics["garage_spots"],
            sale_modality="Venda Padrão",
            url=link,
        )

    def _extract_html_cards(
        self,
        soup: BeautifulSoup,
        domain: str,
        page_url: str,
    ) -> list[RawProperty]:
        items: list[RawProperty] = []
        seen_signatures: set[tuple[str, float | None]] = set()

        # Check custom domain selector first, else fallback to common card containers
        cfg = DOMAIN_CONFIGS.get(domain) or DOMAIN_CONFIGS.get(normalize_domain(domain), {})
        if "card" in cfg:
            candidates = soup.select(cfg["card"])
        else:
            candidates = soup.find_all(
                ["article", "div", "li", "a"],
                class_=re.compile(
                    r"(imovel|imóvel|property|card|listing|item|box-imovel|resultado)",
                    re.IGNORECASE,
                ),
            )
            # Fallback: any container holding an "R$" price with bounded text length
            if not candidates:
                candidates = [
                    tag for tag in soup.find_all(["article", "div", "li"]) if "R$" in tag.get_text()
                ]

        for card in candidates:
            if not isinstance(card, Tag):
                continue
            try:
                item = self._parse_card(card, domain, page_url)
            except Exception as exc:  # one malformed card must not abort the page
                self.card_errors += 1
                log.debug("Card ignorado em %s (%s: %s)", page_url, type(exc).__name__, exc)
                continue
            if item is None:
                continue
            sig = self._signature(item)
            if sig in seen_signatures:
                continue
            seen_signatures.add(sig)
            items.append(item)
        return items

    # ── detail-page parsing & enrichment ────────────────────────────────────

    @staticmethod
    def _detail_text_from_soup(soup: BeautifulSoup) -> str:
        """Extract metadata, headings, and icon-annotated spec containers from cleaned soup."""
        parts: list[str] = []
        if soup.title and soup.title.string:
            parts.append(soup.title.string)
        for attrs in (
            {"name": "description"},
            {"property": "og:title"},
            {"property": "og:description"},
        ):
            tag = soup.find("meta", attrs=attrs)
            if isinstance(tag, Tag) and tag.get("content"):
                parts.append(str(tag["content"]))
        parts.extend(h.get_text(" ", strip=True) for h in soup.find_all("h1"))

        spec_containers: list[Tag] = []
        for tag in soup.find_all(["div", "section", "ul", "dl", "table", "article", "p"]):
            if not isinstance(tag, Tag) or tag.attrs is None:
                continue
            if _SPEC_CONTAINER_RE.search(_tag_attr_blob(tag)):
                if not any(parent in spec_containers for parent in tag.parents):
                    spec_containers.append(tag)
        for container in spec_containers:
            annotated = extract_annotated_card_text(container)
            if annotated:
                parts.append(annotated)

        main_root = soup.find("main") or soup.find(attrs={"role": "main"}) or soup.body or soup
        if isinstance(main_root, Tag) and not any(
            main_root is c or main_root in c.descendants for c in spec_containers
        ):
            annotated_main = extract_annotated_card_text(main_root)
            if annotated_main:
                parts.append(annotated_main)
        return " ".join(parts)

    @staticmethod
    def _detail_text(html: str) -> str:
        """Title/description/heading/spec text of a listing page (excludes related carousels)."""
        return AgencyScraper._detail_text_from_soup(_clean_detail_soup(html))

    @staticmethod
    def _extract_detail_sale_price(cleaned_soup: BeautifulSoup, detail_text: str) -> float | None:
        """Extract a sale price in [25_000, 15_000_000] from detail text and price elements."""
        price_texts: list[str] = []
        for meta_attrs in ({"property": "product:price:amount"}, {"itemprop": "price"}):
            m_tag = cleaned_soup.find("meta", attrs=meta_attrs)
            if isinstance(m_tag, Tag) and m_tag.get("content"):
                price_texts.append(str(m_tag["content"]))
        for tag in cleaned_soup.find_all(True):
            if not isinstance(tag, Tag) or tag.attrs is None or tag.name in ("html", "body"):
                continue
            blob = _tag_attr_blob(tag)
            if _PRICE_CONTAINER_RE.search(blob) and not _NON_SALE_PRICE_CONTAINER_RE.search(blob):
                txt = " ".join(tag.get_text(" ", strip=True).split())
                if txt and len(txt) <= 120:
                    price_texts.append(txt)

        price = _extract_sale_price(f"{detail_text} {' '.join(price_texts)}")
        if price is not None:
            return price

        raw_candidates: list[float] = []
        for pt in price_texts:
            cleaned_pt = _MONTHLY_RENT_RE.sub("", pt)
            if _RENT_KEYWORD_RE.search(cleaned_pt):
                continue
            val = parse_brl_number(cleaned_pt)
            if val is not None and 25000 <= val <= 15000000:
                raw_candidates.append(val)
        return max(raw_candidates) if raw_candidates else None

    @staticmethod
    def _enrich_json_ld_item(
        item: RawProperty,
        detail_text: str,
        url_path: str,
        *,
        strict_rn: bool,
        default_city: str = "Natal",
    ) -> RawProperty:
        """Fill missing metrics, location, or external_code on a JSON-LD detail item."""
        combined = f"{detail_text} {url_path}"
        metrics = extract_metrics_from_text(combined, prop_type=item.prop_type)
        if item.area_m2 is None and metrics["area_m2"] is not None:
            item.area_m2 = metrics["area_m2"]
        if item.prop_type != "terreno":
            for attr in ("bedrooms", "bathrooms", "garage_spots"):
                if getattr(item, attr) is None and metrics[attr] is not None:
                    setattr(item, attr, metrics[attr])
        if not item.city or not item.neighborhood:
            det_city, det_nb = detect_city_and_neighborhood(
                detail_text,
                default_city=default_city,
                fallbacks=[url_path],
                strict_rn=strict_rn,
            )
            if not item.city and det_city:
                item.city = det_city
            if not item.neighborhood and det_nb:
                item.neighborhood = det_nb
        if not item.external_code:
            item.external_code = _extract_external_code(combined)
        return item

    def parse_detail_page(
        self,
        html: str,
        url: str,
        domain: str,
        *,
        strict_rn: bool = False,
    ) -> RawProperty | None:
        """Parse a full property detail page via JSON-LD fast path or HTML fallback."""
        effective_strict = strict_rn or self._is_strict_rn_domain(domain)
        default_city = self._default_city_for(domain)
        soup_raw = BeautifulSoup(html, "html.parser")
        cleaned_soup = _clean_detail_soup(html)
        detail_text = self._detail_text_from_soup(cleaned_soup)
        url_path = urlparse(url).path

        for item in self._extract_json_ld(soup_raw, domain, url, strict_rn=effective_strict):
            if _urls_match(item.url, url):
                return self._enrich_json_ld_item(
                    item,
                    detail_text,
                    url_path,
                    strict_rn=effective_strict,
                    default_city=default_city,
                )

        title_tag_text = (
            cleaned_soup.title.string.strip()
            if cleaned_soup.title and cleaned_soup.title.string
            else ""
        )
        h1_text = " ".join(h.get_text(" ", strip=True) for h in cleaned_soup.find_all("h1"))
        og_title_tag = cleaned_soup.find("meta", attrs={"property": "og:title"})
        og_title = (
            str(og_title_tag["content"]).strip()
            if isinstance(og_title_tag, Tag) and og_title_tag.get("content")
            else ""
        )
        title_context = " ".join(p for p in (title_tag_text, og_title, h1_text, url_path) if p)

        if (
            _JUNK_RE.search(title_context)
            or re.search(r"\bim[óo]veis\s+dispon[íi]veis\b", title_context, re.IGNORECASE)
            or len(self._extract_html_cards(cleaned_soup, domain, url)) >= 2
        ):
            return None
        if _SOLD_RE.search(detail_text):
            return None
        if detect_foreign_state(detail_text) or detect_foreign_state(url):
            return None
        if _RENT_KEYWORD_RE.search(title_context) and not _SALE_KEYWORD_RE.search(title_context):
            return None
        if _RENT_KEYWORD_RE.search(detail_text) and not _SALE_KEYWORD_RE.search(detail_text):
            return None

        price = self._extract_detail_sale_price(cleaned_soup, detail_text)
        if price is None:
            return None

        combined_context = f"{detail_text} {url_path}"
        ptype = _resolve_detail_prop_type(title_context, combined_context, url)
        if ptype == "comercial":
            return None

        city, nb = detect_city_and_neighborhood(
            detail_text,
            default_city=default_city,
            fallbacks=[url_path],
            strict_rn=effective_strict,
        )
        metrics = extract_metrics_from_text(combined_context, prop_type=ptype)
        ext_code = _extract_external_code(combined_context)
        title = _format_listing_title(h1_text or title_tag_text or og_title, ptype, city, nb)

        return RawProperty(
            source=domain,
            external_code=ext_code,
            title=title,
            prop_type=ptype,
            city=city,
            neighborhood=nb,
            price_brl=price,
            area_m2=metrics["area_m2"],
            bedrooms=metrics["bedrooms"],
            bathrooms=metrics["bathrooms"],
            garage_spots=metrics["garage_spots"],
            sale_modality="Venda Padrão",
            url=url,
        )

    def enrich_missing_metrics(self, items: list[RawProperty]) -> int:
        """Fills missing area/bathrooms from detail pages, prioritizing missing area first.

        Some catalogs (e.g. Suzanery) show only price and code on list cards, while others
        omit bathrooms on cards. Rows pointing at catalog pages or already-fetched detail
        pages are skipped. Failures never raise.
        """
        if self.max_detail_fetches <= 0:
            return 0
        targets = [
            it
            for it in items
            if it.url
            and _canonical_url(it.url) not in self._catalog_urls
            and _canonical_url(it.url) not in self._fetched_detail_urls
            and (
                it.area_m2 is None
                or (it.prop_type in ("casa", "apartamento") and it.bathrooms is None)
            )
        ]
        if not targets:
            return 0
        prioritized = sorted(targets, key=lambda it: 0 if it.area_m2 is None else 1)
        unique_urls: list[str] = []
        seen_urls: set[str] = set()
        for it in prioritized:
            canon = _canonical_url(it.url)
            if canon not in seen_urls:
                seen_urls.add(canon)
                unique_urls.append(it.url)
                if len(unique_urls) >= self.max_detail_fetches:
                    break

        print(f"[Detalhes] Buscando métricas em {len(unique_urls)} páginas de anúncio ...")
        metrics_by_url: dict[str, dict[str, Any]] = {}
        for url in unique_urls:
            canon = _canonical_url(url)
            self._fetched_detail_urls.add(canon)
            _, resp = self._fetch_throttled(url)
            if resp is None:
                continue
            try:
                detail_txt = self._detail_text(resp.text)
                metrics_by_url[canon] = extract_metrics_from_text(
                    f"{detail_txt} {urlparse(url).path}"
                )
            except Exception as exc:
                log.warning("Detalhe ilegível em %s (%s: %s)", url, type(exc).__name__, exc)
                continue

        filled = 0
        baths_filled = 0
        for it in targets:
            metrics = metrics_by_url.get(_canonical_url(it.url))
            if not metrics:
                continue
            if it.area_m2 is None and metrics["area_m2"] is not None:
                it.area_m2 = metrics["area_m2"]
                filled += 1
            if it.prop_type != "terreno":
                for attr in ("bedrooms", "bathrooms", "garage_spots"):
                    if getattr(it, attr) is None and metrics[attr] is not None:
                        setattr(it, attr, metrics[attr])
                        if attr == "bathrooms":
                            baths_filled += 1
        print(
            f"[Detalhes] Área preenchida em {filled}/{len(targets)} "
            f"e banheiros em {baths_filled} anúncios."
        )
        return filled

    # ── orchestration ───────────────────────────────────────────────────────

    def _scrape_catalog_seed(
        self,
        base_url: str,
        domain: str,
        seen_signatures: set[tuple[str, float | None]],
        seen_detail_urls: set[str],
    ) -> tuple[list[RawProperty], bool]:
        """Paginate one catalog seed URL using adaptive HTML link discovery."""
        items: list[RawProperty] = []
        current_url: str | None = base_url
        visited_page_urls: set[str] = set()
        saw_unblocked_response = False

        for page_num in range(1, self.max_pages + 1):
            if not current_url:
                break
            canon_page = _canonical_url(current_url)
            if canon_page in visited_page_urls:
                break
            visited_page_urls.add(canon_page)
            self._catalog_urls.add(canon_page)
            print(f"[Agência: {domain}] Coletando {current_url} ...")
            status, resp = self._fetch_throttled(current_url)
            if status in ("ok", "not_found"):
                saw_unblocked_response = True
            if resp is None:
                if status == "not_found" and page_num > 1:
                    print(f"Fim da paginação (404) em {current_url}")
                elif status == "not_found":
                    self._record_failure(current_url, "HTTP 404 na URL base")
                break
            try:
                soup = BeautifulSoup(resp.text, "html.parser")
                combined_page = self._extract_json_ld(
                    soup,
                    domain,
                    current_url,
                    strict_rn=self._is_strict_rn_domain(domain),
                ) + self._extract_html_cards(soup, domain, current_url)
            except Exception as exc:
                self._record_failure(current_url, f"HTML ilegível ({type(exc).__name__}: {exc})")
                break
            if not combined_page:
                break
            new_items: list[RawProperty] = []
            for item in combined_page:
                sig = self._signature(item)
                if sig not in seen_signatures:
                    seen_signatures.add(sig)
                    new_items.append(item)
                    if item.url:
                        seen_detail_urls.add(_canonical_url(item.url))
            if page_num > 1 and not new_items:
                print(f"Página {page_num} sem anúncios novos; encerrando paginação.")
                break
            items.extend(new_items)
            print(f"+{len(new_items)} anúncios novos coletados.")
            if page_num < self.max_pages:
                current_url = discover_next_page_url(soup, current_url, page_num + 1)

        return items, saw_unblocked_response

    def _harvest_domain_sitemap(
        self,
        origin: str,
        domain: str,
        seen_signatures: set[tuple[str, float | None]],
        seen_detail_urls: set[str],
    ) -> list[RawProperty]:
        """Fetch XML sitemap detail URLs for a domain and parse them with strict RN guards."""
        blocked = False

        def _fetch_bytes(target_url: str) -> bytes | None:
            nonlocal blocked
            if blocked:
                return None
            status, resp = self._fetch_throttled(target_url)
            if status == "blocked":
                blocked = True
                return None
            if resp is None:
                return None
            raw_content = getattr(resp, "content", None)
            if isinstance(raw_content, bytes):
                return raw_content
            raw_text = getattr(resp, "text", None)
            return raw_text.encode("utf-8") if isinstance(raw_text, str) else None

        sitemap_urls = fetch_sitemap_listing_urls(
            origin,
            _fetch_bytes,
            max_urls=self.max_sitemap_urls,
        )
        if blocked or not sitemap_urls:
            return []
        print(
            f"[Sitemap: {domain}] {len(sitemap_urls)} URL(s) de anúncios descoberta(s); "
            "coletando detalhes ..."
        )
        harvested: list[RawProperty] = []
        for detail_url in sitemap_urls:
            canon_detail = _canonical_url(detail_url)
            if canon_detail in seen_detail_urls:
                continue
            seen_detail_urls.add(canon_detail)
            self._fetched_detail_urls.add(canon_detail)
            status, resp = self._fetch_throttled(detail_url)
            if status == "blocked":
                break
            if resp is None:
                continue
            try:
                item = self.parse_detail_page(resp.text, detail_url, domain, strict_rn=True)
            except Exception as exc:
                self.card_errors += 1
                log.debug(
                    "Detalhe sitemap ignorado em %s (%s: %s)",
                    detail_url,
                    type(exc).__name__,
                    exc,
                )
                continue
            if item is not None:
                sig = self._signature(item)
                if sig not in seen_signatures:
                    seen_signatures.add(sig)
                    harvested.append(item)
        return harvested

    def run(self) -> list[RawProperty]:
        self._catalog_urls = set()
        self._fetched_detail_urls = set()
        urls_by_domain: dict[str, list[str]] = {}
        for base_url in self.urls:
            domain = normalize_domain(base_url)
            urls_by_domain.setdefault(domain, []).append(base_url)

        all_items: list[RawProperty] = []
        for domain, seed_urls in urls_by_domain.items():
            domain_items: list[RawProperty] = []
            seen_signatures: set[tuple[str, float | None]] = set()
            seen_detail_urls: set[str] = set()
            any_unblocked = False

            for base_url in seed_urls:
                seed_items, saw_unblocked = self._scrape_catalog_seed(
                    base_url, domain, seen_signatures, seen_detail_urls
                )
                if saw_unblocked:
                    any_unblocked = True
                domain_items.extend(seed_items)

            force_sitemap = domain in self.force_sitemap_domains
            if (
                self.use_sitemaps
                and any_unblocked
                and (len(domain_items) < self.sitemap_fallback_threshold or force_sitemap)
            ):
                parsed_seed = urlparse(seed_urls[0])
                origin = f"{parsed_seed.scheme or 'https'}://{parsed_seed.netloc}/"
                domain_items.extend(
                    self._harvest_domain_sitemap(
                        origin, domain, seen_signatures, seen_detail_urls
                    )
                )

            all_items.extend(domain_items)

        self.enrich_missing_metrics(all_items)
        if self.card_errors:
            log.warning("%d card(s) ignorado(s) por erro de parsing.", self.card_errors)
        return all_items


def _rows_from_csv(csv_path: str | Path, *, exclude_caixa: bool) -> list[RawProperty]:
    """Load listings from a CSV into RawProperty objects (optionally skipping Caixa rows)."""
    flag_name = "--agencies-csv" if exclude_caixa else "--clean-existing"
    try:
        df = pd.read_csv(csv_path)
    except FileNotFoundError as e:
        raise ScrapeError(f"{flag_name} não encontrado: {csv_path}") from e
    except (pd.errors.EmptyDataError, pd.errors.ParserError, UnicodeDecodeError) as e:
        raise ScrapeError(f"{flag_name} ilegível ({csv_path}): {type(e).__name__}: {e}") from e
    except OSError as e:
        raise ScrapeError(f"{flag_name} inacessível ({csv_path}): {e}") from e
    if "source" not in df.columns:
        raise ScrapeError(f"{csv_path}: coluna 'source' ausente; não é um CSV de imóveis válido.")
    if exclude_caixa:
        df = df[df["source"].astype(str).str.strip().str.lower() != "caixa"]

    def _str(row: pd.Series, col: str) -> str:
        val = row.get(col)
        return "" if val is None or pd.isna(val) else str(val).strip()

    def _float(row: pd.Series, col: str) -> float | None:
        val = row.get(col)
        return None if val is None or pd.isna(val) else float(val)

    def _int(row: pd.Series, col: str) -> int | None:
        val = _float(row, col)
        return None if val is None else int(val)

    def _bool(row: pd.Series, col: str) -> bool | None:
        val = row.get(col)
        if val is None or pd.isna(val):
            return None
        if isinstance(val, str):
            low = val.strip().lower()
            if low in ("true", "sim", "1"):
                return True
            if low in ("false", "não", "nao", "0"):
                return False
            return None
        return bool(val)

    items: list[RawProperty] = []
    skipped = 0
    for idx, (_, row) in enumerate(df.iterrows()):
        try:
            items.append(
                RawProperty(
                    source=_str(row, "source"),
                    external_code=_str(row, "external_code"),
                    title=_str(row, "title"),
                    prop_type=_str(row, "prop_type"),
                    city=_str(row, "city"),
                    neighborhood=_str(row, "neighborhood"),
                    price_brl=_float(row, "price_brl"),
                    appraisal_value_brl=_float(row, "appraisal_value_brl"),
                    discount_pct=_float(row, "discount_pct"),
                    area_m2=_float(row, "area_m2"),
                    bedrooms=_int(row, "bedrooms"),
                    bathrooms=_int(row, "bathrooms"),
                    garage_spots=_int(row, "garage_spots"),
                    sale_modality=_str(row, "sale_modality"),
                    accepts_financing=_bool(row, "accepts_financing"),
                    url=_str(row, "url"),
                )
            )
        except (ValueError, TypeError) as e:
            skipped += 1
            log.warning(
                "[CSV] Linha %d de %s ignorada (%s: %s).",
                idx,
                csv_path,
                type(e).__name__,
                e,
            )
    if skipped:
        log.warning("[CSV] %d linha(s) inválida(s) ignorada(s) em %s.", skipped, csv_path)
    return items


def load_agencies_from_csv(csv_path: str | Path) -> list[RawProperty]:
    """Loads existing non-Caixa rows (source != "caixa") from a CSV as RawProperty objects."""
    items = _rows_from_csv(csv_path, exclude_caixa=True)
    print(f"[Agências] {len(items)} imóveis não-Caixa carregados de {csv_path} (modo offline).")
    return items


def load_all_from_csv(csv_path: str | Path) -> list[RawProperty]:
    """Loads all property rows from an existing merged CSV for deterministic offline cleaning."""
    items = _rows_from_csv(csv_path, exclude_caixa=False)
    print(f"[Limpeza] {len(items)} imóveis carregados de {csv_path} (modo offline).")
    return items


# ─── VALIDATION, DEDUPLICATION & EXPORT ─────────────────────────────────────

# Agency-prefixed codes such as TE0048-MARI are unique across sites, so the same code on two
# domains is the same ad (e.g. Kenlo's portal re-listing another agency's property).
GLOBAL_CODE_RE = re.compile(r"^[A-Za-z]{2}\d{3,6}-[A-Za-z0-9]{2,6}$")


def _invalid_reason(item: RawProperty) -> str | None:
    """Returns why a collected row must be discarded, or None if it is acceptable."""
    price = item.price_brl
    if price is None or pd.isna(price) or price < 15000:
        return "preço ausente/inválido"
    if price > 50_000_000:
        return "preço implausível (> R$ 50 mi)"
    if item.area_m2 is None or pd.isna(item.area_m2) or item.area_m2 <= 0:
        return "area_m2 ausente ou <= 0"
    if not (15 <= item.area_m2 <= 500000):
        return "area_m2 fora de [15, 500000]"
    if item.source == "caixa":
        return None
    if not item.city or not item.city.strip():
        return "cidade do RN não identificada"
    if detect_foreign_state(item.title):
        return "imóvel fora do RN"
    if _JUNK_RE.search(item.title):
        return "cabeçalho de página (não é anúncio)"
    if item.prop_type == "terreno" and item.area_m2:
        ppm = price / item.area_m2
        if ppm > 50_000 or ppm < 1:
            return "preço/m² implausível"
    return None


def sanitize_items(items: list[RawProperty]) -> list[RawProperty]:
    """Drops invalid rows (including missing/invalid area_m2), logging counts by reason."""
    kept: list[RawProperty] = []
    dropped: Counter[str] = Counter()
    for item in items:
        reason = _invalid_reason(item)
        if reason:
            dropped[reason] += 1
            continue
        kept.append(item)
    for reason, n in dropped.items():
        log.warning("[Validação] %d linha(s) descartada(s): %s", n, reason)
    return kept


def deduplicate_listings(df: pd.DataFrame) -> pd.DataFrame:
    """Removes duplicate ads, keeping the richest row (aggregator copies lose ties).

    1. Same (source, external_code) or (source, title, price).
    2. Same agency-prefixed code on different sites (cross-agency duplicates).
    3. Same specific listing URL (catalog/home URLs shared by several prices are ignored).
    4. Card without code/link whose (source, price) matches a row with a specific link.
    """
    before = len(df)
    df = df.copy()
    df["_completeness"] = (
        df["external_code"].astype(bool).astype(int) * 3
        + df["area_m2"].notna().astype(int) * 2
        + df["bedrooms"].notna().astype(int)
        + df["bathrooms"].notna().astype(int)
        + df["garage_spots"].notna().astype(int)
        + df["neighborhood"].astype(bool).astype(int)
    )
    df["_aggregator"] = df["source"].isin(AGGREGATOR_SOURCES).astype(int)
    df = df.sort_values(
        by=["_completeness", "_aggregator"], ascending=[False, True], kind="mergesort"
    )

    df["_dedup_key"] = df.apply(
        lambda r: (
            f"{r['source']}:{r['external_code']}"
            if r["external_code"]
            else f"{r['source']}:{r['title']}:{r['price_brl']}"
        ),
        axis=1,
    )
    df = df.drop_duplicates(subset=["_dedup_key"])

    code = df["external_code"].astype(str).str.strip()
    is_global = code.str.match(GLOBAL_CODE_RE)
    cross_dup = is_global & code.where(is_global).str.upper().duplicated()
    df = df.loc[~cross_dup].copy()

    def _is_specific_url(frame: pd.DataFrame) -> pd.Series:
        prices_by_url: dict[str, set[float]] = {}
        for u, p in zip(frame["url"].astype(str), frame["price_brl"], strict=True):
            if u:
                prices_by_url.setdefault(u, set()).add(float(p))
        generic = {u for u, ps in prices_by_url.items() if len(ps) > 1}
        flags = [
            bool(u) and u not in generic and bool(_DETAIL_HREF_RE.search(urlparse(u).path))
            for u in frame["url"].astype(str)
        ]
        return pd.Series(flags, index=frame.index, dtype=bool)

    specific = _is_specific_url(df)
    url_dup = specific & df["url"].where(specific).duplicated()
    df = df.loc[~url_dup].copy()

    specific = _is_specific_url(df)
    has_code = df["external_code"].astype(str).str.strip() != ""
    anchored = specific | has_code
    anchored_keys = set(
        zip(df.loc[anchored, "source"], df.loc[anchored, "price_brl"], strict=True)
    )
    orphan = (
        ~anchored
        & pd.Series(
            [(s, p) in anchored_keys for s, p in zip(df["source"], df["price_brl"], strict=True)],
            index=df.index,
        )
    )
    df = df.loc[~orphan].copy()

    removed = before - len(df)
    if removed:
        log.info("[Dedup] %d anúncio(s) duplicado(s) removido(s).", removed)
    return df.drop(columns=["_dedup_key", "_completeness", "_aggregator"]).reset_index(drop=True)


def _prepare_export_df(items: list[RawProperty]) -> pd.DataFrame:
    """Sanitize, deduplicate, normalize nullable types, sort, and assign prop_id."""
    items = sanitize_items(items)
    if not items:
        return pd.DataFrame()

    df = deduplicate_listings(pd.DataFrame([asdict(x) for x in items]))

    # Enforce 100% valid area_m2 coverage after deduplication as well
    valid_area = df["area_m2"].gt(0).fillna(False).to_numpy(dtype=bool)
    dropped_area = int((~valid_area).sum())
    if dropped_area:
        log.warning("[Validação] %d linha(s) removida(s) por area_m2 ausente.", dropped_area)
    df = df.loc[valid_area].copy()
    if df.empty:
        return pd.DataFrame()

    # Land has no bedrooms, bathrooms, or garage spots; keep casa/apartamento nulls as pd.NA
    is_terreno = df["prop_type"] == "terreno"
    for int_col in ("bedrooms", "bathrooms", "garage_spots"):
        df.loc[is_terreno, int_col] = 0
        df[int_col] = df[int_col].astype("Int64")

    # Nullable boolean: True/False for Caixa's Financiamento column, <NA> for agencies
    df["accepts_financing"] = df["accepts_financing"].astype("boolean")

    # Deterministic ordering before sequential prop_id assignment
    df = df.sort_values(
        by=["source", "city", "prop_type", "external_code", "title", "price_brl"],
        kind="mergesort",
        na_position="last",
    ).reset_index(drop=True)

    # Assign sequential IDs r001, r002, ...
    df["prop_id"] = [f"r{i:03d}" for i in range(1, len(df) + 1)]
    return df


def _atomic_write_csv(df: pd.DataFrame, output_path: str | Path) -> None:
    """Atomically write DataFrame to CSV using a temporary sibling file."""
    abs_out = os.path.abspath(output_path)
    tmp_out = f"{abs_out}.tmp"
    try:
        os.makedirs(os.path.dirname(abs_out), exist_ok=True)
        df.to_csv(tmp_out, index=False)
        os.replace(tmp_out, abs_out)
    except OSError as e:
        if os.path.exists(tmp_out):
            os.remove(tmp_out)
        raise ScrapeError(f"Não foi possível salvar {output_path}: {e}") from e


def save_agencies_snapshot(items: list[RawProperty], snapshot_path: str | Path) -> int:
    """Atomically saves sanitized, deduplicated non-Caixa rows to ``snapshot_path``."""
    non_caixa = [it for it in items if it.source.strip().lower() != "caixa"]
    df = _prepare_export_df(non_caixa)
    if df.empty:
        log.warning("[Agências] Nenhum anúncio não-Caixa válido para salvar snapshot.")
        return 0
    _atomic_write_csv(df, snapshot_path)
    print(f"[Agências] Snapshot salvo em: {snapshot_path} ({len(df)} imóveis não-Caixa)")
    return len(df)


def finalize_and_save(items: list[RawProperty], output_path: str) -> pd.DataFrame:
    df = _prepare_export_df(items)
    if df.empty:
        print("Nenhum imóvel coletado.")
        return df

    _atomic_write_csv(df, output_path)

    print("\n" + "═" * 68)
    print(f"Arquivo salvo em: {output_path} ({len(df)} imóveis reais únicos)")
    print("═" * 68)
    print("\nPor Fonte:")
    print(df["source"].value_counts().to_string())
    print("\nPor Tipo de Imóvel:")
    print(df["prop_type"].value_counts().to_string())
    print("\nPor Cidade:")
    print(df["city"].value_counts().head(10).to_string())
    print("\nPreenchimento das Colunas (não-nulos):")
    print(df.notna().sum().to_string())
    return df


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Scraper Modular de Imóveis Reais no RN")
    parser.add_argument(
        "--mode",
        choices=["caixa", "agencies", "combined"],
        default="combined",
        help="Fonte de coleta: caixa, agencies ou combined",
    )
    parser.add_argument(
        "--urls",
        nargs="*",
        default=[],
        help="URLs adicionais de imobiliárias locais para coletar",
    )
    parser.add_argument(
        "--urls-file",
        type=str,
        default=None,
        help="Arquivo .txt com uma URL de imobiliária por linha",
    )
    parser.add_argument(
        "--caixa-file",
        type=str,
        default=str(Path("data/Lista_imoveis_RN.csv")),
        help="Caminho local opcional para Lista_imoveis_RN.csv da Caixa",
    )
    parser.add_argument(
        "--agencies-csv",
        type=str,
        default=None,
        help=(
            "CSV existente cujas linhas não-Caixa (source != 'caixa') serão carregadas no "
            "lugar de re-coletar os sites das imobiliárias (merge offline)"
        ),
    )
    parser.add_argument(
        "--clean-existing",
        type=str,
        default=None,
        help=(
            "Caminho de um CSV já unificado para aplicar limpeza, filtragem e ordenação "
            "determinística offline sem acessar sites"
        ),
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=8,
        help="Número máximo de páginas por URL de imobiliária",
    )
    parser.add_argument(
        "--max-detail-fetches",
        type=int,
        default=250,
        help="Máx. de páginas de anúncio visitadas para completar métricas ausentes (0 desativa)",
    )
    sitemap_group = parser.add_mutually_exclusive_group()
    sitemap_group.add_argument(
        "--use-sitemaps",
        dest="use_sitemaps",
        action="store_true",
        default=True,
        help="Usar fallback via sitemap XML quando o catálogo HTML tiver poucos anúncios (padrão)",
    )
    sitemap_group.add_argument(
        "--no-sitemaps",
        dest="use_sitemaps",
        action="store_false",
        help="Desativar fallback via sitemap XML",
    )
    parser.add_argument(
        "--max-sitemap-urls",
        type=int,
        default=120,
        help="Número máximo de URLs de detalhe coletadas por sitemap XML de domínio",
    )
    parser.add_argument(
        "--save-agencies-snapshot",
        type=str,
        default=None,
        help="Caminho opcional para salvar snapshot CSV apenas com anúncios das imobiliárias",
    )
    parser.add_argument(
        "--output",
        type=str,
        default="data/real_properties.csv",
        help="Caminho do CSV de saída (padrão: data/real_properties.csv)",
    )
    return parser


def _read_urls_file(path: str) -> list[str]:
    try:
        with open(path, encoding="utf-8") as f:
            return [line.strip() for line in f if line.strip() and not line.startswith("#")]
    except (OSError, UnicodeDecodeError) as e:
        raise ScrapeError(f"--urls-file ilegível ({path}): {type(e).__name__}: {e}") from e


def _run(args: argparse.Namespace) -> int:
    if args.clean_existing:
        collected = load_all_from_csv(args.clean_existing)
        df = finalize_and_save(collected, args.output)
        if df.empty:
            raise ScrapeError("Nada a salvar após a limpeza; saída NÃO sobrescrita.")
        if args.save_agencies_snapshot:
            save_agencies_snapshot(collected, args.save_agencies_snapshot)
        return 0

    agency_urls = list(DEFAULT_AGENCY_URLS) + list(args.urls)
    if args.urls_file:
        agency_urls.extend(_read_urls_file(args.urls_file))

    collected: list[RawProperty] = []
    if args.mode in ("caixa", "combined"):
        caixa_items = CaixaScraper(local_csv_path=args.caixa_file).run()
        if not caixa_items and args.mode == "caixa":
            raise ScrapeError("Nenhum imóvel da Caixa coletado; saída NÃO sobrescrita.")
        if not caixa_items:
            log.warning("Caixa não retornou imóveis; seguindo apenas com as imobiliárias.")
        collected.extend(caixa_items)

    scraper: AgencyScraper | None = None
    if args.mode in ("agencies", "combined"):
        if args.agencies_csv:
            agency_items = load_agencies_from_csv(args.agencies_csv)
        else:
            scraper = AgencyScraper(
                urls=agency_urls,
                max_pages=args.max_pages,
                max_detail_fetches=args.max_detail_fetches,
                use_sitemaps=args.use_sitemaps,
                max_sitemap_urls=args.max_sitemap_urls,
            )
            agency_items = scraper.run()
        if not agency_items:
            # Typical when offline/blocked: don't replace a good CSV with a Caixa-only one.
            raise ScrapeError(
                "Nenhum anúncio de imobiliária coletado (rede indisponível ou bloqueio?); "
                "saída NÃO sobrescrita."
            )
        if args.save_agencies_snapshot:
            save_agencies_snapshot(agency_items, args.save_agencies_snapshot)
        collected.extend(agency_items)

    df = finalize_and_save(collected, args.output)
    if df.empty:
        raise ScrapeError("Nada a salvar após a validação; saída NÃO sobrescrita.")

    if scraper is not None and scraper.failed_urls:
        log.warning("\nResumo de falhas (%d):", len(scraper.failed_urls))
        for url, reason in scraper.failed_urls:
            log.warning("  - %s -> %s", url, reason)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)
    if args.max_pages < 1:
        parser.error("--max-pages deve ser >= 1")
    if args.max_detail_fetches < 0:
        parser.error("--max-detail-fetches deve ser >= 0")
    if args.max_sitemap_urls < 0:
        parser.error("--max-sitemap-urls deve ser >= 0")
    if args.urls_file and not os.path.isfile(args.urls_file):
        parser.error(f"--urls-file não encontrado: {args.urls_file}")
    try:
        return _run(args)
    except ScrapeError as e:
        log.error("Erro: %s", e)
        return 2
    except KeyboardInterrupt:
        log.error("Interrompido pelo usuário; nenhum arquivo foi gravado.")
        return 130
    except Exception:
        log.exception("Erro inesperado")
        return 1


if __name__ == "__main__":
    sys.exit(main())
