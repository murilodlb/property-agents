# Web Scraping Expansion & Suite-Aware Bathroom Counting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix residential bathroom extraction so `suítes` are counted into `bathrooms` (e.g., `3 suítes + 1 banheiro = 4`), multiply non-Caixa property yield across existing and newly added Rio Grande do Norte (RN) agencies via full-category seed URLs, adaptive pagination, XML sitemap harvesting, and detail-page enrichment, and provide an automated RN agency discovery CLI — without touching `docs/`.

**Architecture:** Split the 1,482-line `data/scrape_real_properties.py` monolith into focused backend modules under `data/scraping/` (`metrics.py`, `locations.py`, `pagination_and_sitemaps.py`, `registry.py`) while keeping `data/scrape_real_properties.py` as the backwards-compatible CLI entry point and re-export surface. `AgencyScraper` combines JSON-LD + icon-annotated HTML cards + adaptive next-page link discovery with a robots.txt-compliant XML sitemap harvester and full detail-page parser (`parse_detail_page`) so JS-hydrated agency catalogs still yield their SSR property pages. A standalone `data/discover_rn_agencies.py` CLI probes candidate RN domains and emits verified `--urls-file` lists.

**Tech Stack:** Python >=3.12 (`uv`), `requests`, `beautifulsoup4`, `pandas`, stdlib (`xml.etree.ElementTree`, `gzip`, `urllib.robotparser`), `pytest`, `ruff`, `pyright`.

**Spec:** User request (2026-12-16) and existing catalog contract in `README.md` §2, `src/catalog.py`, and `tests/test_catalog_and_mcp.py`.

## Global Constraints

- **Ignore `docs/` completely:** Do NOT create, modify, or regenerate any file under `docs/` (`git status --porcelain docs/` must remain empty throughout all tasks). Even this plan lives in `dev/plans/`, not `docs/`.
- **No new third-party runtime dependencies:** Use only packages already declared in `pyproject.toml` (`requests`, `beautifulsoup4`, `pandas`, `numpy`) plus Python 3.12 stdlib (`gzip`, `xml.etree.ElementTree`, `urllib.robotparser`). Do not add Playwright, Selenium, or anti-bot libraries.
- **Ethical scraping & access boundaries:** Never bypass, spoof, or work around HTTP `401`/`403`, CAPTCHAs, Cloudflare/anti-bot gates, or `robots.txt` `Disallow` rules. Record `401`/`403` in `failed_urls` and skip cleanly; enforce `delay_s >= 1.0` between requests to the same host.
- **Catalog invariants (`tests/test_catalog_and_mcp.py`):** Every saved row in `data/real_properties.csv` must be residential or land (`prop_type in {"casa", "apartamento", "terreno"}`), located in RN, with `15_000 <= price_brl <= 50_000_000` and `15 <= area_m2 <= 500_000` (`100%` non-null `area_m2 > 0`). `terreno` rows have `bedrooms=0, bathrooms=0, garage_spots=0`; non-Caixa rows keep `accepts_financing`, `appraisal_value_brl`, and `discount_pct` as `<NA>`. Total rows after refresh must satisfy `len(df) >= 800` (with `>= 500` non-Caixa rows, compensating for the Dec 2026 `Lista_imoveis_RN.csv` having 304 valid Caixa rows).
- **Backwards-compatible CLI & benchmark surface:** `uv run python data/scrape_real_properties.py --mode combined --caixa-file data/Lista_imoveis_RN.csv --agencies-csv data/agencies_snapshot.csv --output data/real_properties.csv` must keep working unchanged. Do not modify `mcp_server/server.py`, `src/agents/`, `src/judge.py`, or `src/questions.py`.
- **Quality gates after every task:** `uv run ruff check .` (`line-length = 100`), `uv run pyright` on touched files, and `uv run pytest -m "not live_judge"` must pass.

## Review Focus

1. **Duplicate responsive badges inside one HTML card** (e.g., mobile + desktop DOM inside the same `<article>` repeating `"3 Quartos 3 Suítes 1 Banheiro ... 3 Quartos 3 Suítes 1 Banheiro"`): must compute `bathrooms == 4`, never `8` from naive `re.findall` summing across repeated blocks (pinned in Task 1).
2. **Prose already stating total bathrooms vs. bedroom-qualified suites** (`"4 banheiros (sendo 3 suítes)"` or `"4 banheiros no total, sendo 3 suítes"` vs. `"3 quartos (sendo 3 suítes) e 1 banheiro"`): both must produce `bathrooms == 4`, never double-counting `4 + 3 = 7` when `sendo N suítes` / `no total` modifies `banheiros` (pinned in Task 1).
3. **Icon-only HTML cards & `"0 suítes"` badges** (`<li title="Suítes">3</li><li title="Banheiros">1</li>` where visible `get_text()` is `"120 m² 3 1"`, and cards printing `"2 Quartos 0 Suítes"` with no bathroom badge): icon cards must recover `"3 suítes"` + `"1 banheiros"` -> `bathrooms == 4`, while `"2 Quartos 0 Suítes"` without any bathroom token must return `bathrooms is None` instead of `0` (pinned in Task 1).
4. **Out-of-state listings without `"- UF"` suffix on multi-city portals or sitemaps** (e.g., `/imovel/casa-pirassununga-3-quartos` or `/imovel/apartamento-joao-pessoa-80m2`): when `strict_rn=True`, `detect_city_and_neighborhood` must return `city == ""` rather than defaulting to `"Natal"`, and `_invalid_reason` must discard the row (pinned in Task 2 and Task 4).
5. **Gzipped (`.xml.gz`), namespaced, malformed, or rental-heavy XML sitemaps** (`sitemap_index.xml` pointing to `.xml.gz` files with `/alugar/`, `/locacao/`, `/blog/`, `robots.txt` disallowed paths, and broken XML bytes): `fetch_sitemap_listing_urls` must decompress gzip, ignore namespaces, skip corrupt XML without raising, filter strictly to allowed sale-detail URLs, and cap per domain (pinned in Task 3).

