import test from "node:test";
import assert from "node:assert/strict";
import * as tema from "../../docs/js/tema.js";

const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);

test("temaInicial: a escolha salva vence; sem ela, segue o sistema", () => {
  assert.equal(tema.temaInicial("claro", true), "claro");
  assert.equal(tema.temaInicial("escuro", false), "escuro");
  assert.equal(tema.temaInicial(null, true), "escuro");
  assert.equal(tema.temaInicial(null, false), "claro");
  // Valor estranho no localStorage é ignorado.
  assert.equal(tema.temaInicial("roxo", false), "claro");
  assert.equal(tema.temaInicial("", true), "escuro");
});

test("proximoTema: alterna entre claro e escuro", () => {
  assert.equal(tema.proximoTema("claro"), "escuro");
  assert.equal(tema.proximoTema("escuro"), "claro");
  assert.equal(tema.proximoTema(undefined), "claro");
});

test("paraRgba: hex curto, hex longo, rgb() e rgba()", () => {
  assert.deepEqual(tema.paraRgba("#fff"), [255, 255, 255, 1]);
  assert.deepEqual(tema.paraRgba("#0e1116"), [14, 17, 22, 1]);
  assert.deepEqual(tema.paraRgba("rgb(1, 2, 3)"), [1, 2, 3, 1]);
  assert.deepEqual(tema.paraRgba("rgba(22, 27, 34, 0.92)"), [22, 27, 34, 0.92]);
  assert.throws(() => tema.paraRgba("var(--x)"));
});

test("sobrepor: cor translúcida composta sobre um fundo opaco", () => {
  assert.deepEqual(tema.sobrepor("rgba(255, 255, 255, 0.5)", "#000000"), [127.5, 127.5, 127.5]);
  assert.deepEqual(tema.sobrepor("#102030", "#ffffff"), [16, 32, 48]);
});

test("contraste: valores de referência da WCAG", () => {
  assert.equal(tema.contraste("#000000", "#ffffff"), 21);
  assert.equal(tema.contraste("#777777", "#777777"), 1);
  // Simétrico.
  assert.equal(tema.contraste("#ffffff", "#000000"), 21);
  // #767676 sobre branco é o cinza clássico de 4,54:1.
  perto(tema.contraste("#767676", "#ffffff"), 4.54, 0.01);
  // Translúcido: composto sobre o fundo dado antes de medir.
  perto(tema.contraste("#000000", "rgba(255, 255, 255, 0.5)", "#000000"), 5.28, 0.01);
});
