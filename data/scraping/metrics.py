"""Metric, room-count, property-type, and annotated HTML card extraction helpers."""

from __future__ import annotations

import re
from typing import Any

import pandas as pd
from bs4 import Tag

_LAND_WORDS_RE = re.compile(r"\b(?:terrenos?|lotes?)\b", flags=re.IGNORECASE)

_NEGATED_ROOM_RE = re.compile(
    r"\bsem\s+(?:su[íi]tes?|banheiros?|lavabos?|vagas?|garagem)\b",
    flags=re.IGNORECASE,
)
_SUITES_NUM_RE = re.compile(
    r"\b(\d{1,2})\s*su[íi]te(?:\(s\))?s?(?!\w)|\bsu[íi]tes?\s*[:=]\s*(\d{1,2})(?!\w)",
    flags=re.IGNORECASE,
)
_SUITES_UNNUM_RE = re.compile(
    r"\b(?:com\s+|sendo\s+)?su[íi]te(?:\s+master|\s+casal|\s+revers[íi]vel)?\b",
    flags=re.IGNORECASE,
)
_BEDROOMS_RE = re.compile(
    r"\b(\d{1,2})\s*(?:quartos?|dormit[óo]rios?|qto(?:\(s\))?s?|dorm\.?)(?!\w)"
    r"|\b(\d)\s*/\s*4\b",
    flags=re.IGNORECASE,
)
_BATH_NUM_RE = re.compile(
    r"\b(\d{1,2})\s*(?:banheiros?(?:\s+sociais?|\s+social)?|banheiro\(s\)"
    r"|wc(?:\s+social|\s+emp)?|bwc|banh?\.)(?!\w)"
    r"|\bbanheiros?\s*(?:no\s+total|ao\s+todo)\s*[:=]?\s*(\d{1,2})(?!\w)",
    flags=re.IGNORECASE,
)
_EXPLICIT_SOCIAL_BATH_RE = re.compile(
    r"\b(?:banheiros?\s+sociais?|banheiro\s+social|wc\s+social)\b",
    flags=re.IGNORECASE,
)
_WC_EMP_RE = re.compile(r"\bwc\s+emp\b", flags=re.IGNORECASE)
_WC_OR_SOCIAL_RE = re.compile(
    r"\bwc\b(?!\s+emp)|\bbanheiro\s+social\b",
    flags=re.IGNORECASE,
)
_LAVABO_NUM_RE = re.compile(r"\b(\d{1,2})\s*lavabo(?:\(s\))?s?(?!\w)", flags=re.IGNORECASE)
_LAVABO_UNNUM_RE = re.compile(r"\blavabo\b", flags=re.IGNORECASE)
_EXPLICIT_TOTAL_BATH_RE = re.compile(
    r"\b\d{1,2}\s*banheiros?\s*(?:no\s+total|ao\s+todo|[,\(]?\s*(?:sendo|incluindo)\s+\d{1,2}\s*su[íi]tes?)"
    r"|\btotal\s+de\s+\d{1,2}\s*banheiros?\b"
    r"|\bbanheiros?\s*(?:no\s+total|ao\s+todo)\s*[:=]?\s*\d{1,2}\b",
    flags=re.IGNORECASE,
)
_GARAGE_RE = re.compile(
    r"\b(\d{1,2})\s*(?:vaga(?:\(s\))?s?(?:\s*de\s*garagem)?|garagens?|garagem)(?!\w)",
    flags=re.IGNORECASE,
)

_AREA_PATTERNS = (
    r"(\d+(?:[.,]\d+)?)\s*(?:m[²2]\s*)?de\s*área\s*privativa",
    r"área\s*privativa\s*(?:de)?\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*m?[²2]?",
    r"(\d+(?:[.,]\d+)?)\s*(?:m[²2]\s*)?de\s*área\s*(?:total|útil|construída)",
    r"área\s*(?:total|útil|construída)\s*(?:de)?\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*m?[²2]?",
    r"(\d+(?:[.,]\d+)?)\s*(?:m[²2]\s*)?de\s*área\s*do\s*terreno",
    r"área\s*do\s*terreno\s*(?:de)?\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*m?[²2]?",
    r"(\d+(?:[.,]\d+)?)\s*m(?:²|2)\b",
)

_BARE_INT_RE = re.compile(r"\d{1,2}")
_CARD_HINT_ATTRS = ("title", "aria-label", "data-original-title", "alt", "class")
_ICON_LABEL_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"su[íi]tes?", re.IGNORECASE), "suítes"),
    (re.compile(r"lavabos?", re.IGNORECASE), "lavabos"),
    (re.compile(r"banheiros?|\bbath(?:rooms?|s)?\b|\bb?wc\b", re.IGNORECASE), "banheiros"),
    (
        re.compile(r"quartos?|\bdorm(?:it[óo]rios?|s)?\b|\bbed(?:rooms?|s)?\b", re.IGNORECASE),
        "quartos",
    ),
    (re.compile(r"vagas?|garag(?:em|ens|e)?|\bcar(?:ros?|s)?\b", re.IGNORECASE), "vagas"),
)