## File Structure

| File | Responsibility |
|---|---|
| `data/scraping/__init__.py` | Package marker and public re-exports for `data.scraping` |
| `data/scraping/metrics.py` | Pure price, property-type, suite-aware room/bathroom counting, metric extraction, and icon-attribute HTML card text annotation |
| `data/scraping/locations.py` | RN municipality & neighborhood dictionaries, Caixa city normalization, foreign-state detection, and `strict_rn` location resolution |
| `data/scraping/pagination_and_sitemaps.py` | Adaptive next-page HTML discovery and `robots.txt`-aware XML/gzip sitemap sale-listing URL harvester |
| `data/scraping/registry.py` | `AgencySiteSpec` dataclass, expanded curated `RN_AGENCY_REGISTRY` (16 RN agencies/portals across `apartamento`, `casa`, `terreno`), `DOMAIN_CONFIGS`, and URL builder helpers |
| `data/scrape_real_properties.py` | Orchestrator & CLI (`CaixaScraper`, upgraded `AgencyScraper` with `parse_detail_page`, sitemap harvesting, and bathroom enrichment, deduplication, `--save-agencies-snapshot`) |
| `data/discover_rn_agencies.py` | Standalone CLI to discover & probe candidate RN agency domains (cards, JSON-LD, sitemaps, `robots.txt`) and emit `--urls-file` lists |
| `tests/test_scraping_metrics.py` | Unit tests for Tasks 1 and 2 (suites + bathrooms math, icon cards, RN geography & `strict_rn` filtering) |
| `tests/test_scraping_agency.py` | Offline mocked unit tests for Tasks 3, 4, and 5 (pagination, sitemaps, detail-page parsing, bathroom enrichment, registry, discovery prober) |
| `src/export_site.py` & `tests/test_export_site.py` | Backend test compatibility (`r\d{3,4}` ID regex, `--only-referencia` flag, dynamic first-row check) so catalog refresh never touches `docs/` |

---

### Task 1: Suite-Aware Bathroom Counting & Annotated Card Text (`data/scraping/metrics.py`)

**Files:**
- Create: `data/scraping/__init__.py`
- Create: `data/scraping/metrics.py`
- Modify: `data/scrape_real_properties.py:204-435`
- Test: `tests/test_scraping_metrics.py`

**Interfaces:**
- Consumes: `bs4.Tag`, `pandas.isna`
- Produces (in `data/scraping/metrics.py` and re-exported from `data/scrape_real_properties.py`):
  - `parse_brl_number(text: str | float | int | None) -> float | None`
  - `normalize_prop_type(text: str) -> str | None`
  - `is_terreno_url(page_url: str) -> bool`
  - `resolve_prop_type(card_text: str, context: str, page_url: str, default: str = "apartamento") -> str`
  - `extract_room_counts(text: str, prop_type: str | None = None) -> dict[str, int | None]` -> keys `{"bedrooms", "suites", "bathrooms", "garage_spots"}`
  - `extract_metrics_from_text(text: str, prop_type: str | None = None) -> dict[str, Any]` -> keys `{"area_m2", "bedrooms", "suites", "bathrooms", "garage_spots"}`
  - `extract_annotated_card_text(root: Tag) -> str`

- [ ] **Step 1: Write the failing unit tests in `tests/test_scraping_metrics.py`**

```python
from bs4 import BeautifulSoup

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
        "Apartamento, 236.22 de área privativa, 3 qto(s), a.serv, WC, WC Emp, 2 lavabo(s), 3 vaga(s) de garagem."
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
    assert card is not None
    annotated = extract_annotated_card_text(card)
    m = extract_metrics_from_text(annotated, prop_type="casa")
    assert m["area_m2"] == 220.0
    assert m["bedrooms"] == 4
    assert m["suites"] == 3
    assert m["bathrooms"] == 4
    assert m["garage_spots"] == 2
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_scraping_metrics.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'data.scraping'`

- [ ] **Step 3: Implement `data/scraping/metrics.py` and re-export in `data/scrape_real_properties.py`**

