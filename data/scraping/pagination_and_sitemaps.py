"""Adaptive HTML pagination discovery and robots.txt-compliant XML sitemap harvester."""

from __future__ import annotations

import gzip
import logging
import re
import xml.etree.ElementTree as ET
from collections.abc import Callable
from urllib.parse import parse_qs, parse_qsl, urldefrag, urlencode, urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

from bs4 import BeautifulSoup, Tag

logger = logging.getLogger(__name__)

_NEXT_TEXT_RE = re.compile(r"^(?:pr[óo]xim[ao]s?|seguinte|›|»|>)$", flags=re.IGNORECASE)

_DETAIL_PATH_PATTERNS = (
    re.compile(r"/imovel/(?:[^/]+/)*[^/]*\d[^/]*", flags=re.IGNORECASE),
    re.compile(r"/imoveis/[^/]+/[^/]*\d+", flags=re.IGNORECASE),
    re.compile(r"/comprar/.+/\d+", flags=re.IGNORECASE),
    re.compile(r"-id-\d+", flags=re.IGNORECASE),
    re.compile(r"/detalhe(?:/|$)", flags=re.IGNORECASE),
)

_RENTAL_OR_NON_LISTING_RE = re.compile(
    r"(?:^|[/_-])(?:alug|locac|temporada)"
    r"|/(?:blog|noticias|contato|sobre|empresa|corretor|favorito|login|wp-)",
    flags=re.IGNORECASE,
)

_PAGINATION_QUERY_KEYS = frozenset({"pagina", "page", "pg", "p", "pag"})

_PROPERTY_SITEMAP_RE = re.compile(
    r"imove|propert|listing|anuncio|produto",
    flags=re.IGNORECASE,
)
_LOW_PRIORITY_SITEMAP_RE = re.compile(
    r"post|blog|page|category|author|tag",
    flags=re.IGNORECASE,
)
_SKIP_NON_PROPERTY_SITEMAP_RE = re.compile(
    r"(?:post|category|author)-sitemap",
    flags=re.IGNORECASE,
)


def _normalize_host(host_or_url: str) -> str:
    """Return lowercased hostname without a leading ``www.`` prefix."""
    raw = host_or_url.strip()
    if "://" in raw:
        host = (urlsplit(raw).hostname or "").lower()
    else:
        host = raw.split("/")[0].split(":")[0].lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def _same_host(url: str, reference_host: str) -> bool:
    """Return True when ``url`` is HTTP(S) and shares ``reference_host`` (ignoring ``www.``)."""
    parts = urlsplit(url)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return False
    return _normalize_host(parts.netloc) == _normalize_host(reference_host)


def _has_rel_next(tag: Tag) -> bool:
    """Return True when an HTML tag declares ``rel="next"``."""
    rel_val = tag.get("rel")
    if isinstance(rel_val, list):
        return any(str(item).strip().lower() == "next" for item in rel_val)
    if isinstance(rel_val, str):
        return "next" in rel_val.lower().split()
    return False


def _resolve_same_host_href(tag: Tag, current_url: str, host: str) -> str | None:
    """Resolve an element's ``href`` attribute if it points to a different same-host HTTP(S) URL."""
    href = tag.get("href")
    if not isinstance(href, str):
        return None
    href_clean = href.strip()
    if not href_clean or href_clean.startswith("#"):
        return None
    resolved, _ = urldefrag(urljoin(current_url, href_clean))
    if not _same_host(resolved, host):
        return None
    current_no_frag, _ = urldefrag(current_url)
    if resolved == current_no_frag:
        return None
    return resolved


