import test from "node:test";
import assert from "node:assert/strict";
import { escolherTour } from "../../docs/js/tour.js";

test("escolherTour prioriza rua e completa com bairro", () => {
  const im = [
    { id: "a", p_vp_mercado: 0.9, precisao_geo: "rua", lat: 1 },
    { id: "b", p_vp_mercado: 0.2, precisao_geo: "bairro", lat: 1 },
    { id: "c", p_vp_mercado: 0.5, precisao_geo: "rua", lat: 1 },
    { id: "d", p_vp_mercado: null, precisao_geo: "rua", lat: 1 },
    { id: "e", p_vp_mercado: 0.1, precisao_geo: "cidade", lat: 1 },
    { id: "f", p_vp_mercado: 0.3, precisao_geo: "rua", lat: null },
  ];
  assert.deepEqual(escolherTour(im, 3).map((i) => i.id), ["c", "a", "b"]);
  assert.deepEqual(escolherTour(im, 1).map((i) => i.id), ["c"]);
});
