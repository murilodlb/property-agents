import json
from pathlib import Path

import pytest

from tools.track_usage import (
    CATEGORIAS,
    agregar,
    carregar_precos,
    main,
    montar_json,
    projeto_padrao,
    renderizar,
)

# Dinheiro: as somas passam por float; 1e-9 dólar é muito menor que qualquer valor exibido.
TOL = 1e-9

PRECOS = {
    "fonte": "https://exemplo.invalid/precos",
    "consultado_em": "2026-12-09",
    "moeda": "USD",
    "unidade": "por milhão de tokens",
    "modelos": {
        "grande": {
            "entrada": 4,
            "cache_escrita_5m": 5,
            "cache_escrita_1h": 8,
            "cache_leitura": 0.2,
            "saida": 20,
        },
        "pequeno": {
            "entrada": 0.1,
            "cache_escrita_5m": 0.125,
            "cache_escrita_1h": 0.2,
            "cache_leitura": 0.01,
            "saida": 0.5,
            "faixa_longa": {
                "prompt_acima_de": 100_000,
                "entrada": 0.5,
                "cache_escrita_5m": 0.625,
                "cache_escrita_1h": 1,
                "cache_leitura": 0.05,
                "saida": 2.5,
            },
        },
    },
}


def _linha(**kw):
    return json.dumps(kw)


def _uso(entrada=0, saida=0, leitura=0, e5m=None, e1h=None, escrita=None):
    """Bloco ``usage`` sintético; sem ``e5m``/``e1h`` não há o detalhamento ``cache_creation``."""
    uso = {
        "input_tokens": entrada,
        "output_tokens": saida,
        "cache_read_input_tokens": leitura,
        "cache_creation_input_tokens": escrita if escrita is not None else (e5m or 0) + (e1h or 0),
    }
    if e5m is not None or e1h is not None:
        uso["cache_creation"] = {
            "ephemeral_5m_input_tokens": e5m or 0,
            "ephemeral_1h_input_tokens": e1h or 0,
        }
    return uso


def _msg(mid, modelo, uso, conteudo=None, ts="2026-12-09T10:00:00.000Z"):
    return _linha(
        type="assistant",
        timestamp=ts,
        message={"id": mid, "model": modelo, "usage": uso, "content": conteudo or []},
    )


def _arquivo(tmp_path: Path, nome: str, linhas: list[str]) -> Path:
    f = tmp_path / nome
    f.write_text("\n".join(linhas), encoding="utf-8")
    return f


def test_agrega_sem_contar_id_duplicado(tmp_path: Path) -> None:
    uso = _uso(entrada=10, saida=5, leitura=1000, e5m=100)
    uso_final = {**uso, "output_tokens": 50}
    agente = {"type": "tool_use", "name": "Agent", "input": {}}
    f = _arquivo(
        tmp_path,
        "s.jsonl",
        [
            _msg("m1", "grande", uso),
            _msg("m1", "grande", uso_final, [agente]),
            _msg("m2", "grande", uso),
            _linha(type="system", subtype="compact_boundary"),
            _linha(type="user", isCompactSummary=True, message={}),
            "linha quebrada",
        ],
    )
    r = agregar([f], PRECOS)
    m = r["por_modelo"]["grande"]
    assert m["requisicoes"] == 2
    assert m["entrada"] == 20 and m["saida"] == 55
    assert m["cache_escrita_5m"] == 200 and m["cache_escrita_1h"] == 0
    assert m["cache_leitura"] == 2000
    # A versão final da mensagem duplicada é a que conta (saída 50, não 5).
    esperado = (20 * 4 + 55 * 20 + 200 * 5 + 2000 * 0.2) / 1e6
    assert m["custo"]["total"] == pytest.approx(esperado, abs=TOL)
    assert r["chamadas_subagente"] == 1
    assert r["compactacoes"] == 1  # boundary e resumo adjacentes contam como um evento


def test_custo_de_cada_categoria(tmp_path: Path) -> None:
    uso = _uso(entrada=1_000_000, saida=2_000_000, leitura=3_000_000, e5m=4_000_000, e1h=5_000_000)
    r = agregar([_arquivo(tmp_path, "a.jsonl", [_msg("m1", "grande", uso)])], PRECOS)
    custo = r["por_modelo"]["grande"]["custo"]
    esperado = {
        "entrada": 4.0,
        "saida": 40.0,
        "cache_leitura": 0.6,
        "cache_escrita_5m": 20.0,
        "cache_escrita_1h": 40.0,
    }
    for cat, valor in esperado.items():
        assert custo[cat] == pytest.approx(valor, abs=TOL), cat
    assert custo["total"] == pytest.approx(104.6, abs=TOL)
    assert set(custo) == {*CATEGORIAS, "total"}
    assert r["totais"]["custo"]["total"] == pytest.approx(104.6, abs=TOL)
    assert r["totais"]["tokens"] == 15_000_000


