import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as geo from "../../docs/js/arena-palco-geo.js";
import * as calc from "../../docs/js/arena-palco-calc.js";
import { contadoresEm, estadoEm } from "../../docs/js/replay.js";
import { arestasPercorridas, chaveAresta } from "../../docs/js/arena-calc.js";

const benchmark = JSON.parse(readFileSync(new URL("../../docs/data/benchmark.json", import.meta.url)));
const { sistemas, perguntas } = benchmark;
const execs = (p) => Object.fromEntries(sistemas.map((s) => [s.id, p.execucoes[s.id]]));
const passo = (de, para, tipo, rotulo = "", detalhe = "") => ({ de, para, tipo, rotulo, detalhe });
const perto = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const sobrepoe = (a, b) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);

for (const modo of ["tres", "uma"]) {
  test(`layoutPalco (${modo}): céu e chão alinhados, nós dentro da coluna e sem sobreposição`, () => {
    const layout = geo.layoutPalco(sistemas, modo);
    assert.equal(layout.altura, geo.ALTURA_PALCO);
    assert.equal(layout.largura, modo === "tres" ? 3 * geo.LARGURA_COLUNA : geo.LARGURA_UMA);
    const usuarios = new Set();
    const mcps = new Set();
    for (const s of sistemas) {
      const k = layout.constelacoes[s.id];
      assert.deepEqual(Object.keys(k.nos).sort(), [...s.nos].sort());
      const ys = Object.values(k.nos).map((n) => n.y);
      assert.equal(k.nos.usuario.y, Math.min(...ys), "usuário no topo");
      assert.equal(k.nos.mcp.y, Math.max(...ys), "MCP na base");
      usuarios.add(k.nos.usuario.y);
      mcps.add(k.nos.mcp.y);
      const pegadas = Object.entries(k.nos).map(([no, n]) => [no, geo.pegadaDoNo(no, n)]);
      for (const [no, p] of pegadas) {
        assert.ok(p.x0 >= k.x0 && p.x1 <= k.x1, `${no} sai da coluna em ${s.id}`);
        assert.ok(p.y0 >= geo.FAIXAS.cabeca && p.y1 <= layout.altura, `${no} sai do palco`);
      }
      for (let i = 0; i < pegadas.length; i++) {
        for (let j = i + 1; j < pegadas.length; j++) {
          assert.ok(!sobrepoe(pegadas[i][1], pegadas[j][1]), `${pegadas[i][0]} cobre ${pegadas[j][0]} em ${s.id}`);
        }
      }
    }
    assert.equal(usuarios.size, 1, "o mesmo céu");
    assert.equal(mcps.size, 1, "o mesmo chão");
    if (modo === "tres") {
      const cxs = sistemas.map((s) => layout.constelacoes[s.id].cx);
      assert.deepEqual(cxs, [0.5, 1.5, 2.5].map((f) => f * geo.LARGURA_COLUNA));
    }
  });
}

test("aplicarFoco: neutro não muda nada; destaque alarga a coluna sem mexer nas alturas", () => {
  const base = geo.layoutPalco(sistemas, "tres");
  const neutro = geo.aplicarFoco(base, {});
  for (const s of sistemas) {
    for (const [no, n] of Object.entries(base.constelacoes[s.id].nos)) {
      assert.ok(perto(neutro.constelacoes[s.id].nos[no].x, n.x) && neutro.constelacoes[s.id].nos[no].r === n.r);
    }
  }
  const [a, b, c] = sistemas.map((s) => s.id);
  const foco = geo.aplicarFoco(base, { [a]: 1, [b]: 1.9, [c]: 1 });
  const ks = [a, b, c].map((id) => foco.constelacoes[id]);
  assert.ok(perto(ks[0].x0, 0) && perto(ks[2].x1, base.largura), "as colunas cobrem o palco");
  assert.ok(perto(ks[0].x1, ks[1].x0) && perto(ks[1].x1, ks[2].x0), "colunas encostadas");
  assert.ok(ks[1].x1 - ks[1].x0 > geo.LARGURA_COLUNA && ks[1].escala > 1 && ks[0].escala < 1);
  for (const id of [a, b, c]) {
    const k = foco.constelacoes[id];
    for (const [no, n] of Object.entries(k.nos)) {
      assert.equal(n.y, base.constelacoes[id].nos[no].y, "altura preservada");
      assert.ok(n.x - n.r >= k.x0 && n.x + n.r <= k.x1, `${no} fora da coluna com foco`);
    }
  }
  assert.equal(geo.aplicarFoco(geo.layoutPalco(sistemas, "uma"), { [a]: 3 }).constelacoes[a].escala, 1);
});

