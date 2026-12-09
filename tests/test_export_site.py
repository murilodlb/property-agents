import json
import re
from pathlib import Path

from src import export_site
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
    r001 = next(i for i in d["imoveis"] if i["id"] == "r001")
    assert r001["cidade"] == "Acari" and r001["preco"] == 86098.58 and r001["leilao"] is False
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
            assert all(re.fullmatch(r"r\d{3}", i) for i in e["imoveis_citados"])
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
