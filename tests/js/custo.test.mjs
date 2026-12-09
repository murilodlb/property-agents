import test from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORIAS,
  centavosQueSomam,
  composicao,
  familiaModelo,
  formatarCompacto,
  formatarDia,
  formatarDuracao,
  formatarFracao,
  formatarInstante,
  formatarPeriodo,
  formatarPreco,
  formatarTokens,
  formatarUSD,
  formatarUSD4,
  nomeModelo,
  ordenarModelos,
  resumoModelos,
} from "../../docs/js/custo-calc.js";

const custo = (o) => ({ ...o, total: Object.values(o).reduce((s, v) => s + v, 0) });
const modelo = (tokens, c) => ({
  requisicoes: 1,
  ...tokens,
  tokens: Object.values(tokens).reduce((s, v) => s + v, 0),
  custo: c,
});
// Dados sintéticos no formato de docs/data/custo.json.
const DADOS = {
  por_modelo: {
    "claude-haiku-5-5": modelo(
      { entrada: 0, cache_escrita_5m: 0, cache_escrita_1h: 0, cache_leitura: 100, saida: 0 },
      custo({ entrada: 0, cache_escrita_5m: 0, cache_escrita_1h: 0, cache_leitura: 0.335, saida: 0 }),
    ),
    "claude-opus-5-5": modelo(
      { entrada: 10, cache_escrita_5m: 20, cache_escrita_1h: 0, cache_leitura: 900, saida: 70 },
      custo({ entrada: 0, cache_escrita_5m: 1, cache_escrita_1h: 0, cache_leitura: 2.335, saida: 3 }),
    ),
    "modelo-x": modelo(
      { entrada: 0, cache_escrita_5m: 0, cache_escrita_1h: 0, cache_leitura: 0, saida: 0 },
      null,
    ),
    "claude-fable-5-2": modelo(
      { entrada: 0, cache_escrita_5m: 0, cache_escrita_1h: 0, cache_leitura: 0, saida: 0 },
      custo({ entrada: 0, cache_escrita_5m: 0, cache_escrita_1h: 0, cache_leitura: 0, saida: 0.33 }),
    ),
  },
  totais: { tokens: 1100, custo: { total: 7 } },
};

test("formatação pt-BR de tokens, dólares, frações e preços", () => {
  assert.equal(formatarTokens(192768019), "192.768.019");
  assert.equal(formatarCompacto(187_000_000), "187 mi");
  assert.equal(formatarCompacto(192_768_019), "192,8 mi");
  assert.equal(formatarCompacto(1137), "1,1 mil");
  assert.equal(formatarUSD(1234.56), "US$ 1.234,56");
  assert.equal(formatarUSD(0.004), "US$ 0,00");
  assert.equal(formatarUSD4(24.73012), "US$ 24,7301");
  assert.equal(formatarFracao(0.4154), "41,5%");
  assert.equal(formatarFracao(0.0004), "< 0,1%");
  assert.equal(formatarFracao(0), "0%");
  assert.equal(formatarPreco(0.2), "0,20");
  assert.equal(formatarPreco(0.125), "0,125");
  assert.equal(formatarPreco(40), "40,00");
});

test("nome, família e ordem fixa dos modelos", () => {
  assert.equal(nomeModelo("claude-opus-5-5"), "Opus 5.5");
  assert.equal(nomeModelo("claude-fable-5-2"), "Fable 5.2");
  assert.equal(nomeModelo("modelo-x"), "modelo-x");
  assert.equal(familiaModelo("claude-haiku-5-5"), "haiku");
  assert.equal(familiaModelo("claude-novo-1-0"), "outro");
  assert.deepEqual(ordenarModelos(DADOS.por_modelo),
    ["claude-fable-5-2", "claude-opus-5-5", "claude-haiku-5-5", "modelo-x"]);
});

