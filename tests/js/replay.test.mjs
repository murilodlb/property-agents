import test from "node:test";
import assert from "node:assert/strict";
import * as replay from "../../docs/js/replay.js";

const passo = (tipo) => ({ de: "a", para: "b", tipo, rotulo: "", detalhe: "" });
const exec = { latencia: 8, tokens_entrada: 900, tokens_saida: 100, chamadas_modelo: 4,
  passos: ["pergunta", "chamada_ferramenta", "retorno_ferramenta", "resposta"].map(passo) };

test("estadoEm", () => {
  assert.equal(replay.duracaoPasso(exec), 2);
  assert.deepEqual(replay.estadoEm(exec, 0), { indice: 0, progresso: 0, concluido: false, fracaoTotal: 0 });
  const meio = replay.estadoEm(exec, 3);
  assert.equal(meio.indice, 1);
  assert.equal(meio.progresso, 0.5);
  assert.equal(meio.fracaoTotal, 0.375);
  const fim = replay.estadoEm(exec, 99);
  assert.equal(fim.indice, 3);
  assert.equal(fim.progresso, 1);
  assert.equal(fim.concluido, true);
  assert.equal(fim.fracaoTotal, 1);
});

test("contadoresEm e duracaoMaxima", () => {
  assert.deepEqual(replay.contadoresEm(exec, 0), { chamadasFerramenta: 0, tokens: 0, chamadasModelo: 0 });
  assert.deepEqual(replay.contadoresEm(exec, 4), { chamadasFerramenta: 1, tokens: 500, chamadasModelo: 2 });
  assert.deepEqual(replay.contadoresEm(exec, 8), { chamadasFerramenta: 1, tokens: 1000, chamadasModelo: 4 });
  assert.equal(replay.duracaoMaxima({ a: exec, b: { ...exec, latencia: 20 } }), 20);
});