Move `parse_brl_number`, `normalize_prop_type`, `is_terreno_url`, `resolve_prop_type`, and `extract_metrics_from_text` from `data/scrape_real_properties.py` into `data/scraping/metrics.py`, adding `extract_room_counts` and `extract_annotated_card_text`:
- In `extract_room_counts(text, prop_type=None)`:
  - Return all zeros when `prop_type == "terreno"`.
  - Strip negated phrases (`r"\bsem\s+(?:su[íi]tes?|banheiros?|lavabos?|vagas?|garagem)\b"`).
  - Extract `suites` from numbered `r"\b(\d{1,2})\s*su[íi]te(?:\(s\))?s?\b|\bsu[íi]tes?\s*[:=]\s*(\d{1,2})\b"` (first match only, avoiding duplicate card-badge summing), falling back to `1` on unnumbered `r"\b(?:com\s+|sendo\s+)?su[íi]te(?:\s+master|\s+casal|\s+revers[íi]vel)?\b"`.
  - Extract explicit `bedrooms` from `quartos?|dormit[óo]rios?|qto(?:\(s\))?s?|dorm\.?` or `\b(\d)\s*/\s*4\b` (do NOT include `suítes` in the primary bedroom pattern); combine via `max(bed_val, suites)` when both exist, or `suites` if `bed_val is None and (suites or 0) > 0`.
  - Extract `bath_val` from numbered `banheiros?(?:\s+sociais?|\s+social)?|banheiro\(s\)|wc(?:\s+social|\s+emp)?|bwc|banh?\.`, else count distinct unnumbered `WC Emp` (`+1`) and `WC` / `banheiro social` (`+1`).
  - Extract `lavabo_val` from numbered `lavabo(?:\(s\))?s?`, else `1` on standalone `\blavabo\b`.
  - Detect explicit total-bathroom prose (`r"\b\d{1,2}\s*banheiros?\s*(?:no\s+total|ao\s+todo|[,\(]?\s*(?:sendo|incluindo)\s+\d{1,2}\s*su[íi]tes?)|\btotal\s+de\s+\d{1,2}\s*banheiros?\b"` or `r"\b(?:banheiros?\s*(?:no\s+total|ao\s+todo))\b"` adjacent to count): if matched and `bath_val is not None`, `bathrooms = max(bath_val, suites or 0)`; otherwise sum `(suites if suites and suites > 0 else 0) + (bath_val or 0) + (lavabo_val or 0)`, returning `None` when no positive suite/bathroom/lavabo count was observed.
- In `extract_annotated_card_text(root: Tag) -> str`:
  - Start with `" ".join(root.get_text(" ", strip=True).split())`.
  - Inspect leaf/badge elements (`li`, `span`, `div`, `p`, `td`) whose stripped text is a bare integer `^\d{1,2}$` (or whose immediate child is a bare integer) and inspect attributes `title`, `aria-label`, `data-original-title`, `alt`, and `class` on the element, its parent, and any child `<i>`/`<img>`/`<svg>`. Map hints (`suíte`/`suite` -> `"suítes"`, `lavabo` -> `"lavabos"`, `banheiro`/`bath`/`wc`/`bwc` -> `"banheiros"`, `quarto`/`dorm`/`bed` -> `"quartos"`, `vaga`/`garag`/`car` -> `"vagas"`) and append deduplicated `"<N> <label>"` tokens.
- Re-export all moved functions in `data/scrape_real_properties.py` so existing imports keep working.

- [ ] **Step 4: Run tests and lint/typecheck**

Run: `uv run pytest tests/test_scraping_metrics.py -v && uv run ruff check data/ tests/test_scraping_metrics.py && uv run pyright data/scraping/metrics.py tests/test_scraping_metrics.py`
Expected: All PASS, 0 ruff/pyright errors.

- [ ] **Step 5: Commit**

```bash
git add data/scraping/__init__.py data/scraping/metrics.py data/scrape_real_properties.py tests/test_scraping_metrics.py
git commit -m "feat(scraping): soma suítes e lavabos na extração de banheiros e lê rótulos de ícones"
```

---

### Task 2: RN Geography Expansion & Strict Out-of-State Guard (`data/scraping/locations.py`)

**Files:**
- Create: `data/scraping/locations.py`
- Modify: `data/scrape_real_properties.py:74-203,305-366`
- Modify: `tests/test_scraping_metrics.py`

**Interfaces:**
- Consumes: `src.catalog.normalize_text`
- Produces (in `data/scraping/locations.py` and re-exported in `data/scrape_real_properties.py`):
  - `KNOWN_RN_CITIES: list[str]`
  - `KNOWN_NEIGHBORHOODS: list[str]`
  - `CAIXA_CITY_MAP: dict[str, str]`
  - `normalize_city_name(raw_city: str) -> str`
  - `detect_foreign_state(text: str) -> bool`
  - `detect_city_and_neighborhood(text: str, default_city: str = "Natal", fallbacks: Sequence[str] = (), *, strict_rn: bool = False) -> tuple[str, str]`

- [ ] **Step 1: Append failing geography & `strict_rn` tests to `tests/test_scraping_metrics.py`**

```python
from data.scraping.locations import (
    detect_city_and_neighborhood,
    detect_foreign_state,
)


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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_scraping_metrics.py -k "mossoro or strict_rn" -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'data.scraping.locations'`

- [ ] **Step 3: Implement `data/scraping/locations.py` and re-export in `data/scrape_real_properties.py`**