def discover_next_page_url(
    soup: BeautifulSoup,
    current_url: str,
    next_page_num: int,
) -> str | None:
    """Discover the next pagination URL from HTML links, falling back to platform conventions."""
    parts = urlsplit(current_url)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return None

    host = _normalize_host(parts.netloc)

    # 1. Explicit <link rel="next"> or <a rel="next">
    for tag_name in ("link", "a"):
        for tag in soup.find_all(tag_name, href=True):
            if not isinstance(tag, Tag) or not _has_rel_next(tag):
                continue
            candidate = _resolve_same_host_href(tag, current_url, host)
            if candidate:
                return candidate

    # 2. Anchor text or pagination href matching next_page_num
    href_page_re = re.compile(
        rf"(?:[?&](?:pagina|page|pg|p)=|/pag(?:ina|e)[-/]){next_page_num}(?:\b|/|$)",
        flags=re.IGNORECASE,
    )
    num_token_re = re.compile(rf"(?<!\d){next_page_num}(?!\d)")
    target_num_str = str(next_page_num)

    for tag in soup.find_all("a", href=True):
        if not isinstance(tag, Tag):
            continue
        candidate = _resolve_same_host_href(tag, current_url, host)
        if not candidate:
            continue

        cand_parts = urlsplit(candidate)
        cand_path_query = (
            f"{cand_parts.path}?{cand_parts.query}" if cand_parts.query else cand_parts.path
        )

        text = " ".join(tag.get_text(" ", strip=True).split())
        if not text:
            aria = tag.get("aria-label")
            text = aria.strip() if isinstance(aria, str) else ""

        if (
            text == target_num_str or _NEXT_TEXT_RE.match(text)
        ) and num_token_re.search(cand_path_query):
            return candidate

        if href_page_re.search(cand_path_query):
            return candidate

    # 3. Fallback when HTML has no usable pagination anchors
    if "suzananeryimoveis.com.br" in host:
        clean_path = re.sub(r"/pagina-\d+/?$", "", parts.path).rstrip("/")
        next_path = f"{clean_path}/pagina-{next_page_num}/"
        return urlunsplit((parts.scheme, parts.netloc, next_path, parts.query, ""))

    query_items = parse_qsl(parts.query, keep_blank_values=True)
    replaced = False
    new_items: list[tuple[str, str]] = []
    for key, value in query_items:
        if key.lower() == "pagina":
            if not replaced:
                new_items.append((key, str(next_page_num)))
                replaced = True
        else:
            new_items.append((key, value))
    if not replaced:
        new_items.append(("pagina", str(next_page_num)))

    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(new_items), ""))


def is_sale_detail_url(url: str, allowed_host: str) -> bool:
    """Return True if ``url`` is a same-host sale listing detail URL."""
    if not _same_host(url, allowed_host):
        return False

    parts = urlsplit(url)
    query_params = parse_qs(parts.query, keep_blank_values=True)
    if any(key.lower() in _PAGINATION_QUERY_KEYS for key in query_params):
        return False

    path_lower = parts.path.lower()
    if _RENTAL_OR_NON_LISTING_RE.search(path_lower):
        return False
    if parts.query and re.search(r"(?:alug|locac|temporada)", parts.query, flags=re.IGNORECASE):
        return False

    return any(pattern.search(path_lower) for pattern in _DETAIL_PATH_PATTERNS)


def _local_name(tag: str) -> str:
    """Extract the lowercased local XML element name without namespace URI."""
    return tag.rsplit("}", 1)[-1].lower()


def _parse_xml_root(raw: bytes | None, source_url: str) -> ET.Element | None:
    """Decompress optional gzip bytes and parse XML safely, returning None on error."""
    if not raw:
        return None
    try:
        payload = gzip.decompress(raw) if raw.startswith(b"\x1f\x8b") else raw
        return ET.fromstring(payload.lstrip())
    except (ET.ParseError, OSError, EOFError, ValueError) as exc:
        logger.debug("Ignoring malformed or unreadable sitemap %s: %s", source_url, exc)
        return None


def _extract_locs(root: ET.Element) -> list[str]:
    """Extract stripped ``<loc>`` URLs from a sitemapindex or urlset XML root."""
    locs: list[str] = []
    for elem in root.iter():
        if _local_name(elem.tag) == "loc" and elem.text:
            val = elem.text.strip()
            if val:
                locs.append(val)
    return locs