def test_cache_5min_e_1h_e_sem_detalhe(tmp_path: Path) -> None:
    linhas = [
        _msg("m1", "grande", _uso(e5m=1_000_000)),
        _msg("m2", "grande", _uso(e1h=1_000_000)),
        # Só o total: conta como 5 min e é registrado.
        _msg("m3", "grande", _uso(escrita=1_000_000)),
    ]
    r = agregar([_arquivo(tmp_path, "a.jsonl", linhas)], PRECOS)
    m = r["por_modelo"]["grande"]
    assert m["cache_escrita_5m"] == 2_000_000 and m["cache_escrita_1h"] == 1_000_000
    assert m["requisicoes_cache_sem_detalhe"] == 1
    assert r["totais"]["requisicoes_cache_sem_detalhe"] == 1
    assert m["custo"]["cache_escrita_5m"] == pytest.approx(10.0, abs=TOL)
    assert m["custo"]["cache_escrita_1h"] == pytest.approx(8.0, abs=TOL)


def test_faixa_longa_por_requisicao_no_limite(tmp_path: Path) -> None:
    # Prompt = entrada + leitura + escrita de cache.
    # 100 000 fica na faixa normal; 100 001, na longa.
    no_limite = _uso(entrada=40_000, leitura=50_000, e5m=5_000, e1h=5_000, saida=1_000)
    acima = _uso(entrada=40_001, leitura=50_000, e5m=5_000, e1h=5_000, saida=1_000)
    f1 = _arquivo(tmp_path, "a.jsonl", [_msg("m1", "pequeno", no_limite)])
    f2 = _arquivo(tmp_path, "b.jsonl", [_msg("m2", "pequeno", acima)])
    normal = (40_000 * 0.1 + 50_000 * 0.01 + 5_000 * 0.125 + 5_000 * 0.2 + 1_000 * 0.5) / 1e6
    longa = (40_001 * 0.5 + 50_000 * 0.05 + 5_000 * 0.625 + 5_000 * 1 + 1_000 * 2.5) / 1e6
    r1 = agregar([f1], PRECOS)["por_modelo"]["pequeno"]
    r2 = agregar([f2], PRECOS)["por_modelo"]["pequeno"]
    assert r1["custo"]["total"] == pytest.approx(normal, abs=TOL)
    assert r1["requisicoes_faixa_longa"] == 0
    assert r2["custo"]["total"] == pytest.approx(longa, abs=TOL)
    assert r2["requisicoes_faixa_longa"] == 1
    # Juntas: cada requisição paga a sua faixa.
    r = agregar([f1, f2], PRECOS)["por_modelo"]["pequeno"]
    assert r["custo"]["total"] == pytest.approx(normal + longa, abs=TOL)


def test_modelo_sem_preco_fica_com_custo_nulo(tmp_path: Path) -> None:
    linhas = [
        _msg("m1", "grande", _uso(entrada=1_000_000)),
        _msg("m2", "misterioso", _uso(entrada=1_000_000)),
    ]
    r = agregar([_arquivo(tmp_path, "a.jsonl", linhas)], PRECOS)
    assert r["por_modelo"]["misterioso"]["custo"] is None
    assert r["por_modelo"]["misterioso"]["entrada"] == 1_000_000
    assert r["modelos_sem_preco"] == ["misterioso"]
    # O total soma só os modelos com preço; os tokens contam todos.
    assert r["totais"]["custo"]["total"] == pytest.approx(4.0, abs=TOL)
    assert r["totais"]["entrada"] == 2_000_000
    assert "misterioso" in renderizar(r, PRECOS)


def test_periodo_e_numero_de_transcricoes(tmp_path: Path) -> None:
    a = _arquivo(
        tmp_path,
        "a.jsonl",
        [
            _linha(type="user", timestamp="2026-12-09T12:00:00.000Z", message={}),
            _msg("m1", "grande", _uso(entrada=1), ts="2026-12-09T09:00:00.000Z"),
        ],
    )
    b = _arquivo(
        tmp_path, "b.jsonl", [_msg("m2", "grande", _uso(entrada=1), ts="2026-12-10T01:00:00Z")]
    )
    r = agregar([a, b], PRECOS)
    assert r["transcricoes"] == 2
    assert r["periodo"] == {"inicio": "2026-12-09T09:00:00Z", "fim": "2026-12-10T01:00:00Z"}


