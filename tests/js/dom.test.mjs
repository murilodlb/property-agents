import test from "node:test";
import assert from "node:assert/strict";
import { ehEscLivre } from "../../docs/js/dom.js";

const evento = (extra) => ({ key: "Escape", defaultPrevented: false, target: { tagName: "BODY" }, ...extra });

test("ehEscLivre: só o Esc que ninguém tratou e que não veio de um <select>", () => {
  assert.equal(ehEscLivre(evento()), true);
  assert.equal(ehEscLivre(evento({ key: "Enter" })), false);
  assert.equal(ehEscLivre(evento({ defaultPrevented: true })), false);
  assert.equal(ehEscLivre(evento({ target: { tagName: "SELECT" } })), false);
  assert.equal(ehEscLivre(evento({ target: null })), true);
});
