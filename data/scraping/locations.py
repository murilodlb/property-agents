"""RN municipality and neighborhood detection, normalization, and out-of-state guards."""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence

from src.catalog import normalize_text

KNOWN_RN_CITIES: list[str] = [
    "Natal",
    "Parnamirim",
    "Mossoró",
    "São Gonçalo do Amarante",
    "Macaíba",
    "Extremoz",
    "Nísia Floresta",
    "São José de Mipibu",
    "Ceará-Mirim",
    "Tibau do Sul",
    "Touros",
    "Caicó",
    "São Miguel do Gostoso",
    "Assú",
    "Currais Novos",
    "Santa Cruz",
    "Nova Cruz",
    "Pau dos Ferros",
    "Apodi",
    "Areia Branca",
    "Baraúna",
    "Goianinha",
    "Canguaretama",
    "Monte Alegre",
    "Vera Cruz",
    "Maxaranguape",
    "Rio do Fogo",
    "Tibau",
    "Caraúbas",
    "João Câmara",
]

KNOWN_NEIGHBORHOODS: list[str] = [
    "Ponta Negra",
    "Capim Macio",
    "Tirol",
    "Petrópolis",
    "Lagoa Nova",
    "Candelária",
    "Neópolis",
    "Nova Parnamirim",
    "Emaús",
    "Cidade Verde",
    "Pitimbu",
    "Planalto",
    "Areia Preta",
    "Barro Vermelho",
    "Alecrim",
    "Cidade Alta",
    "Ribeira",
    "Lagoa Seca",
    "Mirassol",
    "Cidade Satélite",
    "Pirangi",
    "Cotovelo",
    "Búzios",
    "Tabatinga",
    "Pium",
    "Redinha",
    "Pajuçara",
    "Nova Descoberta",
    "San Vale",
    # Mossoró neighborhoods
    "Nova Betânia",
    "Alto de São Manoel",
    "Abolições",
    "Aeroporto",
    "Belo Horizonte",
    "Presidente Costa e Silva",
    "Sumaré",
    "Santo Antônio",
    "Doze Anos",
    "Paredões",
    # Greater Natal & Parnamirim expansion
    "Dix-Sept Rosado",
    "Bom Pastor",
    "Nossa Senhora de Nazaré",
    "Lagoa Azul",
    "Potengi",
    "Guarapes",
    "Felipe Camarão",
    "Mãe Luíza",
    "Vida Nova",
    "Passagem de Areia",
    "Rosa dos Ventos",
    "Cohabinal",
    "Monte Castelo",
    "Bela Parnamirim",
    "Jardim Planalto",
    "Genipabu",
    "Muriú",
    "Jacumã",
    "Camurupim",
    # Land / allotment-heavy neighborhoods (appended last so specific names match first)
    "Parque das Nações",
    "Cajupiranga",
    "Parque do Jiqui",
    "Santa Tereza",
    "Bom Fim",
    "Vila de Ponta Negra",
    "Nossa Senhora da Apresentação",
    "Quintas",
    "Igapó",
    "Praia de Pipa",
    "Pirangi do Norte",
    "Vale do Sol",
    "Centro",
]

# Caixa publishes RN city names upper-case and without accents.
CAIXA_CITY_MAP: dict[str, str] = {
    "ASSU": "Assú",
    "BARAUNA": "Baraúna",
    "CAICO": "Caicó",
    "CARAUBAS": "Caraúbas",
    "CEARA MIRIM": "Ceará-Mirim",
    "CEARA-MIRIM": "Ceará-Mirim",
    "FLORANIA": "Florânia",
    "ITAJA": "Itajá",
    "ITAU": "Itaú",
    "JACANA": "Jaçanã",
    "JOAO CAMARA": "João Câmara",
    "MACAIBA": "Macaíba",
    "MOSSORO": "Mossoró",
    "NISIA FLORESTA": "Nísia Floresta",
    "PENDENCIAS": "Pendências",
    "SANTO ANTONIO": "Santo Antônio",
    "SAO GONCALO DO AMARANTE": "São Gonçalo do Amarante",
    "SAO JOSE DE MIPIBU": "São José de Mipibu",
    "SAO MIGUEL DO GOSTOSO": "São Miguel do Gostoso",
    "SAO VICENTE": "São Vicente",
    "TAIPU": "Taipu",
    "TANGARA": "Tangará",
}