test("curvaDaAresta: sai e chega na borda dos círculos, arqueia à direita; ida e volta formam lente", () => {
  const a = { x: 0, y: 0, r: 10 };
  const b = { x: 0, y: 200, r: 20 };
  const ida = geo.curvaDaAresta(a, b);
  assert.ok(perto(Math.hypot(ida.p0.x - a.x, ida.p0.y - a.y), 10));
  assert.ok(perto(Math.hypot(ida.p2.x - b.x, ida.p2.y - b.y), 20));
  // Descendo (y cresce), a direita de quem viaja é x negativo na tela.
  assert.ok(ida.c.x < 0);
  const volta = geo.curvaDaAresta(b, a);
  assert.ok(volta.c.x > 0);
  const p0 = geo.pontoNaCurva(ida, 0);
  const p1 = geo.pontoNaCurva(ida, 1);
  assert.ok(perto(p0.x, ida.p0.x) && perto(p0.y, ida.p0.y) && perto(p1.x, ida.p2.x) && perto(p1.y, ida.p2.y));
  const meio = geo.pontoNaCurva(ida, 0.5);
  assert.ok(meio.x < 0 && meio.y > 0 && meio.y < 200);
  assert.ok(perto(meio.angulo, Math.PI / 2, 0.1), "no meio a tangente aponta para o destino");
  assert.deepEqual(geo.pontoNaCurva(ida, 2), geo.pontoNaCurva(ida, 1));
});

test("caixaDoBalao: nunca cobre um nó nem sai do palco, em todo emissor gravado", () => {
  for (const modo of ["tres", "uma"]) {
    const base = geo.layoutPalco(sistemas, modo);
    const [a, b, c] = sistemas.map((s) => s.id);
    for (const layout of [base, geo.aplicarFoco(base, { [a]: 1.9, [b]: 1, [c]: 1 }), geo.aplicarFoco(base, { [c]: 1.9 })]) {
      for (const s of sistemas) {
        const k = layout.constelacoes[s.id];
        const pares = calc.arestasDirigidas(perguntas.map((p) => p.execucoes[s.id]));
        for (const [de, para] of pares) {
          const balao = geo.caixaDoBalao(layout, s.id, de, para);
          const { caixa } = balao;
          assert.ok(perto(caixa.x1 - caixa.x0, geo.BALAO.largura), "largura fixa");
          assert.ok(caixa.x0 >= 4 && caixa.x1 <= layout.largura - 4, `${modo} ${s.id} ${de}: sai do palco na horizontal`);
          assert.ok(caixa.y0 >= geo.FAIXAS.cabeca && caixa.y1 <= layout.altura - 4, `${modo} ${s.id} ${de}: sai do palco na vertical`);
          for (const [no, n] of Object.entries(k.nos)) {
            const caixas = no === de ? geo.pegadaDoEmissor(no, n) : [geo.pegadaDoNo(no, n)];
            for (const c of caixas) assert.ok(!sobrepoe(caixa, c), `${modo} ${s.id}: balão de ${de} (${balao.lado}) cobre ${no}`);
          }
        }
      }
    }
  }
});

test("encaixe: escala 'meet' centralizada", () => {
  const layout = { largura: 1200, altura: 660 };
  assert.deepEqual(geo.encaixe(1200, 660, layout), { escala: 1, dx: 0, dy: 0 });
  const e = geo.encaixe(1200, 1000, layout);
  assert.equal(e.escala, 1);
  assert.equal(e.dy, 170);
  const f = geo.encaixe(600, 660, layout);
  assert.equal(f.escala, 0.5);
  assert.equal(f.dx, 0);
});