test("composição por categoria: totais, frações e larguras relativas à maior linha", () => {
  const tokens = composicao(DADOS, "tokens");
  assert.deepEqual(tokens.map((l) => l.categoria), CATEGORIAS.map((c) => c.id));
  const leitura = tokens.find((l) => l.categoria === "cache_leitura");
  assert.equal(leitura.total, 1000);
  assert.equal(leitura.largura, 1);
  assert.ok(Math.abs(leitura.fracao - 1000 / 1100) < 1e-12);
  assert.deepEqual(leitura.partes.map((p) => p.familia), ["fable", "opus", "haiku", "outro"]);
  assert.ok(Math.abs(leitura.partes[1].largura - 0.9) < 1e-12);
  assert.ok(Math.abs(tokens.reduce((s, l) => s + l.fracao, 0) - 1) < 1e-12);

  const usd = composicao(DADOS, "custo");
  const saida = usd.find((l) => l.categoria === "saida");
  assert.ok(Math.abs(saida.total - 3.33) < 1e-12);
  // Modelo sem preço entra com 0 no custo, sem quebrar a série.
  assert.equal(saida.partes[3].valor, 0);
  // No custo, a maior linha é a saída, não a leitura de cache.
  assert.equal(saida.largura, 1);
  assert.ok(Math.abs(usd.find((l) => l.categoria === "cache_leitura").largura - 2.67 / 3.33) < 1e-12);
});

test("centavos por modelo somam exatamente o total exibido", () => {
  // 0,335 + 3,335 + 0,33 = 4,00; arredondados um a um dariam 0,34 + 3,34 + 0,33 = 4,01.
  const r = centavosQueSomam([0.335, 3.335, 0.33], 4.0);
  assert.equal(Math.round(r.reduce((s, v) => s + v, 0) * 100), 400);
  for (const [i, v] of [0.335, 3.335, 0.33].entries()) assert.ok(Math.abs(r[i] - v) <= 0.01);
  assert.deepEqual(centavosQueSomam([1.25, 2.5], 3.75), [1.25, 2.5]);
});

test("resumo por modelo: custo nulo sem preço e centavos conciliados", () => {
  const r = resumoModelos({ ...DADOS, totais: { tokens: 1100, custo: { total: 7 } } });
  assert.deepEqual(r.map((m) => m.nome), ["Fable 5.2", "Opus 5.5", "Haiku 5.5", "modelo-x"]);
  assert.equal(r[3].custo, null);
  assert.equal(r[3].custoExibido, null);
  const soma = r.filter((m) => m.custoExibido != null).reduce((s, m) => s + m.custoExibido, 0);
  assert.equal(Math.round(soma * 100), 700);
  assert.ok(Math.abs(r[1].fracaoTokens - 1000 / 1100) < 1e-12);
});

test("período e duração no horário do RN (UTC−3)", () => {
  const mesmoDia = { inicio: "2026-12-09T18:11:14Z", fim: "2026-12-09T21:34:43Z" };
  assert.equal(formatarPeriodo(mesmoDia), "9 de dez. de 2026, 15:11 às 18:34");
  assert.equal(formatarDuracao(mesmoDia), "3 h 23 min");
  // 01:00 UTC do dia 10 ainda é dia 9 no RN.
  assert.equal(formatarPeriodo({ inicio: "2026-12-09T18:00:00Z", fim: "2026-12-10T01:00:00Z" }),
    "9 de dez. de 2026, 15:00 às 22:00");
  assert.equal(formatarPeriodo({ inicio: "2026-12-07T13:00:00Z", fim: "2026-12-09T21:34:00Z" }),
    "7 de dez. de 2026, 10:00 a 9 de dez. de 2026, 18:34");
  assert.equal(formatarDuracao({ inicio: "2026-12-07T13:00:00Z", fim: "2026-12-09T21:34:00Z" }),
    "2 dias e 8 h");
  assert.equal(formatarDuracao({ inicio: "2026-12-09T18:00:00Z", fim: "2026-12-09T18:45:00Z" }), "45 min");
  assert.equal(formatarPeriodo(null), "—");
  assert.equal(formatarInstante("2026-12-10T01:30:00Z"), "9 de dez. de 2026, 22:30");
  assert.equal(formatarDia("2026-12-09"), "9 de dez. de 2026");
});