- Expand `KNOWN_RN_CITIES` to include: Natal, Parnamirim, Mossoró, São Gonçalo do Amarante, Macaíba, Extremoz, Nísia Floresta, São José de Mipibu, Ceará-Mirim, Tibau do Sul, Touros, Caicó, São Miguel do Gostoso, Assú, Currais Novos, Santa Cruz, Nova Cruz, Pau dos Ferros, Apodi, Areia Branca, Baraúna, Goianinha, Canguaretama, Monte Alegre, Vera Cruz, Maxaranguape, Rio do Fogo, Tibau, Caraúbas, João Câmara.
- Expand `KNOWN_NEIGHBORHOODS` with Mossoró (`Nova Betânia`, `Alto de São Manoel`, `Abolições`, `Aeroporto`, `Belo Horizonte`, `Presidente Costa e Silva`, `Sumaré`, `Santo Antônio`, `Doze Anos`, `Paredões`) and Natal/Parnamirim (`Dix-Sept Rosado`, `Bom Pastor`, `Nossa Senhora de Nazaré`, `Lagoa Azul`, `Potengi`, `Guarapes`, `Felipe Camarão`, `Mãe Luíza`, `Vida Nova`, `Passagem de Areia`, `Rosa dos Ventos`, `Cohabinal`, `Monte Castelo`, `Bela Parnamirim`, `Jardim Planalto`, `Genipabu`, `Muriú`, `Jacumã`, `Camurupim`) using accent-folded matching (`normalize_text`) so URL slugs like `nova-betania` or `sao-goncalo-do-amarante` match accented canonical names!
- In `detect_foreign_state(text)`: strip listing codes (`_CODE_IN_TEXT_RE`), then check `[-–/]\s*(?:AC|AL|...|TO)\b` OR URL path segments `/(?:ac|al|am|ap|ba|ce|df|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rj|ro|rr|rs|sc|se|sp|to)/` (case-insensitive).
- In `detect_city_and_neighborhood(..., strict_rn: bool = False)`: match accented and accent-folded `KNOWN_RN_CITIES` / `KNOWN_NEIGHBORHOODS` across `text` and `fallbacks`; if `city` is still empty, return `""` when `strict_rn=True` unless `re.search(r"(?:[-–/\s]rn\b|/rn/)", " ".join([text, *fallbacks]), re.I)` is present, otherwise return `default_city`.

- [ ] **Step 4: Run tests and lint/typecheck**

