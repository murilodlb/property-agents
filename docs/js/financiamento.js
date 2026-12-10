// Simulação de compra (porte de simular_compra_financiamento do servidor MCP). Sem dependências.

const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

/** Simula custos cartoriais e financiamento SAC/PRICE; devolve { erro } se parâmetros inválidos. */
export function simular({
  preco,
  aceita_financiamento,
  leilao,
  entrada_pct = 20,
  prazo_meses = 360,
  taxa_juros_anual_pct = 10.5,
  sistema = "SAC",
}) {
  if (!(entrada_pct >= 0 && entrada_pct < 100))
    return { erro: "entrada_pct deve estar entre 0 (inclusive) e 100 (exclusive)." };
  if (!(prazo_meses >= 1 && prazo_meses <= 420)) return { erro: "prazo_meses deve estar entre 1 e 420 meses." };
  if (!(taxa_juros_anual_pct >= 0 && taxa_juros_anual_pct <= 35))
    return { erro: "taxa_juros_anual_pct deve estar entre 0 e 35%." };
  const sist = String(sistema).trim().toUpperCase();
  if (sist !== "SAC" && sist !== "PRICE") return { erro: "sistema deve ser 'SAC' ou 'PRICE'." };

  const itbi = round2(preco * 0.045);
  const comissao = leilao ? round2(preco * 0.05) : 0;
  const base = {
    preco_brl: round2(preco),
    itbi_registro_est_brl: itbi,
    comissao_leiloeiro_brl: comissao,
    custo_total_a_vista_brl: round2(preco + itbi + comissao),
    aceita_financiamento: aceita_financiamento ?? null,
    sistema: sist,
    entrada_pct,
    prazo_meses,
    taxa_juros_anual_pct,
  };

  if (aceita_financiamento === false) {
    return {
      ...base,
      financiamento_permitido: false,
      valor_entrada_brl: null,
      valor_financiado_brl: null,
      desembolso_inicial_total_brl: null,
      primeira_parcela_brl: null,
      ultima_parcela_brl: null,
      total_juros_brl: null,
      total_pago_financiamento_brl: null,
      aviso: "Este imóvel da Caixa NÃO aceita financiamento bancário; a compra deve ser feita integralmente com recursos próprios.",
    };
  }

  const entrada = round2(preco * (entrada_pct / 100));
  const financiado = round2(preco - entrada);
  const taxa = taxa_juros_anual_pct / 100 / 12;
  let primeira, ultima, juros, total;
  if (sist === "SAC") {
    const amortizacao = financiado / prazo_meses;
    primeira = round2(amortizacao + financiado * taxa);
    ultima = round2(amortizacao + amortizacao * taxa);
    juros = round2((financiado * taxa * (prazo_meses + 1)) / 2);
    total = round2(financiado + juros);
  } else {
    let pmt;
    if (taxa > 0) {
      const fator = (1 + taxa) ** prazo_meses;
      pmt = (financiado * (taxa * fator)) / (fator - 1);
    } else {
      pmt = financiado / prazo_meses;
    }
    primeira = round2(pmt);
    ultima = round2(pmt);
    total = round2(pmt * prazo_meses);
    juros = round2(total - financiado);
  }
  return {
    ...base,
    financiamento_permitido: true,
    valor_entrada_brl: entrada,
    valor_financiado_brl: financiado,
    desembolso_inicial_total_brl: round2(entrada + itbi + comissao),
    primeira_parcela_brl: primeira,
    ultima_parcela_brl: ultima,
    total_juros_brl: juros,
    total_pago_financiamento_brl: total,
    aviso:
      aceita_financiamento === true
        ? null
        : "Simulação estimada: o anúncio da imobiliária não informa elegibilidade a financiamento bancário; confirme diretamente com o anunciante.",
  };
}

/** Série [{ mes, parcela }] amostrada (inclui o primeiro e o último mês) para o gráfico. */
export function serieParcelas(resultado, pontos = 60) {
  if (!resultado.financiamento_permitido) return [];
  const n = resultado.prazo_meses;
  const financiado = resultado.valor_financiado_brl;
  const taxa = resultado.taxa_juros_anual_pct / 100 / 12;
  const parcela = (mes) =>
    resultado.sistema === "SAC"
      ? financiado / n + (financiado - (financiado / n) * (mes - 1)) * taxa
      : resultado.primeira_parcela_brl;
  const qtd = Math.max(1, Math.min(pontos, n));
  const meses = new Set();
  for (let i = 0; i < qtd; i++) meses.add(qtd === 1 ? 1 : 1 + Math.round((i * (n - 1)) / (qtd - 1)));
  return [...meses].map((mes) => ({ mes, parcela: parcela(mes) }));
}