test("usosDasArestas: conta chegadas por aresta dirigida; no fim bate com os passos gravados", () => {
  for (const p of perguntas) {
    for (const e of Object.values(p.execucoes)) {
      assert.equal(calc.usosDasArestas(e, 0).size, 0);
      const total = new Map();
      for (const x of e.passos) total.set(calc.chaveDirigida(x.de, x.para), (total.get(calc.chaveDirigida(x.de, x.para)) ?? 0) + 1);
      assert.deepEqual(calc.usosDasArestas(e, e.latencia), total);
      let antes = 0;
      for (let t = 0; t <= e.latencia; t += e.latencia / 37) {
        const soma = [...calc.usosDasArestas(e, t).values()].reduce((a, b) => a + b, 0);
        assert.ok(soma >= antes, "nunca diminui com t");
        const est = estadoEm(e, t);
        assert.equal(soma, est.concluido ? e.passos.length : est.indice);
        antes = soma;
      }
    }
  }
});

test("usosDasArestas acende as mesmas arestas que arestasPercorridas (fonte da verdade)", () => {
  for (const p of perguntas) {
    for (const e of Object.values(p.execucoes)) {
      for (let t = 0; t <= e.latencia + 0.5; t += e.latencia / 23) {
        const { indice, concluido } = estadoEm(e, t);
        const acesas = new Set([...calc.usosDasArestas(e, t).keys()].map((k) => chaveAresta(...k.split(">"))));
        assert.deepEqual([...acesas].sort(), [...arestasPercorridas(e.passos, concluido ? e.passos.length : indice)].sort());
      }
    }
  }
});

test("impactosEm: a onda começa na chegada e dura DURACAO_IMPACTO", () => {
  const e = { latencia: 4, passos: [passo("u", "a", "pergunta"), passo("a", "u", "resposta")] };
  assert.deepEqual(calc.impactosEm(e, 1.9), []);
  assert.deepEqual(calc.impactosEm(e, 2.1).map((i) => [i.no, i.indice]), [["a", 0]]);
  assert.ok(perto(calc.impactosEm(e, 2.1)[0].idade, 0.1));
  assert.deepEqual(calc.impactosEm(e, 2 + calc.DURACAO_IMPACTO), []);
  assert.deepEqual(calc.impactosEm(e, 4.2).map((i) => i.no), ["u"]);
});

test("momentosDaExecucao: revisão do verificador, delegações e resposta final, nos instantes gravados", () => {
  const p7 = perguntas.find((p) => p.id === 7);
  const v = p7.execucoes.langgraph_verificador;
  const d = v.latencia / v.passos.length;
  const mv = calc.momentosDaExecucao(v);
  assert.deepEqual(mv.map((m) => m.tipo), ["reprovacao", "revisao", "aprovacao", "resposta"]);
  assert.deepEqual(mv.map((m) => m.legenda), ["Verificador reprova o rascunho", "Verificador pede revisão",
    "Verificador aprova o rascunho", "Gerador entrega a resposta final"]);
  assert.ok(perto(mv[0].t, 6 * d) && perto(mv[1].t, 7 * d));
  assert.equal(mv[3].t, v.latencia);
  assert.ok(mv.every((m) => m.duracao >= calc.DURACAO_MOMENTO));
  const ms = calc.momentosDaExecucao(perguntas[0].execucoes.langgraph_supervisor);
  assert.deepEqual(ms.map((m) => m.legenda), ["Supervisor delega ao pesquisador de mercado",
    "Supervisor delega ao analista de imóveis", "Supervisor entrega a resposta final"]);
  const mu = calc.momentosDaExecucao(perguntas[0].execucoes.langgraph_unico);
  assert.deepEqual(mu.map((m) => m.legenda), ["Agente entrega a resposta final"]);
  // Em todo o benchmark: um momento de resposta por execução e um por veredito/revisão/delegação.
  for (const p of perguntas) {
    for (const e of Object.values(p.execucoes)) {
      const m = calc.momentosDaExecucao(e);
      const esperado = e.passos.filter((x) => ["delegacao", "veredito", "revisao", "resposta"].includes(x.tipo)).length;
      assert.equal(m.length, esperado);
      assert.equal(m.filter((x) => x.tipo === "resposta").length, 1);
    }
  }
});