Run: `uv run pytest tests/test_scraping_metrics.py -v && uv run ruff check data/ tests/test_scraping_metrics.py && uv run pyright data/scraping/locations.py tests/test_scraping_metrics.py`
Expected: All PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add data/scraping/__init__.py data/scraping/locations.py data/scrape_real_properties.py tests/test_scraping_metrics.py
git commit -m "feat(scraping): amplia cidades/bairros do RN e bloqueia imóveis fora do estado"
```

---

### Task 3: Adaptive HTML Pagination & XML Sitemap Harvester (`data/scraping/pagination_and_sitemaps.py`)

**Files:**
- Create: `data/scraping/pagination_and_sitemaps.py`
- Test: `tests/test_scraping_agency.py`

**Interfaces:**
- Consumes: `bs4.BeautifulSoup`, stdlib `gzip`, `xml.etree.ElementTree`, `urllib.robotparser`, `urllib.parse`
- Produces:
  - `discover_next_page_url(soup: BeautifulSoup, current_url: str, next_page_num: int) -> str | None`
  - `is_sale_detail_url(url: str, allowed_host: str) -> bool`
  - `fetch_sitemap_listing_urls(base_url: str, fetch_bytes: Callable[[str], bytes | None], *, max_urls: int = 120, max_child_sitemaps: int = 8) -> list[str]`

- [ ] **Step 1: Write failing pagination & sitemap tests in `tests/test_scraping_agency.py`**

```python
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
        discover_next_page_url(empty, "https://www.pereseperes.com.br/imoveis/a-venda/casa/natal", 2)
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
    imovel_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://emobiimobiliaria.com.br/imovel/apartamento-ponta-negra-id-101</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/casa-aluguel-tirol-id-102</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/privado-id-103</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/blog/mercado-imobiliario</loc></url>
      <url><loc>https://emobiimobiliaria.com.br/imovel/casa-venda-lagoa-nova-id-104</loc></url>
      <url><loc>https://outrosite.com.br/imovel/casa-id-999</loc></url>
    </urlset>""".encode("utf-8")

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_scraping_agency.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'data.scraping.pagination_and_sitemaps'`

- [ ] **Step 3: Implement `data/scraping/pagination_and_sitemaps.py`**

- `discover_next_page_url(soup, current_url, next_page_num)`:
  1. Check `<link rel="next" href>` and `<a rel="next" href>` on the same host.
  2. Scan `<a href>` tags on the same host where either the anchor text is `str(next_page_num)` / matches `r"^(?:pr[óo]xim[ao]s?|seguinte|›|»|>)$"` (with `href` carrying `next_page_num`), or `href` matches `(?:[?&](?:pagina|page|pg|p)=|/pag(?:ina|e)[-/]){next_page_num}(?:\b|/|$)`.
  3. Fallback: if `"suzananeryimoveis.com.br"` in host, construct `f"{base.rstrip('/')}/pagina-{next_page_num}/"` (stripping trailing `/pagina-\d+/` first so step-by-step chaining never nests `/pagina-2/pagina-3/`); else replace or append `pagina={next_page_num}` on `current_url`.
- `is_sale_detail_url(url, allowed_host)`:
  - Same host (ignoring `www.`); path must match detail patterns (`/imovel/[^/]+`, `/imoveis/[^/]+/[^/]*\d+`, `/comprar/.+/\d+`, or `-id-\d+` / `/detalhe`) while rejecting `/alug`, `/locac`, `/temporada`, `/blog`, `/noticias`, `/contato`, `/sobre`, `/empresa`, `/corretor`, `/favorito`, `/login`, `/wp-`, and pagination query params.
- `fetch_sitemap_listing_urls(base_url, fetch_bytes, *, max_urls=120, max_child_sitemaps=8)`:
  - Parse `{origin}/robots.txt` if available: collect `Sitemap:` URLs and feed lines into `RobotFileParser` (check `rp.can_fetch("*", candidate_url)` when disallow rules exist). If no `Sitemap:` lines found, try `{origin}/sitemap.xml` and `{origin}/sitemap_index.xml`.
  - Decompress bytes starting with `\x1f\x8b` via `gzip.decompress`. Parse XML with `xml.etree.ElementTree.fromstring` inside `try/except (ET.ParseError, OSError, EOFError)` so broken XML logs a debug warning and returns `[]`.
  - When root local-name is `sitemapindex`, sort child `<loc>` URLs so sitemaps matching `imove|propert|listing|anuncio|produto` come first and `post|blog|page|category|author|tag` come last (skipping explicit `post-sitemap` / `category-sitemap` / `author-sitemap` when property sitemaps exist), visiting at most `max_child_sitemaps`.
  - Deduplicate valid `is_sale_detail_url` URLs allowed by `robots.txt` and stop at `max_urls`.

- [ ] **Step 4: Run tests and lint/typecheck**

Run: `uv run pytest tests/test_scraping_agency.py -v && uv run ruff check data/ tests/test_scraping_agency.py && uv run pyright data/scraping/pagination_and_sitemaps.py tests/test_scraping_agency.py`
Expected: All PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add data/scraping/pagination_and_sitemaps.py tests/test_scraping_agency.py
git commit -m "feat(scraping): paginação adaptativa por HTML e descoberta de anúncios via sitemap XML"
```

---

### Task 4: Detail-Page Full Parser, Sitemap Fallback & Bathroom Enrichment in `AgencyScraper` (`data/scrape_real_properties.py`)

**Files:**
- Modify: `data/scrape_real_properties.py:602-1460`
- Modify: `tests/test_scraping_agency.py`

**Interfaces:**
- Consumes: `extract_annotated_card_text`, `extract_metrics_from_text`, `detect_city_and_neighborhood(..., strict_rn=...)`, `discover_next_page_url`, `fetch_sitemap_listing_urls`
- Produces (on `AgencyScraper` and `scrape_real_properties` CLI):
  - `AgencyScraper(..., max_pages: int = 8, max_detail_fetches: int = 250, use_sitemaps: bool = True, max_sitemap_urls: int = 120, sitemap_fallback_threshold: int = 5, strict_rn_domains: set[str] | None = None)`
  - `AgencyScraper.parse_detail_page(self, html: str, url: str, domain: str, *, strict_rn: bool = False) -> RawProperty | None`
  - `save_agencies_snapshot(items: list[RawProperty], snapshot_path: str | Path) -> int`
  - CLI flags: `--max-pages` (default `8`), `--max-detail-fetches` (default `250`), `--use-sitemaps` / `--no-sitemaps` (default `True`), `--max-sitemap-urls` (default `120`), `--save-agencies-snapshot PATH`

- [ ] **Step 1: Append failing `AgencyScraper` detail-parser, sitemap-fallback & bathroom-enrichment tests to `tests/test_scraping_agency.py`**

```python
from pathlib import Path
from unittest.mock import MagicMock

import pandas as pd

from data.scrape_real_properties import AgencyScraper, RawProperty, sanitize_items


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
        <meta name="description" content="Apartamento 105 m², 3 quartos sendo 3 suítes, 1 banheiro social, 2 vagas por R$ 680.000,00." />
      </head>
      <body><h1>Apartamento em Capim Macio</h1><div>R$ 680.000,00</div></body>
    </html>
    """
    pages = {
        "https://emobiimobiliaria.com.br/": _mock_resp("<html><body><div id='app'></div></body></html>"),
        "https://emobiimobiliaria.com.br/robots.txt": _mock_resp("User-agent: *\nAllow: /\n"),
        "https://emobiimobiliaria.com.br/sitemap.xml": _mock_resp(sitemap_xml),
        "https://emobiimobiliaria.com.br/imovel/apartamento-capim-macio-natal-id-77": _mock_resp(detail_html),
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
      <meta property="og:description" content="79m², 3 quartos, 2 suítes, 1 banheiro social, 2 vagas." />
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_scraping_agency.py -k "sitemap_fallback or missing_bathrooms or empty_city" -v`
Expected: FAIL (`TypeError: AgencyScraper.__init__() got an unexpected keyword argument 'use_sitemaps'`)

- [ ] **Step 3: Upgrade `AgencyScraper`, `_invalid_reason`, and CLI in `data/scrape_real_properties.py`**

- In `_parse_card`: replace `card.get_text(" ", strip=True)` metric input with `annotated = extract_annotated_card_text(card)` (still checking `len(raw_text)` bounds on visible text, and passing `f"{annotated} {link_path}"` to `extract_metrics_from_text`). Pass `strict_rn=(domain in self.strict_rn_domains)` to `detect_city_and_neighborhood`.
- In `_detail_text(html)`: keep `<title>`, `meta[name=description]`, `meta[property=og:title]`, `meta[property=og:description]`, and `<h1>`, AND append `extract_annotated_card_text` from the main detail spec container (excluding containers matching `relacionad|semelhant|outros-imoveis|recomendad` so related-listing carousels never leak metrics!).
- Add `parse_detail_page(self, html: str, url: str, domain: str, *, strict_rn: bool = False) -> RawProperty | None`:
  1. Try `_extract_json_ld(soup, domain, url)` first; if it yields a valid `RawProperty` whose URL matches `url`, enrich any missing metrics from `_detail_text(html)` and return it.
  2. Otherwise extract text via `_detail_text(html)` + price elements (rejecting `/mês`, `aluguel`, `locação`, `_SOLD_RE`, `detect_foreign_state`), extract sale price in `[25_000, 15_000_000]`, `ptype = resolve_prop_type(...)` (reject `"comercial"`), `city, nb = detect_city_and_neighborhood(..., fallbacks=[urlparse(url).path], strict_rn=strict_rn)`, `metrics = extract_metrics_from_text(...)`, external code from text/URL, and return `RawProperty`.
- Replace fixed `for page_url in self._paginated_urls(base_url):` in `AgencyScraper.run()` with an adaptive loop `page_num = 1 .. self.max_pages` using `discover_next_page_url(soup, current_url, page_num + 1)` (tracking visited page URLs per base URL so loops stop immediately).
- After scraping all catalog seed URLs for a `domain`, if `self.use_sitemaps` is enabled and the domain yielded fewer than `self.sitemap_fallback_threshold` items (or the domain is configured for sitemap harvest), call `fetch_sitemap_listing_urls(f"https://{domain}/", fetch_bytes, max_urls=self.max_sitemap_urls)`, skip already-seen detail URLs, and parse each detail page via `parse_detail_page(..., strict_rn=True)` with `time.sleep(self.delay_s)`.
- In `enrich_missing_metrics`: target items where `it.url and it.url not in self._catalog_urls` AND (`it.area_m2 is None` OR (`it.prop_type in ("casa", "apartamento")` and `it.bathrooms is None`)). Prioritize `it.area_m2 is None` first so area coverage never regresses if `max_detail_fetches` is reached.
- In `_invalid_reason(item)`: reject `not item.city or not item.city.strip()` with `"cidade do RN não identificada"`.
- Add `save_agencies_snapshot(items: list[RawProperty], snapshot_path: str | Path) -> int` (atomically saving sanitized, deduplicated non-Caixa rows) and CLI options `--use-sitemaps` / `--no-sitemaps`, `--max-sitemap-urls`, `--save-agencies-snapshot`, updating `--max-pages` default to `8` and `--max-detail-fetches` default to `250`.

- [ ] **Step 4: Run tests and lint/typecheck**

Run: `uv run pytest tests/test_scraping_metrics.py tests/test_scraping_agency.py -v && uv run ruff check data/ tests/ && uv run pyright data/scrape_real_properties.py tests/test_scraping_agency.py`
Expected: All PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add data/scrape_real_properties.py tests/test_scraping_agency.py
git commit -m "feat(scraping): parser de página de detalhe, fallback por sitemap e enriquecimento de banheiros"
```

---

### Task 5: Expanded Curated RN Agency Registry & Automated Site Discovery CLI (`data/scraping/registry.py`, `data/discover_rn_agencies.py`)

**Files:**
- Create: `data/scraping/registry.py`
- Create: `data/discover_rn_agencies.py`
- Modify: `data/scrape_real_properties.py:41-62,136-145,1154-1158`
- Modify: `tests/test_scraping_agency.py`

**Interfaces:**
- Consumes: `AgencyScraper`, `fetch_sitemap_listing_urls`
- Produces:
  - In `data/scraping/registry.py`:
    - `AgencySiteSpec(domain: str, seed_urls: tuple[str, ...], default_city: str = "Natal", strict_rn: bool = False, force_sitemap: bool = False, is_aggregator: bool = False)`
    - `RN_AGENCY_REGISTRY: tuple[AgencySiteSpec, ...]`
    - `DOMAIN_CONFIGS: dict[str, dict[str, str]]`
    - `build_default_agency_urls() -> list[str]`
    - `get_site_spec(url_or_domain: str) -> AgencySiteSpec | None`
  - In `data/discover_rn_agencies.py`:
    - `ProbeReport(domain: str, status: str, card_count: int, sitemap_url_count: int, valid_rn_sample: int, recommended_urls: list[str])`
    - `probe_agency_domain(domain_or_url: str, *, fetch_fn: Callable[[str], tuple[str, requests.Response | None]] | None = None, sample_detail_limit: int = 3) -> ProbeReport`
    - `extract_candidate_domains_from_search_html(html: str) -> list[str]`
    - CLI `uv run python data/discover_rn_agencies.py [--domains DOMAIN ...] [--domains-file FILE] [--discover-web] [--output-urls FILE]`

- [ ] **Step 1: Append failing registry & discovery-prober tests to `tests/test_scraping_agency.py`**

```python
from data.discover_rn_agencies import (
    extract_candidate_domains_from_search_html,
    probe_agency_domain,
)
from data.scraping.registry import (
    RN_AGENCY_REGISTRY,
    build_default_agency_urls,
    get_site_spec,
)


def test_rn_agency_registry_covers_all_residential_types_and_cities() -> None:
    urls = build_default_agency_urls()
    domains = {spec.domain for spec in RN_AGENCY_REGISTRY}
    # Existing 8 + newly added Natal/Parnamirim/Mossoró agencies
    assert len(domains) >= 14
    assert {"pereseperes.com.br", "gilmaramaralimoveis.com.br", "dnnegociosimobiliarios.com.br"} <= domains
    assert {"barettaimoveis.com.br", "paivaefernandes.com.br", "caiofernandes.com.br", "nlimoveis.com.br"} <= domains

    # Previously terreno-only agencies now query apartamento and casa too
    for dom in ("gilmaramaralimoveis.com.br", "dnnegociosimobiliarios.com.br", "marizaldaimoveis.com.br"):
        spec = get_site_spec(dom)
        assert spec is not None
        joined = " ".join(spec.seed_urls)
        assert "apartamento" in joined and "casa" in joined and "terreno" in joined

    # Aggregator portal.kenlo.com.br is marked strict_rn + is_aggregator and city-scoped
    kenlo = get_site_spec("portal.kenlo.com.br")
    assert kenlo is not None and kenlo.strict_rn is True and kenlo.is_aggregator is True
    assert all(any(c in u for c in ("natal", "parnamirim", "mossoro", "macaiba", "extremoz", "sao-goncalo")) for u in kenlo.seed_urls)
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
        "https://novaimobiliariarn.com.br/robots.txt": ("ok", _mock_resp("User-agent: *\nAllow: /\n")),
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_scraping_agency.py -k "registry or probe_agency" -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'data.scraping.registry'`

- [ ] **Step 3: Implement `data/scraping/registry.py`, `data/discover_rn_agencies.py`, and wire into `data/scrape_real_properties.py`**

- In `data/scraping/registry.py`, populate `RN_AGENCY_REGISTRY` with 16 RN specs:
  1. `pereseperes.com.br`: `/imoveis/a-venda/apartamento/natal`, `/imoveis/a-venda/casa/natal`, `/imoveis/a-venda/terreno/natal`, `/imoveis/a-venda/apartamento/parnamirim`, `/imoveis/a-venda/casa/parnamirim`, `/imoveis/a-venda/terreno/parnamirim`
  2. `gilmaramaralimoveis.com.br`: `/imoveis/a-venda/apartamento`, `/imoveis/a-venda/casa`, `/imoveis/a-venda/terreno`
  3. `dnnegociosimobiliarios.com.br`: `/imoveis/a-venda/apartamento`, `/imoveis/a-venda/casa`, `/imoveis/a-venda/terreno`
  4. `marizaldaimoveis.com.br`: `/imoveis/a-venda/apartamento/parnamirim`, `/imoveis/a-venda/casa/parnamirim`, `/imoveis/a-venda/terreno/parnamirim`, `/imoveis/a-venda/apartamento/natal`, `/imoveis/a-venda/casa/natal`
  5. `barettaimoveis.com.br` (`default_city="Mossoró"`): `/imoveis/a-venda/apartamento/mossoro`, `/imoveis/a-venda/casa/mossoro`, `/imoveis/a-venda/terreno/mossoro`
  6. `paivaefernandes.com.br` (`default_city="Parnamirim"`): `/imoveis/a-venda/apartamento`, `/imoveis/a-venda/casa`, `/imoveis/a-venda/terreno`
  7. `portal.kenlo.com.br` (`strict_rn=True, is_aggregator=True`): `/imoveis/a-venda/{apartamento,casa,terreno}/{natal,parnamirim,mossoro}` plus `/imoveis/a-venda/casa/sao-goncalo-do-amarante`, `/imoveis/a-venda/terreno/macaiba`, `/imoveis/a-venda/casa/extremoz`
  8. `ibeda.com.br`: `/imoveis/a-venda/natal-rn`, `/imoveis/a-venda/parnamirim-rn`, `/terreno-lote-em-condominio/a-venda/natal-rn`, `/terreno-lote-em-condominio/a-venda/parnamirim-rn`
  9. `suzananeryimoveis.com.br`: `/comprar/rn/natal/`, `/comprar/rn/parnamirim/`, `/comprar/rn/nisia-floresta/centro/terreno/`, `/comprar/parnamirim/centro/terreno`
  10. `imoveispontanegra.com.br` (`force_sitemap=True`): `https://www.imoveispontanegra.com.br/`
  11. `emobiimobiliaria.com.br` (`force_sitemap=True`): `https://emobiimobiliaria.com.br/`
  12. `caiofernandes.com.br` (`force_sitemap=True, strict_rn=True`): `https://www.caiofernandes.com.br/`
  13. `aliancaimobiliaria.com.br` (`force_sitemap=True, strict_rn=True`): `https://www.aliancaimobiliaria.com.br/`
  14. `nlimoveis.com.br` (`force_sitemap=True, strict_rn=True`): `https://www.nlimoveis.com.br/`
  15. `habitacionalonline.com.br` (`force_sitemap=True, strict_rn=True`): `https://www.habitacionalonline.com.br/`
  16. `portalimobiliaria.net.br` (`force_sitemap=True, strict_rn=True`): `https://www.portalimobiliaria.net.br/`
- Wire `DEFAULT_AGENCY_URLS = build_default_agency_urls()`, `AGGREGATOR_SOURCES`, `default_city`, `strict_rn`, and `force_sitemap` per domain into `AgencyScraper` in `data/scrape_real_properties.py`.
- Implement `data/discover_rn_agencies.py`:
  - `SKIP_PORTALS` excludes national anti-bot portals & social media (`zapimoveis`, `vivareal`, `olx`, `imovelweb`, `quintoandar`, `chavesnamao`, `loft.com.br`, `facebook`, `instagram`, `youtube`, `google`, `gov.br`, `wikipedia`) and already-registered domains.
  - `probe_agency_domain`: tests standard catalog paths (`/`, `/imoveis/a-venda`, `/comprar`, `/imoveis/venda`) + `fetch_sitemap_listing_urls` + up to `sample_detail_limit` detail pages using `AgencyScraper` (`strict_rn=True`), never bypassing HTTP `401`/`403`, and returns a `ProbeReport`.
  - CLI prints a summary table and, when `--output-urls PATH` is given, writes productive URLs one per line for `scrape_real_properties.py --urls-file PATH`.

- [ ] **Step 4: Run tests and lint/typecheck**

Run: `uv run pytest tests/test_scraping_metrics.py tests/test_scraping_agency.py -v && uv run ruff check data/ tests/ && uv run pyright data/scraping/registry.py data/discover_rn_agencies.py data/scrape_real_properties.py tests/test_scraping_agency.py`
Expected: All PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add data/scraping/registry.py data/discover_rn_agencies.py data/scrape_real_properties.py tests/test_scraping_agency.py
git commit -m "feat(scraping): expande registro de imobiliárias do RN e cria CLI de descoberta de sites"
```

---

### Task 6: Backend Test Compatibility (Zero `docs/` Edits) & Live Catalog Refresh

**Files:**
- Modify: `src/export_site.py:316-320,421-434`
- Modify: `tests/test_export_site.py:13-24,38-42`
- Modify (generated data): `data/agencies_snapshot.csv`, `data/real_properties.csv`, `data/geocode_queries.json`, `data/geocode_cache.csv`, `tests/js/referencia.json`

**Interfaces:**
- Consumes: `data/scrape_real_properties.py`, `data/geocode_properties.py`, `src.export_site.montar_referencia`
- Produces:
  - `python -m src.export_site --only-referencia` (writes ONLY `tests/js/referencia.json`, leaving `docs/` untouched)
  - Refreshed `data/agencies_snapshot.csv` and `data/real_properties.csv` (`>= 800` unique valid RN rows, `>= 500` non-Caixa rows, suite-inclusive `bathrooms`), synced `data/geocode_cache.csv`, and synced `tests/js/referencia.json`

- [ ] **Step 1: Update `src/export_site.py` and `tests/test_export_site.py` for 4-digit IDs (`r1000+`), dynamic `r001` checks, and `--only-referencia`**

- In `src/export_site.py`:
  - Change `re.findall(r"\br\d{3}\b", resposta)` (line 317) to `re.findall(r"\br\d{3,4}\b", resposta)`.
  - Add `argparse` in `main(argv: list[str] | None = None)` supporting `--only-referencia`: when passed, execute `_escrever_json(ARQ_REFERENCIA, montar_referencia())` and return immediately without writing `docs/data/*` or touching `docs/.nojekyll`.
- In `tests/test_export_site.py`:
  - In `test_imoveis()`: replace the hardcoded Nov-2026 `assert r001["cidade"] == "Acari" and r001["preco"] == 86098.58` with a dynamic check against `load_catalog().iloc[0]` (`first = load_catalog().iloc[0]; assert r001["cidade"] == first["city"] and r001["preco"] == round(float(first["price_brl"]), 2)`).
  - In `test_benchmark()`: change `re.fullmatch(r"r\d{3}", i)` (line 40) to `re.fullmatch(r"r\d{3,4}", i)`.
  - Add `test_only_referencia_does_not_touch_docs(tmp_path, monkeypatch)` verifying `export_site.main(["--only-referencia"])` writes `ARQ_REFERENCIA` without writing to `DIR_DADOS_SITE`.

- [ ] **Step 2: Run offline tests on `test_export_site.py` before live refresh**

Run: `uv run pytest tests/test_export_site.py -v`
Expected: PASS

- [ ] **Step 3: Execute live RN agency scrape + Caixa merge and save updated `agencies_snapshot.csv` and `real_properties.csv`**

Run (requires network access outside sandbox if sandbox blocks external HTTP):
```bash
uv run python data/scrape_real_properties.py \
  --mode combined \
  --caixa-file data/Lista_imoveis_RN.csv \
  --save-agencies-snapshot data/agencies_snapshot.csv \
  --output data/real_properties.csv
```
Expected:
- Total unique valid RN properties saved to `data/real_properties.csv`: `>= 800` (with `>= 500` non-Caixa agency properties across `apartamento`, `casa`, and `terreno`, and across Natal, Parnamirim, Mossoró, and Greater Natal).
- Offline deterministic rebuild check (`uv run python data/scrape_real_properties.py --mode combined --caixa-file data/Lista_imoveis_RN.csv --agencies-csv data/agencies_snapshot.csv --output data/real_properties.csv`) reproduces the exact same row count deterministically.

- [ ] **Step 4: Refresh backend geocode cache & JS test reference fixture WITHOUT touching `docs/`**

Run:
```bash
uv run python data/geocode_properties.py
uv run python -m src.export_site --only-referencia
git status --porcelain docs/
```
Expected:
- `data/geocode_cache.csv` updated for the new `prop_id`s (reusing `data/geocode_queries.json` cache for instant hits and geocoding only newly discovered neighborhoods/streets at 1 req/s).
- `tests/js/referencia.json` updated.
- `git status --porcelain docs/` prints **nothing** (0 lines).

- [ ] **Step 5: Run full backend verification suite**

Run:
```bash
uv run python src/questions.py
uv run ruff check .
uv run pyright data/scraping/ data/scrape_real_properties.py data/discover_rn_agencies.py src/export_site.py tests/test_scraping_metrics.py tests/test_scraping_agency.py tests/test_export_site.py
uv run pytest -m "not live_judge" -v
```
Expected:
- `src/questions.py` self-check passes all 20 dynamic PT-BR benchmark questions on the expanded catalog.
- `ruff check .` -> 0 errors.
- `pyright` -> 0 errors.
- `pytest -m "not live_judge" -v` -> 100% pass (including `test_catalog_and_mcp.py`, `test_judge_calibration.py`, `test_geocode.py`, `test_export_site.py`, `test_superficie_benchmark.py`, `test_scraping_metrics.py`, `test_scraping_agency.py`).

- [ ] **Step 6: Commit**

```bash
git add src/export_site.py tests/test_export_site.py tests/js/referencia.json data/Lista_imoveis_RN.csv data/agencies_snapshot.csv data/real_properties.csv data/geocode_queries.json data/geocode_cache.csv
git commit -m "data(catalog): atualiza catálogo real do RN com novas imobiliárias e contagem de suítes"
```