def parse_brl_number(text: str | float | int | None) -> float | None:
    """Converts Brazilian number strings like 'R$ 340.000,00' or '1.250' to float."""
    if text is None or (isinstance(text, float) and pd.isna(text)):
        return None
    if isinstance(text, (int, float)):
        return float(text)
    s = str(text).strip()
    if not s:
        return None
    # Isolate number token
    m = re.search(r"(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)", s)
    if not m:
        return None
    token = m.group(1)
    if "." in token and "," in token:
        token = token.replace(".", "").replace(",", ".")
    elif "," in token:
        # If ends with ,00 or ,5 etc., it's a decimal comma
        parts = token.split(",")
        if len(parts[-1]) <= 2:
            token = token.replace(",", ".")
        else:
            token = token.replace(",", "")
    elif "." in token:
        # In pt-BR, '340.000' has 3 digits after dot -> thousands separator
        parts = token.split(".")
        if len(parts[-1]) == 3:
            token = token.replace(".", "")
    try:
        return round(float(token), 2)
    except ValueError:
        return None


def normalize_prop_type(text: str) -> str | None:
    """Maps raw Portuguese property descriptions to casa, apartamento, terreno, or comercial."""
    t = text.strip().lower()
    # Strip subordinate phrases ("área do terreno", "sala de estar", "1 sala(s)")
    t_clean = re.sub(
        r"(?:área|area)\s+do\s+terreno"
        r"|\b\d+\s*sala(?:\(s\))?s?(?!\w)"
        r"|sala\s+(?:de\s+estar|de\s+jantar|de\s+tv|de\s+visitas?|[íi]ntima"
        r"|para\s+\d|ampla|com\s+varanda|2\s+ambientes|dois\s+ambientes)",
        "",
        t,
    )
    comercial_keywords = [
        "sala comercial",
        "sala-conjunto",
        "sala conjunto",
        "loja",
        "galpão",
        "galpao",
        "prédio",
        "comercial",
        "ponto",
    ]
    if any(k in t_clean for k in comercial_keywords) or re.match(r"^sala\b", t_clean):
        return "comercial"
    apt_keywords = ["apartamento", "apto", "flat", "studio", "cobertura", "kitnet", "loft"]
    if any(k in t_clean for k in apt_keywords):
        return "apartamento"
    if any(k in t_clean for k in ["casa", "sobrado", "duplex", "triplex", "mansão", "bangalô"]):
        return "casa"
    if any(k in t_clean for k in ["terreno", "lote", "gleba", "chácara", "chacara"]):
        return "terreno"
    if re.search(r"/sala(?:/|$|-)|\bsala\b", t_clean):
        return "comercial"
    return None


def is_terreno_url(page_url: str) -> bool:
    """True when a listing page URL is a land (terreno / lote) catalog."""
    u = page_url.lower()
    return "/terreno" in u or "terreno-lote" in u


def resolve_prop_type(
    card_text: str,
    context: str,
    page_url: str,
    default: str = "apartamento",
) -> str:
    """Resolves a listing's type, defaulting to 'terreno' on land catalog URLs.

    On a terreno URL the card is kept as 'terreno' unless its text explicitly says
    casa/apartamento (or comercial) without also mentioning terreno/lote, since land ads
    often say "construa sua casa" or "terreno comercial".
    """
    if is_terreno_url(page_url):
        explicit = normalize_prop_type(card_text)
        if explicit in ("casa", "apartamento", "comercial") and not _LAND_WORDS_RE.search(
            card_text
        ):
            return explicit
        return "terreno"
    return normalize_prop_type(context) or normalize_prop_type(page_url) or default


