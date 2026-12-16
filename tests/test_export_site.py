import json
import re
from pathlib import Path

import pandas as pd
import pytest

from src import export_site
from src.catalog import load_catalog
from src.geo import dentro_do_rn

HPC = Path("hpc_results")
SISTEMAS = {"langgraph_unico", "langgraph_verificador", "langgraph_supervisor"}
CHAVES_PASSO = {"de", "para", "tipo", "rotulo", "detalhe"}


def test_imoveis() -> None:
    d = export_site.montar_imoveis()
    assert d["total"] == len(d["imoveis"]) >= 790
    com_geo = [i for i in d["imoveis"] if i["lat"] is not None]
    assert len(com_geo) + d["sem_localizacao"] == d["total"] and len(com_geo) >= 780
    assert all(dentro_do_rn(i["lat"], i["lon"]) for i in com_geo)
    assert all(i["precisao_geo"] in {"rua", "bairro", "cidade"} for i in com_geo)
    first = load_catalog().iloc[0]
    r001 = next(i for i in d["imoveis"] if i["id"] == "r001")
    assert r001["cidade"] == first["city"]
    assert r001["preco"] == round(float(first["price_brl"]), 2)
    assert r001["leilao"] == export_site._eh_leilao(first["source"], first["sale_modality"])
    assert d["estatisticas"]["preco_m2_p95"] > 0
    json.dumps(d, allow_nan=False)  # nenhum NaN


def test_benchmark() -> None:
    b = export_site.montar_benchmark(HPC)
    assert {s["id"] for s in b["sistemas"]} == SISTEMAS
    verif = next(s for s in b["sistemas"] if s["id"] == "langgraph_verificador")
    assert verif["execucoes"] == 20 and verif["acertos"] == 14 and verif["taxa_acerto"] == 70.0
    assert len(b["perguntas"]) == 20 and b["nota_fidelidade"]
    for p in b["perguntas"]:
        assert set(p["execucoes"]) == SISTEMAS
        for sid, e in p["execucoes"].items():
            nos = set(next(s for s in b["sistemas"] if s["id"] == sid)["nos"])
            passos = e["passos"]
            assert passos[0]["de"] == "usuario" and passos[0]["tipo"] == "pergunta"
            assert passos[-1]["para"] == "usuario" and passos[-1]["tipo"] == "resposta"
            assert all(set(s) == CHAVES_PASSO and {s["de"], s["para"]} <= nos for s in passos)
            assert all(re.fullmatch(r"r\d{3,4}", i) for i in e["imoveis_citados"])
            assert len(e["resposta"]) <= 1501
    json.dumps(b, allow_nan=False)


def test_passos_do_supervisor_seguem_delegacoes() -> None:
    b = export_site.montar_benchmark(HPC)
    e = b["perguntas"][0]["execucoes"]["langgraph_supervisor"]
    tipos = [s["tipo"] for s in e["passos"]]
    assert tipos.count("delegacao") == tipos.count("relatorio") >= 1
    assert tipos.count("chamada_ferramenta") == tipos.count("retorno_ferramenta")


def test_referencia() -> None:
    r = export_site.montar_referencia()
    assert len(r["sol"]) == 12 and len(r["resumo"]) == 3 and len(r["financiamento"]) == 6
    assert any(c["saida"].get("financiamento_permitido") is False for c in r["financiamento"])
    assert any(c["saida"].get("comissao_leiloeiro_brl", 0) > 0 for c in r["financiamento"])


def test_referencia_js_commitada_esta_atualizada() -> None:
    commitada = json.loads(export_site.ARQ_REFERENCIA.read_text(encoding="utf-8"))
    gerada = json.loads(json.dumps(export_site.montar_referencia(), allow_nan=False))
    assert commitada == gerada, "tests/js/referencia.json defasado: rode src.export_site"


def test_only_referencia_does_not_touch_docs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_root = tmp_path / "repo"
    fake_docs_data = fake_root / "docs" / "data"
    fake_ref = tmp_path / "referencia.json"
    monkeypatch.setattr(export_site, "RAIZ", fake_root)
    monkeypatch.setattr(export_site, "DIR_DADOS_SITE", fake_docs_data)
    monkeypatch.setattr(export_site, "ARQ_REFERENCIA", fake_ref)

    export_site.main(["--only-referencia"])

    assert fake_ref.exists()
    data = json.loads(fake_ref.read_text(encoding="utf-8"))
    assert set(data) == {"sol", "resumo", "financiamento"}
    assert not fake_docs_data.exists()
    assert not (fake_root / "docs" / ".nojekyll").exists()


def test_montar_benchmark_aceita_ids_4_digitos(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    rows = [
        {
            "sistema": sid,
            "pergunta_id": 1,
            "acerto_juiz": True,
            "veredito_detalhado": "correto",
            "justificativa_juiz": "ok",
            "latencia_segundos": 1.0,
            "tokens_entrada": 10,
            "tokens_saida": 10,
            "chamadas_modelo": 1,
            "resposta_agente": "Recomendo r001 e r1000 para seu perfil.",
        }
        for sid in SISTEMAS
    ]
    pd.DataFrame(rows).to_csv(tmp_path / "benchmark_60_execucoes.csv", index=False)
    (tmp_path / "executions.jsonl").write_text("", encoding="utf-8")
    (tmp_path / "trajetorias.jsonl").write_text("", encoding="utf-8")
    monkeypatch.setattr(
        "src.questions.PERGUNTAS",
        [{"id": 1, "categoria": "busca_com_filtro", "q": "Teste 4 dígitos?"}],
    )
    monkeypatch.setattr(
        export_site,
        "load_catalog",
        lambda: pd.DataFrame({"prop_id": ["r001", "r1000"]}),
    )

    b = export_site.montar_benchmark(tmp_path)
    citados = b["perguntas"][0]["execucoes"]["langgraph_unico"]["imoveis_citados"]
    assert citados == ["r001", "r1000"]