test("momentoEm: o mais recente em cartaz, com a idade", () => {
  const ms = [{ t: 1, duracao: 2, legenda: "a" }, { t: 2, duracao: 2, legenda: "b" }];
  assert.equal(calc.momentoEm(ms, 0.5), null);
  assert.equal(calc.momentoEm(ms, 1.5).momento.legenda, "a");
  assert.equal(calc.momentoEm(ms, 2.5).momento.legenda, "b");
  assert.ok(perto(calc.momentoEm(ms, 2.5).idade, 0.5));
  assert.equal(calc.momentoEm(ms, 4), null);
});

test("focoDaCamera: neutro sem nada acontecendo; destaca momentos e quem segue trabalhando", () => {
  const e = (lat) => ({ latencia: lat, passos: [passo("u", "a", "pergunta"), passo("a", "u", "resposta")] });
  const ex = { a: e(4), b: e(10), c: e(10) };
  const vazio = { a: [], b: [], c: [] };
  assert.deepEqual(calc.focoDaCamera(ex, vazio, 1), { a: 0, b: 0, c: 0 });
  const comMomento = { ...vazio, c: [{ t: 1, duracao: 2 }] };
  const f = calc.focoDaCamera(ex, comMomento, 2);
  assert.equal(f.c, 1);
  assert.equal(f.a, 0);
  assert.ok(calc.focoDaCamera(ex, comMomento, 1.1).c < 1, "rampa de entrada");
  // Depois que `a` termina, b e c continuam: os dois ficam em destaque e `a` recua.
  const g = calc.focoDaCamera(ex, vazio, 6);
  assert.deepEqual(g, { a: 0, b: 1, c: 1 });
  assert.deepEqual(calc.focoDaCamera(ex, vazio, 11), { a: 0, b: 0, c: 0 });
  // Com dados reais o destaque fica sempre em [0, 1] e alguém fica em 0.
  const p = perguntas[0];
  const momentos = Object.fromEntries(Object.entries(execs(p)).map(([id, x]) => [id, calc.momentosDaExecucao(x)]));
  for (let t = 0; t < 25; t += 0.25) {
    const v = Object.values(calc.focoDaCamera(execs(p), momentos, t));
    assert.ok(v.every((x) => x >= 0 && x <= 1) && Math.min(...v) === 0);
  }
});

test("estiloDaMensagem: forma e cor distinguem o tipo de passo", () => {
  const casos = [
    [passo("u", "a", "pergunta"), "circulo", "neutro"],
    [passo("a", "u", "resposta"), "estrela", "neutro"],
    [passo("a", "m", "chamada_ferramenta"), "losango", "ferramenta"],
    [passo("m", "a", "retorno_ferramenta"), "anel", "ferramenta"],
    [passo("s", "p", "delegacao"), "seta", "arquitetura"],
    [passo("p", "s", "relatorio"), "quadrado", "arquitetura"],
    [passo("g", "v", "rascunho"), "quadrado", "arquitetura"],
    [passo("v", "g", "veredito", "Aprovado"), "circulo", "aprovado"],
    [passo("v", "g", "veredito", "Reprovado"), "circulo", "reprovado"],
    [passo("v", "g", "revisao"), "seta", "reprovado"],
  ];
  for (const [p, forma, cor] of casos) assert.deepEqual(calc.estiloDaMensagem(p), { forma, cor }, p.tipo);
});

