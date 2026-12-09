import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { simular, serieParcelas } from "../../docs/js/financiamento.js";

const ref = JSON.parse(readFileSync(new URL("./referencia.json", import.meta.url)));
const CAMPOS = ["itbi_registro_est_brl", "comissao_leiloeiro_brl", "custo_total_a_vista_brl",
  "valor_entrada_brl", "valor_financiado_brl", "desembolso_inicial_total_brl",
  "primeira_parcela_brl", "ultima_parcela_brl", "total_juros_brl", "total_pago_financiamento_brl"];

test("simular confere com a ferramenta MCP", () => {
  for (const c of ref.financiamento) {
    const r = simular(c.entrada);
    assert.equal(r.financiamento_permitido, c.saida.financiamento_permitido);
    for (const k of CAMPOS)
      if (c.saida[k] == null) assert.equal(r[k] ?? null, null, k);
      else assert.ok(Math.abs(r[k] - c.saida[k]) <= 0.01, `${k}: ${r[k]} vs ${c.saida[k]}`);
  }
});

test("validações e série", () => {
  assert.ok(simular({ preco: 1e5, entrada_pct: 100 }).erro);
  assert.ok(simular({ preco: 1e5, prazo_meses: 421 }).erro);
  assert.ok(simular({ preco: 1e5, taxa_juros_anual_pct: 36 }).erro);
  const sac = simular({ preco: 200000, aceita_financiamento: true, leilao: false });
  const serie = serieParcelas(sac, 12);
  assert.equal(serie[0].mes, 1);
  assert.equal(serie.at(-1).mes, 360);
  assert.ok(Math.abs(serie[0].parcela - sac.primeira_parcela_brl) < 0.01);
  assert.ok(Math.abs(serie.at(-1).parcela - sac.ultima_parcela_brl) < 0.01);
  assert.ok(serie[0].parcela > serie.at(-1).parcela);
});
