import test from "node:test";
import assert from "node:assert/strict";
import { faixaDoHistograma, filtrar, percentil } from "../../docs/js/painel.js";

const base = [
  { id: "r1", cidade: "Natal", tipo: "casa", segmento: "caixa", preco: 100, quartos: 3, aceita_financiamento: true },
  { id: "r2", cidade: "Natal", tipo: "terreno", segmento: "imobiliaria", preco: 500, quartos: 0, aceita_financiamento: null },
  { id: "r3", cidade: "Mossoró", tipo: "casa", segmento: "caixa", preco: 300, quartos: 2, aceita_financiamento: false },
];
const ids = (f) => filtrar(base, f).map((i) => i.id);

test("filtrar", () => {
  assert.deepEqual(ids({}), ["r1", "r2", "r3"]);
  assert.deepEqual(ids({ cidade: "Natal" }), ["r1", "r2"]);
  assert.deepEqual(ids({ tipo: "casa", precoMax: 200 }), ["r1"]);
  assert.deepEqual(ids({ quartosMin: 3 }), ["r1"]);
  assert.deepEqual(ids({ segmento: "imobiliaria" }), ["r2"]);
  assert.deepEqual(ids({ financiamento: "sim" }), ["r1"]);
  assert.deepEqual(ids({ financiamento: "nao" }), ["r3"]);
  assert.deepEqual(ids({ financiamento: "nao_informado" }), ["r2"]);
  assert.deepEqual(ids({ cidade: "Macaíba" }), []);
});

test("filtrar: valores vazios ou nulos não filtram", () => {
  const vazio = { cidade: "", tipo: "", segmento: "", precoMax: null, quartosMin: null, financiamento: "" };
  assert.deepEqual(ids(vazio), ["r1", "r2", "r3"]);
  assert.deepEqual(ids({ precoMax: 0 }), []);
});

test("percentil: interpolação linear, como o quantile do pandas", () => {
  assert.equal(percentil([10, 20, 30, 40, 50], 0.5), 30);
  assert.equal(percentil([10, 20, 30, 40, 50], 0.05), 12);
  assert.equal(percentil([40, 10, 30, 20, 50], 0.95), 48);
  assert.equal(percentil([7], 0.05), 7);
});

test("faixaDoHistograma: p5 e p95 globais cortam as pontas, valores de fora vão às barras das pontas", () => {
  const valores = [2, 300, 400, 500, 9000];
  const r = faixaDoHistograma(valores, 250, 4000, 12);
  assert.equal(r.minimo, 250);
  assert.equal(r.maximo, 4000);
  assert.equal(r.cortouAbaixo, true);
  assert.equal(r.cortouAcima, true);
  assert.equal(r.barra(2), 0);
  assert.equal(r.barra(9000), 11);
  assert.equal(r.barra(300), 0);
});

test("faixaDoHistograma: sem valores fora dos percentis, a faixa é a dos próprios dados", () => {
  const r = faixaDoHistograma([1000, 1500, 2000], 250, 4000, 10);
  assert.equal(r.minimo, 1000);
  assert.equal(r.maximo, 2000);
  assert.equal(r.cortouAbaixo, false);
  assert.equal(r.cortouAcima, false);
  assert.equal(r.barra(1500), 5);
});

test("faixaDoHistograma: valores todos iguais não dividem por zero", () => {
  const r = faixaDoHistograma([800, 800], 250, 4000, 12);
  assert.ok(r.maximo > r.minimo);
  assert.equal(r.barra(800), 0);
});

import { localizacaoTexto, urlSegura } from "../../docs/js/painel.js";

test("localizacaoTexto junta só as partes preenchidas", () => {
  assert.equal(localizacaoTexto({ bairro: "Tirol", cidade: "Natal" }), "Tirol, Natal");
  assert.equal(localizacaoTexto({ bairro: null, cidade: "Natal" }), "Natal");
  assert.equal(localizacaoTexto({ bairro: "", cidade: "Natal" }), "Natal");
  assert.equal(localizacaoTexto({ bairro: "Tirol", cidade: null }), "Tirol");
  assert.equal(localizacaoTexto({}), "");
});

test("urlSegura aceita só http(s)", () => {
  assert.equal(urlSegura("https://x.com/a"), true);
  assert.equal(urlSegura("http://x.com"), true);
  assert.equal(urlSegura("javascript:alert(1)"), false);
  assert.equal(urlSegura(""), false);
  assert.equal(urlSegura(null), false);
});
