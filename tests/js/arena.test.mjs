import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as calc from "../../docs/js/arena-calc.js";
import { estadoEm } from "../../docs/js/replay.js";

const benchmark = JSON.parse(readFileSync(new URL("../../docs/data/benchmark.json", import.meta.url)));
const execucoesDe = (id) => benchmark.perguntas.map((p) => p.execucoes[id]);
const passo = (de, para, tipo = "delegacao", rotulo = "") => ({ de, para, tipo, rotulo, detalhe: "" });

test("posicoesNos: dentro do viewBox, sem sobreposição, usuário no topo e MCP na base", () => {
  const { largura, altura } = calc.VIEWBOX;
  for (const sistema of benchmark.sistemas) {
    const pos = calc.posicoesNos(sistema.nos);
    assert.deepEqual(Object.keys(pos).sort(), [...sistema.nos].sort());
    const caixas = Object.entries(pos);
    for (const [no, c] of caixas) {
      assert.ok(c.x - c.largura / 2 >= 0 && c.x + c.largura / 2 <= largura, `${no} sai na horizontal`);
      assert.ok(c.y - c.altura / 2 >= 0 && c.y + c.altura / 2 <= altura, `${no} sai na vertical`);
    }
    for (let i = 0; i < caixas.length; i++) {
      for (let j = i + 1; j < caixas.length; j++) {
        const [na, a] = caixas[i];
        const [nb, b] = caixas[j];
        const separadas = Math.abs(a.x - b.x) >= (a.largura + b.largura) / 2 + 4
          || Math.abs(a.y - b.y) >= (a.altura + b.altura) / 2 + 4;
        assert.ok(separadas, `${na} e ${nb} se sobrepõem em ${sistema.id}`);
      }
    }
    const ys = caixas.map(([, c]) => c.y);
    assert.equal(pos.usuario.y, Math.min(...ys));
    assert.equal(pos.mcp.y, Math.max(...ys));
    assert.equal(pos.usuario.x, largura / 2);
    assert.equal(pos.mcp.x, largura / 2);
  }
});

test("posicoesNos: agente principal ao centro, verificador à direita, especialistas em linha", () => {
  assert.equal(calc.posicoesNos(["usuario", "agente_unico", "mcp"]).agente_unico.x, 160);
  const v = calc.posicoesNos(["usuario", "gerador", "verificador", "mcp"]);
  assert.ok(v.verificador.x > v.gerador.x);
  assert.equal(v.verificador.y, v.gerador.y);
  const s = calc.posicoesNos(["usuario", "supervisor", "pesquisador_mercado", "analista_imoveis",
    "analista_financeiro", "mcp"]);
  assert.equal(s.supervisor.x, 160);
  assert.ok(s.pesquisador_mercado.y > s.supervisor.y);
  assert.equal(s.pesquisador_mercado.y, s.analista_imoveis.y);
  assert.equal(s.analista_imoveis.y, s.analista_financeiro.y);
  assert.ok(s.pesquisador_mercado.x < s.analista_imoveis.x && s.analista_imoveis.x < s.analista_financeiro.x);
});

test("arestasDoSistema: pares únicos não direcionados, sem laços", () => {
  const execs = [{ passos: [passo("a", "b"), passo("b", "a"), passo("b", "c"), passo("c", "c")] },
    { passos: [passo("c", "b"), passo("d", "a")] }];
  assert.deepEqual(calc.arestasDoSistema(execs), [["a", "b"], ["a", "d"], ["b", "c"]]);
  assert.deepEqual(calc.arestasDoSistema(execucoesDe("langgraph_unico")),
    [["agente_unico", "mcp"], ["agente_unico", "usuario"]]);
  assert.equal(calc.arestasDoSistema(execucoesDe("langgraph_supervisor")).length, 7);
});

test("pontoNaAresta interpola e limita o progresso", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 40 };
  assert.deepEqual(calc.pontoNaAresta(a, b, 0), { x: 0, y: 0 });
  assert.deepEqual(calc.pontoNaAresta(a, b, 0.5), { x: 50, y: 20 });
  assert.deepEqual(calc.pontoNaAresta(a, b, 1), { x: 100, y: 40 });
  assert.deepEqual(calc.pontoNaAresta(a, b, 2), { x: 100, y: 40 });
  assert.deepEqual(calc.pontoNaAresta(a, b, -1), { x: 0, y: 0 });
});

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

test("trechoVisivel: o pulso sai da borda de uma caixa e chega à borda da outra", () => {
  const a = { x: 160, y: 24, largura: 104, altura: 30 };
  const b = { x: 160, y: 120, largura: 104, altura: 30 };
  const { inicio, fim } = calc.trechoVisivel(a, b);
  assert.ok(Math.abs(inicio - 15 / 96) < 1e-9);
  assert.ok(Math.abs(fim - (1 - 15 / 96)) < 1e-9);
  const g = { x: 90, y: 120, largura: 104, altura: 30 };
  const v = { x: 230, y: 120, largura: 104, altura: 30 };
  const h = calc.trechoVisivel(g, v);
  assert.ok(Math.abs(h.inicio - 52 / 140) < 1e-9 && Math.abs(h.fim - 88 / 140) < 1e-9);
});

test("ancoraDoRotulo: ao lado de arestas verticais, acima das horizontais, fora das caixas", () => {
  const a = { x: 160, y: 24, largura: 104, altura: 30 };
  const b = { x: 160, y: 120, largura: 104, altura: 30 };
  for (const p of [0, 0.5, 1]) {
    const r = calc.ancoraDoRotulo(a, b, p);
    assert.equal(r.ancora, "start");
    assert.ok(r.x > 160);
    assert.ok(r.y > 24 + 15 && r.y < 120 - 15, `rótulo dentro de uma caixa em p=${p}`);
  }
  const g = { x: 90, y: 120, largura: 104, altura: 30 };
  const v = { x: 230, y: 120, largura: 104, altura: 30 };
  const r = calc.ancoraDoRotulo(g, v, 0.5);
  assert.equal(r.ancora, "middle");
  assert.ok(r.y < 120);
});

test("pontaDaSeta: triângulo com a ponta na borda da caixa de destino, apontando de → para", () => {
  const de = { x: 100, y: 20, largura: 80, altura: 30 };
  const para = { x: 100, y: 200, largura: 80, altura: 30 };
  const [ponta, a, b] = calc.pontaDaSeta(de, para, 10);
  // A ponta toca a borda superior da caixa de destino (y = 200 − 15).
  assert.ok(Math.abs(ponta[0] - 100) < 1e-9 && Math.abs(ponta[1] - 185) < 1e-9);
  // A base fica 10 px antes, do lado da origem, simétrica em torno da aresta.
  assert.ok(Math.abs(a[1] - 175) < 1e-9 && Math.abs(b[1] - 175) < 1e-9);
  assert.ok(Math.abs(a[0] - 100 + (b[0] - 100)) < 1e-9 && Math.abs(a[0] - b[0]) > 0);
  // Ao contrário, a ponta vai para a borda inferior da caixa de cima.
  const [ponta2] = calc.pontaDaSeta(para, de, 10);
  assert.ok(Math.abs(ponta2[1] - 35) < 1e-9);
});