def test_compactacao_no_fim_de_um_arquivo_nao_esconde_a_do_proximo(tmp_path: Path) -> None:
    a = _arquivo(tmp_path, "a.jsonl", [_linha(type="system", subtype="compact_boundary")])
    b = _arquivo(tmp_path, "b.jsonl", [_linha(type="system", subtype="compact_boundary")])
    assert agregar([a, b], PRECOS)["compactacoes"] == 2


def test_markdown_tem_custo_e_observacoes(tmp_path: Path) -> None:
    f = _arquivo(tmp_path, "a.jsonl", [_msg("m1", "grande", _uso(entrada=1_000_000))])
    texto = renderizar(agregar([f], PRECOS), PRECOS)
    assert "US$ 4.00" in texto
    assert "preço de tabela" in texto and "assinatura" in texto
    assert PRECOS["fonte"] in texto and "2026-12-09" in texto


def test_json_do_site_sem_dados_pessoais(tmp_path: Path) -> None:
    pasta = tmp_path / "Users" / "fulano" / "projeto-secreto"
    pasta.mkdir(parents=True)
    f = _arquivo(
        pasta,
        "sessao-1234.jsonl",
        [
            _linha(
                type="user",
                timestamp="2026-12-09T09:00:00Z",
                cwd="/Users/fulano/projeto-secreto",
                sessionId="sessao-1234",
                message={"content": "meu e-mail é fulano@exemplo.com"},
            ),
            _msg("msg_abc", "grande", _uso(entrada=10, saida=3), [{"type": "text", "text": "oi"}]),
        ],
    )
    dados = montar_json(agregar([f], PRECOS), PRECOS, "2026-12-09T22:00:00Z")
    texto = json.dumps(dados, ensure_ascii=False)
    for proibido in ("/Users/", "@", "projeto-secreto", "fulano", "sessao-1234", "msg_abc", 'oi"'):
        assert proibido not in texto, proibido
    assert dados["gerado_em"] == "2026-12-09T22:00:00Z"
    assert dados["fonte"] == PRECOS["fonte"] and dados["consultado_em"] == "2026-12-09"
    assert dados["precos"] == PRECOS["modelos"]
    assert dados["observacoes"] and any("preço de tabela" in o for o in dados["observacoes"])
    assert dados["por_modelo"]["grande"]["requisicoes"] == 1


def test_main_grava_markdown_e_json(tmp_path: Path, monkeypatch) -> None:
    proj = tmp_path / "proj"
    proj.mkdir()
    _arquivo(proj, "a.jsonl", [_msg("m1", "grande", _uso(entrada=1_000_000))])
    precos = tmp_path / "precos.json"
    precos.write_text(json.dumps(PRECOS), encoding="utf-8")
    md, js = tmp_path / "out" / "u.md", tmp_path / "out" / "c.json"
    monkeypatch.setattr(
        "sys.argv",
        [
            "x",
            "--projeto",
            str(proj),
            "--precos",
            str(precos),
            "--saida",
            str(md),
            "--saida-json",
            str(js),
        ],
    )
    main()
    dados = json.loads(js.read_text(encoding="utf-8"))
    assert dados["totais"]["custo"]["total"] == pytest.approx(4.0, abs=TOL)
    assert "US$" in md.read_text(encoding="utf-8")
    assert carregar_precos(precos) == PRECOS


def test_arquivo_de_precos_versionado() -> None:
    p = carregar_precos(Path(__file__).parents[1] / "tools" / "precos_modelos.json")
    assert p["consultado_em"] == "2026-12-09" and p["moeda"] == "USD"
    assert p["fonte"].startswith("https://platform.claude.com/")
    for modelo in ("claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"):
        assert set(CATEGORIAS) <= set(p["modelos"][modelo]), modelo
    assert p["modelos"]["claude-haiku-5-5"]["faixa_longa"]["prompt_acima_de"] == 100_000


def test_projeto_padrao_deriva_do_cwd(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    alvo = tmp_path / "Meu Projeto" / "a_b.c"
    alvo.mkdir(parents=True)
    esperado = "-" + str(alvo.resolve()).lstrip("/").replace("/", "-")
    esperado = "".join(c if c.isalnum() or c == "-" else "-" for c in esperado)
    assert projeto_padrao(alvo) == tmp_path / ".claude" / "projects" / esperado
    assert projeto_padrao(alvo).name.endswith("Meu-Projeto-a-b-c")
