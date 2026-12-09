import asyncio

import mcp_server.server as srv

COM_GEO = srv.df.loc[srv.df["latitude"].notna(), "prop_id"].iloc[0]


def test_nove_ferramentas_registradas() -> None:
    nomes = {t.name for t in asyncio.run(srv.mcp.list_tools())}
    assert {"localizar_imovel", "buscar_proximos", "insolacao_imovel"} <= nomes
    assert len(nomes) == 9


def test_localizar_imovel() -> None:
    r = srv.localizar_imovel(COM_GEO.upper())
    assert r["imovel_id"] == COM_GEO and -7.0 <= r["latitude"] <= -4.7
    assert r["precisao_geo"] in {"rua", "bairro", "cidade"}
    assert ("aviso" in r and r["aviso"]) or r["precisao_geo"] == "rua"
    assert "erro" in srv.localizar_imovel("r9999")


def test_buscar_proximos_ordenado_e_sem_o_proprio() -> None:
    r = srv.buscar_proximos(imovel_id=COM_GEO, raio_km=50)
    ids = [i["imovel_id"] for i in r["imoveis"]]
    dist = [i["distancia_km"] for i in r["imoveis"]]
    assert COM_GEO not in ids and len(ids) <= 5 and dist == sorted(dist)
    assert r["total_encontrados"] >= len(ids)
    por_ponto = srv.buscar_proximos(latitude=-5.79, longitude=-35.21, raio_km=5, tipo_imovel="casa")
    assert all(i["tipo_imovel"] == "casa" and i["distancia_km"] <= 5 for i in por_ponto["imoveis"])


def test_buscar_proximos_erros() -> None:
    assert "erro" in srv.buscar_proximos()
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, latitude=-5.0, longitude=-35.0)
    assert "erro" in srv.buscar_proximos(latitude=-5.79)
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, raio_km=0)
    assert "erro" in srv.buscar_proximos(imovel_id=COM_GEO, raio_km=51)
    assert "erro" in srv.buscar_proximos(latitude=-23.5, longitude=-46.6)


def test_insolacao_imovel() -> None:
    r = srv.insolacao_imovel(COM_GEO, "2026-12-21", "12:00")
    assert r["nascer"] < r["por"] and 11.5 < r["duracao_horas"] < 13
    assert set(r["horas_sol_por_fachada"]) == {"norte", "leste", "sul", "oeste"}
    assert r["posicao_na_hora"]["sol_acima_do_horizonte"] is True
    assert "vizinh" in r["aviso"]
    assert "posicao_na_hora" not in srv.insolacao_imovel(COM_GEO, "2026-12-21")
    assert "erro" in srv.insolacao_imovel(COM_GEO, "21/12/2026")
    assert "erro" in srv.insolacao_imovel(COM_GEO, "2026-12-21", "25:00")
    assert "erro" in srv.insolacao_imovel("r9999", "2026-12-21")


def test_buscar_imoveis_compativel_e_novos_parametros() -> None:
    base = srv.buscar_imoveis(cidade="Natal", tipo_imovel="casa")
    assert "deslocamento" not in base and len(base["imoveis"]) <= 5
    pag = srv.buscar_imoveis(cidade="Natal", tipo_imovel="casa", deslocamento=5)
    assert pag["total_encontrados"] == base["total_encontrados"] and pag["deslocamento"] == 5
    assert not {i["imovel_id"] for i in pag["imoveis"]} & {i["imovel_id"] for i in base["imoveis"]}
    grandes = srv.buscar_imoveis(area_minima=500)
    assert all(i["area_m2"] >= 500 for i in grandes["imoveis"])
    assert grandes["total_encontrados"] < srv.buscar_imoveis()["total_encontrados"]
    assert "erro" in srv.buscar_imoveis(deslocamento=-1)


def test_esquema_dos_agentes_permanece_com_seis_ferramentas() -> None:
    texto = srv.catalog_schema()
    assert "Ferramentas Disponíveis (6)" in texto
    assert "localizar_imovel" not in texto
    geo = srv.catalog_schema_geo()
    assert "localizar_imovel" in geo and "buscar_proximos" in geo and "insolacao_imovel" in geo
