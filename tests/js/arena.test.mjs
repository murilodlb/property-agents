import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as calc from "../../docs/js/arena-calc.js";
import { estadoEm } from "../../docs/js/replay.js";

const benchmark = JSON.parse(readFileSync(new URL("../../docs/data/benchmark.json", import.meta.url)));
const passo = (de, para, tipo = "delegacao", rotulo = "") => ({ de, para, tipo, rotulo, detalhe: "" });

test("arestasPercorridas: só os passos anteriores ao índice", () => {
  const passos = [passo("u", "a"), passo("a", "m"), passo("m", "a"), passo("a", "u")];
  assert.equal(calc.arestasPercorridas(passos, 0).size, 0);
  assert.deepEqual([...calc.arestasPercorridas(passos, 1)], [calc.chaveAresta("u", "a")]);
  assert.deepEqual([...calc.arestasPercorridas(passos, 3)].sort(),
    [calc.chaveAresta("a", "m"), calc.chaveAresta("u", "a")].sort());
  assert.equal(calc.chaveAresta("x", "y"), calc.chaveAresta("y", "x"));
});

test("próximo e anterior percorrem todas as fronteiras de passo dos três sistemas", () => {
  for (const pergunta of benchmark.perguntas) {
    const execs = Object.values(pergunta.execucoes);
    const fim = Math.max(...execs.map((e) => e.latencia));
    const ida = [0];
    let t = 0;
    for (let guarda = 0; guarda < 100 && t < fim; guarda++) {
      const prox = calc.proximaFronteira(execs, t);
      assert.ok(prox > t, "não avançou");
      t = prox;
      ida.push(t);
    }
    assert.ok(t >= fim);
    const totalFronteiras = calc.fronteirasDePasso(execs).length;
    assert.equal(ida.length, totalFronteiras);
    // Cada execução passa por todos os índices e termina concluída.
    for (const e of execs) {
      const indices = new Set(ida.map((ti) => estadoEm(e, ti).indice));
      assert.equal(indices.size, e.passos.length);
      assert.equal(estadoEm(e, t).concluido, true);
    }
    const volta = [t];
    for (let guarda = 0; guarda < 100 && t > 0; guarda++) {
      t = calc.fronteiraAnterior(execs, t);
      volta.push(t);
    }
    assert.equal(t, 0);
    assert.deepEqual(volta.reverse(), ida);
  }
});

test("próximo no fim fica no fim; anterior no início fica no início", () => {
  const execs = Object.values(benchmark.perguntas[0].execucoes);
  const fim = Math.max(...execs.map((e) => e.latencia));
  assert.equal(calc.proximaFronteira(execs, fim + 1), fim + 1);
  assert.equal(calc.fronteiraAnterior(execs, 0), 0);
});

test("categoriaDoPasso define a cor do pulso", () => {
  assert.equal(calc.categoriaDoPasso(passo("u", "a", "pergunta")), "neutro");
  assert.equal(calc.categoriaDoPasso(passo("a", "u", "resposta")), "neutro");
  assert.equal(calc.categoriaDoPasso(passo("s", "p", "delegacao")), "arquitetura");
  assert.equal(calc.categoriaDoPasso(passo("p", "s", "relatorio")), "arquitetura");
  assert.equal(calc.categoriaDoPasso(passo("a", "m", "chamada_ferramenta")), "ferramenta");
  assert.equal(calc.categoriaDoPasso(passo("m", "a", "retorno_ferramenta")), "ferramenta");
  assert.equal(calc.categoriaDoPasso(passo("v", "g", "veredito", "Aprovado")), "aprovado");
  assert.equal(calc.categoriaDoPasso(passo("v", "g", "veredito", "Reprovado")), "reprovado");
  assert.equal(calc.categoriaDoPasso(passo("v", "g", "revisao", "Pedido de revisão")), "reprovado");
});

test("textos: nomes de nós, rótulos de passo, categorias e segundos", () => {
  assert.equal(calc.nomeDoNo("pesquisador_mercado"), "Pesquisador de mercado");
  assert.equal(calc.nomeDoNo("mcp"), "Servidor MCP");
  assert.equal(calc.nomeDoNo("agente_unico"), "Agente");
  assert.equal(calc.rotuloDoPasso(passo("s", "p", "delegacao", "Delegação: p")), "Delegação");
  assert.equal(calc.rotuloDoPasso(passo("a", "m", "chamada_ferramenta", "buscar_imoveis")),
    "Chamada de ferramenta: buscar_imoveis");
  assert.equal(calc.rotuloDoPasso(passo("v", "g", "veredito", "Reprovado")), "Veredito: Reprovado");
  assert.equal(calc.nomeCategoria("fora_do_escopo"), "Fora do escopo");
  assert.equal(calc.formatarSegundos(3.24), "3,2 s");
  assert.equal(calc.formatarSegundos(0), "0,0 s");
});

test("corArq: a variável CSS da cor fixa de cada arquitetura", () => {
  assert.deepEqual(benchmark.sistemas.map((s) => calc.corArq(s.id)), ["--arq-unico", "--arq-verificador", "--arq-supervisor"]);
});