_PT_PREPOSITIONS = (" Do ", " Da ", " De ", " Dos ", " Das ")

_CITY_RN_RE = re.compile(
    r"(?:\s[-–]\s+)((?:(?!\s[-–]\s)[^/|]){3,40}?)\s*(?:\s[-–]\s*|/)\s*RN\b"
)
_CODE_IN_TEXT_RE = re.compile(r"\b[A-Z]{1,3}\d{3,6}(?:-[A-Z0-9]{2,6})?\b")
_NON_RN_UF_RE = re.compile(
    r"[-–/]\s*(?:AC|AL|AM|AP|BA|CE|DF|ES|GO|MA|MG|MS|MT|PA|PB|PE|PI|PR|RJ|RO|RR|RS|SC|SE|SP|TO)\b"
)
_NON_RN_URL_RE = re.compile(
    r"/(?:ac|al|am|ap|ba|ce|df|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rj|ro|rr|rs|sc|se|sp|to)/",
    flags=re.IGNORECASE,
)
_RN_MARKER_RE = re.compile(r"(?:[-–/\s]rn\b|/rn/)", flags=re.IGNORECASE)


def normalize_city_name(raw_city: str) -> str:
    """Maps Caixa's unaccented upper-case city names to standard Portuguese spelling."""
    key = " ".join(raw_city.strip().upper().split())
    if key in CAIXA_CITY_MAP:
        return CAIXA_CITY_MAP[key]
    city = key.title()
    for prep in _PT_PREPOSITIONS:
        city = city.replace(prep, prep.lower())
    return city


def detect_foreign_state(text: str) -> bool:
    """True when a listing's text or URL places it in another Brazilian state (e.g. '... - PB')."""
    cleaned = _CODE_IN_TEXT_RE.sub(" ", text)
    return bool(_NON_RN_UF_RE.search(cleaned) or _NON_RN_URL_RE.search(cleaned))


def _fold_for_match(text: str) -> str:
    """Normalize text for accent-folded and slug-friendly word-boundary matching."""
    cleaned = text.replace("-", " ").replace("/", " ").replace("_", " ")
    return " ".join(normalize_text(cleaned).split())


def _find_known(options: Iterable[str], haystack: str, skip: Iterable[str] = ()) -> str:
    skipped = set(skip)
    folded_haystack = _fold_for_match(haystack)
    if not folded_haystack:
        return ""
    for opt in sorted(options, key=len, reverse=True):
        if opt in skipped:
            continue
        folded_opt = _fold_for_match(opt)
        if re.search(rf"\b{re.escape(folded_opt)}\b", folded_haystack):
            return opt
    return ""


def detect_city_and_neighborhood(
    text: str,
    default_city: str = "Natal",
    fallbacks: Sequence[str] = (),
    *,
    strict_rn: bool = False,
) -> tuple[str, str]:
    """Detects RN city and neighborhood, trusting the listing text over URL hints.

    City tiers: explicit '<City> - RN' / '<City>/RN' in the text, any known city in the
    text, then known cities in each fallback (listing link path, then catalog page URL),
    then ``default_city`` (or ``""`` when ``strict_rn=True`` and no RN marker is found).
    Neighborhood tiers: text, then fallbacks (ignoring the ambiguous word 'Centro' in
    URL hints, since URL slugs reuse it generically).
    """
    city = ""
    unlisted_cand = ""
    m = _CITY_RN_RE.search(text)
    if m:
        cand = m.group(1).strip()
        city = _find_known(KNOWN_RN_CITIES, cand)
        if not city and not _find_known(KNOWN_NEIGHBORHOODS, cand) and len(cand.split()) <= 4:
            unlisted_cand = cand
    city = city or _find_known(KNOWN_RN_CITIES, text)
    for fb in fallbacks:
        if city:
            break
        city = _find_known(KNOWN_RN_CITIES, fb)
    city = city or unlisted_cand

    if not city:
        cleaned_marker_blob = _CODE_IN_TEXT_RE.sub(" ", " ".join([text, *fallbacks]))
        if not strict_rn or _RN_MARKER_RE.search(cleaned_marker_blob):
            city = default_city

    neighborhood = _find_known(KNOWN_NEIGHBORHOODS, text)
    for fb in fallbacks:
        if neighborhood:
            break
        neighborhood = _find_known(KNOWN_NEIGHBORHOODS, fb, skip=("Centro",))

    return city, neighborhood