def extract_room_counts(text: str, prop_type: str | None = None) -> dict[str, int | None]:
    """Extracts bedrooms, suites, suite-aware bathrooms, and garage_spots from listing text."""
    if prop_type == "terreno":
        return {"bedrooms": 0, "suites": 0, "bathrooms": 0, "garage_spots": 0}

    clean = " ".join(text.replace("-", " ").split())
    stripped = _NEGATED_ROOM_RE.sub(" ", clean)

    suites: int | None = None
    m_suite = _SUITES_NUM_RE.search(stripped)
    if m_suite:
        suites = int(m_suite.group(1) or m_suite.group(2))
    elif _SUITES_UNNUM_RE.search(stripped):
        suites = 1

    m_bed = _BEDROOMS_RE.search(stripped)
    bed_val = int(m_bed.group(1) or m_bed.group(2)) if m_bed else None
    if bed_val is not None and suites is not None:
        bedrooms: int | None = max(bed_val, suites)
    elif bed_val is not None:
        bedrooms = bed_val
    elif suites is not None and suites > 0:
        bedrooms = suites
    else:
        bedrooms = None

    bath_val: int | None = None
    m_bath = _BATH_NUM_RE.search(stripped)
    if m_bath:
        bath_val = int(next(g for g in m_bath.groups() if g is not None))
    else:
        unnumbered_baths = 0
        if _WC_EMP_RE.search(stripped):
            unnumbered_baths += 1
        if _WC_OR_SOCIAL_RE.search(stripped):
            unnumbered_baths += 1
        if unnumbered_baths > 0:
            bath_val = unnumbered_baths

    lavabo_val: int | None = None
    m_lav = _LAVABO_NUM_RE.search(stripped)
    if m_lav:
        lavabo_val = int(m_lav.group(1))
    elif _LAVABO_UNNUM_RE.search(stripped):
        lavabo_val = 1

    s = suites if (suites is not None and suites > 0) else 0
    b = bath_val or 0
    lv = lavabo_val or 0
    if s == 0 and bath_val is None and lavabo_val is None:
        bathrooms: int | None = None
    elif _EXPLICIT_TOTAL_BATH_RE.search(stripped) and bath_val is not None:
        bathrooms = max(b, s)
    elif s > 0 and bath_val is not None:
        if (
            _EXPLICIT_SOCIAL_BATH_RE.search(stripped)
            or b < s
            or (b == s and (bedrooms is None or bedrooms > s))
        ):
            bathrooms = s + b + lv
        else:
            bathrooms = b + lv
    else:
        bathrooms = s + b + lv

    m_gar = _GARAGE_RE.search(stripped)
    garage_spots = int(m_gar.group(1)) if m_gar else None

    return {
        "bedrooms": bedrooms,
        "suites": suites,
        "bathrooms": bathrooms,
        "garage_spots": garage_spots,
    }


def extract_metrics_from_text(text: str, prop_type: str | None = None) -> dict[str, Any]:
    """Extracts area_m2, bedrooms, suites, bathrooms, and garage_spots."""
    clean = " ".join(text.replace("-", " ").split())

    area: float | None = None
    for pat in _AREA_PATTERNS:
        for m in re.finditer(pat, clean, flags=re.IGNORECASE):
            val = parse_brl_number(m.group(1))
            if val is not None and 15 <= val <= 500000:
                area = val
                break
        if area is not None:
            break

    rooms = extract_room_counts(clean, prop_type=prop_type)
    return {
        "area_m2": area,
        "bedrooms": rooms["bedrooms"],
        "suites": rooms["suites"],
        "bathrooms": rooms["bathrooms"],
        "garage_spots": rooms["garage_spots"],
    }


def _collect_node_hints(node: Tag) -> list[str]:
    hints: list[str] = []
    for attr in _CARD_HINT_ATTRS:
        val = node.get(attr)
        if isinstance(val, (list, tuple)):
            hints.extend(str(item) for item in val if item)
        elif isinstance(val, str) and val.strip():
            hints.append(val.strip())
    return hints


def _map_hint_to_label(hints: list[str]) -> str | None:
    if not hints:
        return None
    hint_norm = re.sub(r"[-_]+", " ", " ".join(hints)).lower()
    for pattern, label in _ICON_LABEL_PATTERNS:
        if pattern.search(hint_norm):
            return label
    return None


def _extract_badge_number(el: Tag) -> str | None:
    el_text = " ".join(el.get_text(" ", strip=True).split())
    if _BARE_INT_RE.fullmatch(el_text):
        return el_text
    for child in el.find_all(recursive=False):
        if not isinstance(child, Tag):
            continue
        c_text = " ".join(child.get_text(" ", strip=True).split())
        if _BARE_INT_RE.fullmatch(c_text) and re.findall(r"\d+", el_text) == [c_text]:
            return c_text
    return None


def extract_annotated_card_text(root: Tag) -> str:
    """Flattens card text and appends '<N> <label>' tokens inferred from icon/badge attributes."""
    base_text = " ".join(root.get_text(" ", strip=True).split())
    extra_tokens: list[str] = []
    seen: set[str] = set()

    for el in root.find_all(["li", "span", "div", "p", "td"]):
        if not isinstance(el, Tag):
            continue
        num_str = _extract_badge_number(el)
        if num_str is None:
            continue

        hints = _collect_node_hints(el)
        if isinstance(el.parent, Tag):
            hints.extend(_collect_node_hints(el.parent))
        for icon in el.find_all(["i", "img", "svg", "span"]):
            if not isinstance(icon, Tag):
                continue
            if icon.name == "span" and icon.get_text(strip=True):
                continue
            hints.extend(_collect_node_hints(icon))

        label = _map_hint_to_label(hints)
        if label is None:
            continue
        token = f"{num_str} {label}"
        if token not in seen:
            seen.add(token)
            extra_tokens.append(token)

    if not extra_tokens:
        return base_text
    return f"{base_text} {' '.join(extra_tokens)}" if base_text else " ".join(extra_tokens)