def _parse_robots(
    origin: str,
    fetch_bytes: Callable[[str], bytes | None],
) -> tuple[list[str], RobotFileParser | None]:
    """Fetch and parse ``robots.txt``, returning declared Sitemap URLs and parser if active."""
    robots_raw = fetch_bytes(f"{origin}/robots.txt")
    if not robots_raw:
        return [], None

    text = robots_raw.decode("utf-8", errors="ignore")
    lines = text.splitlines()

    sitemaps: list[str] = []
    has_disallow = False
    for line in lines:
        stripped = line.strip()
        lower = stripped.lower()
        if lower.startswith("sitemap:"):
            candidate = stripped.split(":", 1)[1].strip()
            if candidate:
                resolved = urljoin(f"{origin}/", candidate)
                if resolved not in sitemaps:
                    sitemaps.append(resolved)
        elif lower.startswith("disallow:"):
            rule_val = stripped.split(":", 1)[1].strip()
            if rule_val:
                has_disallow = True

    if not has_disallow:
        return sitemaps, None

    rp = RobotFileParser()
    rp.parse(lines)
    return sitemaps, rp


def _sitemap_sort_key(url: str) -> int:
    """Rank property sitemaps first (0), neutral middle (1), and blog/meta sitemaps last (2)."""
    if _PROPERTY_SITEMAP_RE.search(url):
        return 0
    if _LOW_PRIORITY_SITEMAP_RE.search(url):
        return 2
    return 1


def _prioritize_child_sitemaps(child_urls: list[str], max_child_sitemaps: int) -> list[str]:
    """Filter explicit non-property sitemaps when property ones exist, sort, and cap count."""
    if max_child_sitemaps <= 0:
        return []
    has_property = any(_PROPERTY_SITEMAP_RE.search(u) for u in child_urls)
    filtered = [
        u
        for u in child_urls
        if not (has_property and _SKIP_NON_PROPERTY_SITEMAP_RE.search(u))
    ]
    filtered.sort(key=_sitemap_sort_key)
    return filtered[:max_child_sitemaps]


def fetch_sitemap_listing_urls(
    base_url: str,
    fetch_bytes: Callable[[str], bytes | None],
    *,
    max_urls: int = 120,
    max_child_sitemaps: int = 8,
) -> list[str]:
    """Harvest robots.txt-allowed sale detail URLs from XML/gzip sitemaps."""
    if max_urls <= 0:
        return []

    parts = urlsplit(base_url)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return []

    origin = f"{parts.scheme}://{parts.netloc}"
    allowed_host = parts.hostname or parts.netloc

    seed_sitemaps, rp = _parse_robots(origin, fetch_bytes)
    if not seed_sitemaps:
        seed_sitemaps = [f"{origin}/sitemap.xml", f"{origin}/sitemap_index.xml"]

    results: list[str] = []
    seen_urls: set[str] = set()
    visited_sitemaps: set[str] = set()

    def _collect_urlset(root: ET.Element) -> None:
        for candidate in _extract_locs(root):
            if len(results) >= max_urls:
                return
            if candidate in seen_urls:
                continue
            if not is_sale_detail_url(candidate, allowed_host):
                continue
            if rp is not None and not rp.can_fetch("*", candidate):
                continue
            seen_urls.add(candidate)
            results.append(candidate)

    for seed_url in seed_sitemaps:
        if len(results) >= max_urls:
            break
        if seed_url in visited_sitemaps:
            continue
        visited_sitemaps.add(seed_url)

        root = _parse_xml_root(fetch_bytes(seed_url), seed_url)
        if root is None:
            continue

        root_name = _local_name(root.tag)
        if root_name == "sitemapindex":
            children = _prioritize_child_sitemaps(_extract_locs(root), max_child_sitemaps)
            for child_url in children:
                if len(results) >= max_urls:
                    break
                if child_url in visited_sitemaps:
                    continue
                visited_sitemaps.add(child_url)

                child_root = _parse_xml_root(fetch_bytes(child_url), child_url)
                if child_root is None:
                    continue
                if _local_name(child_root.tag) == "urlset":
                    _collect_urlset(child_root)
        elif root_name == "urlset":
            _collect_urlset(root)

    return results
