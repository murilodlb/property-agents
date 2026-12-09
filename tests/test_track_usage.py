import json
from pathlib import Path

from tools.track_usage import agregar, projeto_padrao, renderizar


def _linha(**kw):
    return json.dumps(kw)


def test_agrega_sem_contar_id_duplicado(tmp_path: Path) -> None:
    uso = {
        "input_tokens": 10,
        "output_tokens": 5,
        "cache_creation_input_tokens": 100,
        "cache_read_input_tokens": 1000,
    }
    uso_final = {**uso, "output_tokens": 50}
    agente = {"type": "tool_use", "name": "Agent", "input": {}}
    f = tmp_path / "s.jsonl"
    f.write_text(
        "\n".join(
            [
                _linha(
                    type="assistant",
                    message={"id": "m1", "model": "x", "usage": uso, "content": []},
                ),
                _linha(
                    type="assistant",
                    message={"id": "m1", "model": "x", "usage": uso_final, "content": [agente]},
                ),
                _linha(
                    type="assistant",
                    message={"id": "m2", "model": "x", "usage": uso, "content": []},
                ),
                _linha(type="system", subtype="compact_boundary"),
                _linha(type="user", isCompactSummary=True, message={}),
                "linha quebrada",
            ]
        )
    )
    r = agregar([f])
    m = r["por_modelo"]["x"]
    assert m["requisicoes"] == 2
    assert m["entrada"] == 20 and m["saida"] == 55
    assert m["cache_escrita"] == 200 and m["cache_leitura"] == 2000
    assert r["chamadas_subagente"] == 1
    assert r["compactacoes"] == 1  # boundary e resumo adjacentes contam como um evento
    texto = renderizar(r, precos=None)
    assert "55" in texto and "Compactações" in texto and "US$" not in texto
    assert "US$" in renderizar(
        r, precos={"entrada": 1, "saida": 1, "cache_escrita": 1, "cache_leitura": 1}
    )


def test_compactacao_no_fim_de_um_arquivo_nao_esconde_a_do_proximo(tmp_path: Path) -> None:
    a = tmp_path / "a.jsonl"
    b = tmp_path / "b.jsonl"
    a.write_text(_linha(type="system", subtype="compact_boundary"))
    b.write_text(_linha(type="system", subtype="compact_boundary"))
    assert agregar([a, b])["compactacoes"] == 2


def test_projeto_padrao_deriva_do_cwd(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    alvo = tmp_path / "Meu Projeto" / "a_b.c"
    alvo.mkdir(parents=True)
    esperado = "-" + str(alvo.resolve()).lstrip("/").replace("/", "-")
    esperado = "".join(c if c.isalnum() or c == "-" else "-" for c in esperado)
    assert projeto_padrao(alvo) == tmp_path / ".claude" / "projects" / esperado
    assert projeto_padrao(alvo).name.endswith("Meu-Projeto-a-b-c")
