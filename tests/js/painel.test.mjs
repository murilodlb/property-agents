import test from "node:test";
import assert from "node:assert/strict";
import { filtrar } from "../../docs/js/painel.js";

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
