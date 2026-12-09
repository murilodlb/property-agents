import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as sol from "../../docs/js/sol.js";

const ref = JSON.parse(readFileSync(new URL("./referencia.json", import.meta.url)));
const perto = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("posicaoSolar confere com o Python", () => {
  for (const c of ref.sol) {
    const p = sol.posicaoSolar(new Date(c.iso), c.lat, c.lon);
    perto(p.azimute, c.azimute_graus, 0.02);
    perto(p.elevacao, c.elevacao_graus, 0.02);
  }
});

test("resumoSolar confere com o Python", () => {
  for (const c of ref.resumo) {
    const r = sol.resumoSolar(c.data, c.lat, c.lon);
    assert.equal(r.nascer, c.resumo.nascer);
    assert.equal(r.por, c.resumo.por);
    perto(r.duracaoHoras, c.resumo.duracao_horas, 0.02);
    for (const f of Object.keys(sol.FACHADAS))
      perto(r.horasPorFachada[f], c.resumo.horas_sol_por_fachada[f], 0.11);
  }
});

test("dataNoRN usa UTC-3", () => {
  assert.equal(sol.dataNoRN("2026-12-21", 720).toISOString(), "2026-12-21T15:00:00.000Z");
});

test("sombra aponta para o lado oposto ao Sol e some à noite", () => {
  const lat = -5.79, lon = -35.21;
  const anel = sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: 45 }); // Sol a leste
  assert.deepEqual(anel[0], anel.at(-1));
  const minLon = Math.min(...anel.map((p) => p[0]));
  const maxLon = Math.max(...anel.map((p) => p[0]));
  const m = (dLon) => dLon * 111320 * Math.cos((lat * Math.PI) / 180);
  perto(m(lon - minLon), 35, 0.5); // 30 m de sombra + meia pegada, para oeste
  perto(m(maxLon - lon), 5, 0.5);
  assert.equal(sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: -5 }), null);
  assert.equal(sol.poligonoSombra(lat, lon, 10, 0, { azimute: 90, elevacao: 45 }), null);
  const longa = sol.poligonoSombra(lat, lon, 10, 30, { azimute: 90, elevacao: 1 });
  assert.ok(m(lon - Math.min(...longa.map((p) => p[0]))) <= 606);
});

test("arco e pegada", () => {
  assert.equal(sol.ladoDaPegada(10000), 40);
  assert.equal(sol.ladoDaPegada(100), 10);
  assert.equal(sol.pegadaQuadrada(-5.79, -35.21, 10).length, 5);
  const arco = sol.pontosDoArco("2026-03-20", -5.79, -35.21, 300);
  assert.ok(arco.length >= 30 && arco.every((p) => p.alturaM >= 0 && p.alturaM <= 300));
  assert.ok(Math.max(...arco.map((p) => p.alturaM)) > 280);
});