test("textoDoBalao: só o conteúdo gravado, truncado", () => {
  const chamada = passo("a", "mcp", "chamada_ferramenta", "buscar_imoveis",
    '{"tipo_imovel": "casa", "cidade": "Natal", "preco_maximo": 350000, "ids": ["r1", "r2"]}');
  assert.deepEqual(calc.textoDoBalao(chamada), {
    tipo: "Chamada de ferramenta", titulo: "buscar_imoveis",
    corpo: "tipo_imovel: casa · cidade: Natal · preco_maximo: 350000 · ids: r1, r2", suave: false,
  });
  assert.deepEqual(calc.textoDoBalao(passo("mcp", "a", "retorno_ferramenta", "buscar_imoveis")), {
    tipo: "Retorno da ferramenta", titulo: "buscar_imoveis", corpo: "conteúdo do retorno não gravado", suave: true,
  });
  assert.equal(calc.textoDoBalao(passo("g", "v", "rascunho", "Rascunho")).corpo, "conteúdo não incluído no registro");
  const deleg = calc.textoDoBalao(passo("supervisor", "analista_financeiro", "delegacao", "Delegação: x", "Calcule."));
  assert.equal(deleg.titulo, "para o analista financeiro");
  assert.equal(deleg.corpo, "Calcule.");
  const longo = "palavra ".repeat(60);
  const t = calc.textoDoBalao(passo("u", "a", "pergunta", "Pergunta", longo), 50).corpo;
  assert.ok(t.length <= 50 && t.endsWith("…") && !t.includes("  "));
  const md = calc.textoDoBalao(passo("a", "u", "resposta", "Resposta", "- **Preço**: R$ 84.112,03\n- **Área**: 52 m²")).corpo;
  assert.equal(md, "Preço: R$ 84.112,03 Área: 52 m²");
  // Em todo o benchmark: nenhum balão fica vazio e nenhum passa do limite.
  for (const p of perguntas) {
    for (const e of Object.values(p.execucoes)) {
      for (const x of e.passos) {
        const b = calc.textoDoBalao(x, 110);
        assert.ok(b.corpo.length > 0 && b.corpo.length <= 110 && b.tipo);
      }
    }
  }
});

test("truncar: respeita o limite e não corta curto demais", () => {
  assert.equal(calc.truncar("  abc   def ", 20), "abc def");
  assert.equal(calc.truncar("abcdefghij", 5), "abcd…");
  assert.equal(calc.truncar("um dois tres quatro", 12), "um dois…");
});

test("placarEm: na mesma escala de tempo; no fim, os totais do JSON", () => {
  for (const p of perguntas) {
    const ex = execs(p);
    const max = Math.max(...Object.values(ex).map((e) => e.latencia));
    for (const e of Object.values(ex)) {
      const fim = calc.placarEm(e, max + 1, max);
      assert.equal(fim.tempo, e.latencia);
      assert.equal(fim.tokens, e.tokens_entrada + e.tokens_saida);
      assert.equal(fim.modelo, e.chamadas_modelo);
      assert.equal(fim.ferramentas, e.passos.filter((x) => x.tipo === "chamada_ferramenta").length);
      assert.equal(fim.chegou, true);
      assert.ok(perto(fim.fracao, e.latencia / max) && perto(fim.meta, e.latencia / max));
      const meio = calc.placarEm(e, e.latencia / 2, max);
      const c = contadoresEm(e, e.latencia / 2);
      assert.deepEqual([meio.modelo, meio.ferramentas, meio.tokens], [c.chamadasModelo, c.chamadasFerramenta, c.tokens]);
      assert.equal(meio.chegou, false);
      assert.equal(calc.placarEm(e, 0, max).fracao, 0);
    }
    assert.ok(Object.values(ex).some((e) => calc.placarEm(e, max, max).fracao === 1), "a mais lenta enche a pista");
  }
});

test("ordemDeChegada e viagem", () => {
  assert.deepEqual(calc.ordemDeChegada({ a: { latencia: 5 }, b: { latencia: 2 }, c: { latencia: 9 } }), { a: 2, b: 1, c: 3 });
  assert.deepEqual(calc.ordemDeChegada({ a: { latencia: 2 }, b: { latencia: 2 } }), { a: 1, b: 1 });
  assert.equal(calc.viagem(0), 0);
  assert.equal(calc.viagem(1), 1);
  assert.equal(calc.viagem(0.5), 0.5);
  assert.equal(calc.viagem(2), 1);
});

test("arestasDirigidas: pares de → para únicos, ordenados, sem laços", () => {
  const ex = [{ passos: [passo("a", "b", "x"), passo("b", "a", "x"), passo("a", "b", "x"), passo("c", "c", "x")] }];
  assert.deepEqual(calc.arestasDirigidas(ex), [["a", "b"], ["b", "a"]]);
  assert.equal(calc.arestasDirigidas(perguntas.map((p) => p.execucoes.langgraph_supervisor)).length, 14);
});
