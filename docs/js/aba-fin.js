// Aba "Financiamento" da ficha: parâmetros, resultado da simulação e gráfico das parcelas.
import { h } from "./dom.js";
import { serieParcelas, simular } from "./financiamento.js";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const PADRAO = { entrada_pct: 20, prazo_meses: 360, taxa_juros_anual_pct: 10.5, sistema: "SAC" };
const PONTOS_GRAFICO = 60;
const NOTA_SEM_INFORMACAO = "O anúncio não informa se aceita financiamento; simulação estimada.";

const item = (rotulo, valor) => h("div", { class: "ficha-num" }, h("dt", {}, rotulo), h("dd", {}, valor));
const textoPrazo = (meses) =>
  meses % 12 === 0 ? `${meses} meses (${meses / 12} ${meses === 12 ? "ano" : "anos"})` : `${meses} meses`;
const token = (nome) => getComputedStyle(document.documentElement).getPropertyValue(nome).trim();

/** Cores do gráfico lidas dos tokens do tema ativo (na criação e a cada evento "tema"). */
function pintarGrafico({ data, options }) {
  const cor = token("--destaque");
  const suave = token("--texto-suave");
  const borda = token("--borda");
  Object.assign(data.datasets[0], { borderColor: cor, backgroundColor: cor });
  for (const eixo of Object.values(options.scales)) {
    eixo.title.color = suave;
    eixo.ticks.color = suave;
    eixo.grid.color = borda;
  }
}

/** Linhas de custos de aquisição: ITBI/registro e, em leilão, a comissão do leiloeiro. */
function linhasDeCustos(r, leilao) {
  const linhas = [item("ITBI e registro (4,5%)", moeda.format(r.itbi_registro_est_brl))];
  if (leilao) linhas.push(item("Comissão do leiloeiro (5%)", moeda.format(r.comissao_leiloeiro_brl)));
  return linhas;
}

/**
 * Liga a aba Financiamento: redesenha em `#aba-fin` a cada seleção. Os parâmetros digitados
 * valem para os próximos imóveis até a página ser recarregada.
 */
export function criarAbaFin({ ouvir }) {
  const params = { ...PADRAO };
  let grafico = null;

  const destruirGrafico = () => {
    grafico?.destroy();
    grafico = null;
  };

  function desenharBloqueado(painel, im) {
    const r = simular({ preco: im.preco, aceita_financiamento: false, leilao: im.leilao });
    painel.replaceChildren(
      h("p", { class: "fin-aviso", role: "note" },
        "Este imóvel da Caixa não aceita financiamento bancário; a compra deve ser feita integralmente com recursos próprios."),
      h("dl", { class: "ficha-grade fin-resumo" },
        item("Preço", moeda.format(im.preco)),
        ...linhasDeCustos(r, im.leilao),
        item("Custo total à vista", moeda.format(r.custo_total_a_vista_brl))),
    );
  }

  function desenhar(im) {
    const painel = document.getElementById("aba-fin");
    if (!painel) return;
    destruirGrafico();
    if (im.aceita_financiamento === false) {
      desenharBloqueado(painel, im);
      return;
    }

    const entrada = h("input", { type: "range", id: "fin-entrada", min: 0, max: 90, step: 5, value: params.entrada_pct });
    const prazo = h("input", { type: "range", id: "fin-prazo", min: 12, max: 420, step: 12, value: params.prazo_meses });
    const taxa = h("input", {
      type: "number", id: "fin-taxa", min: 0, max: 35, step: 0.1, value: params.taxa_juros_anual_pct, inputmode: "decimal",
    });
    const saidaEntrada = h("output", { for: "fin-entrada" });
    const saidaPrazo = h("output", { for: "fin-prazo" });
    const sistemas = ["SAC", "PRICE"].map((nome) => h("button", {
      type: "button", "data-sistema": nome, "aria-pressed": String(params.sistema === nome),
      onclick: () => { params.sistema = nome; atualizar(); },
    }, nome));
    const resultado = h("div", { class: "fin-resultado", "aria-live": "polite" });
    const canvas = h("canvas", { role: "img" });
    const legenda = h("p", { class: "ficha-suave" });

    function atualizar() {
      saidaEntrada.textContent = `${params.entrada_pct}%`;
      saidaPrazo.textContent = textoPrazo(params.prazo_meses);
      for (const b of sistemas) b.setAttribute("aria-pressed", String(b.dataset.sistema === params.sistema));
      const r = simular({ preco: im.preco, aceita_financiamento: im.aceita_financiamento, leilao: im.leilao, ...params });
      if (r.erro) {
        resultado.replaceChildren(h("p", { class: "fin-erro", role: "alert" }, r.erro));
        atualizarGrafico([]);
        return;
      }
      resultado.replaceChildren(
        h("dl", { class: "ficha-grade fin-resumo" },
          item("Primeira parcela", moeda.format(r.primeira_parcela_brl)),
          item("Última parcela", moeda.format(r.ultima_parcela_brl)),
          item("Total de juros", moeda.format(r.total_juros_brl)),
          item("Total pago no financiamento", moeda.format(r.total_pago_financiamento_brl))),
        h("h4", { class: "fin-subtitulo" }, "Desembolso inicial"),
        h("p", { class: "fin-desembolso" }, moeda.format(r.desembolso_inicial_total_brl)),
        h("dl", { class: "ficha-grade ficha-grade-pequena fin-resumo" },
          item(`Entrada (${params.entrada_pct}%)`, moeda.format(r.valor_entrada_brl)),
          ...linhasDeCustos(r, im.leilao),
          item("Valor financiado", moeda.format(r.valor_financiado_brl))),
      );
      atualizarGrafico(serieParcelas(r, PONTOS_GRAFICO), r);
    }

    function atualizarGrafico(serie, r) {
      canvas.setAttribute("aria-label", r
        ? `Parcela mensal ao longo de ${params.prazo_meses} meses, sistema ${params.sistema}: de ${moeda.format(r.primeira_parcela_brl)} a ${moeda.format(r.ultima_parcela_brl)}.`
        : "Gráfico indisponível para os parâmetros atuais.");
      legenda.textContent = r ? `Parcela mensal (${params.sistema}), mês a mês.` : "";
      if (typeof Chart === "undefined") return;
      const rotulos = serie.map((p) => p.mes);
      const valores = serie.map((p) => Math.round(p.parcela * 100) / 100);
      if (grafico) {
        grafico.data.labels = rotulos;
        grafico.data.datasets[0].data = valores;
        grafico.update("none");
        return;
      }
      const config = {
        type: "line",
        data: {
          labels: rotulos,
          datasets: [{ data: valores, borderWidth: 2, pointRadius: 0, tension: 0 }],
        },
        options: {
          animation: false,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: (itens) => `Mês ${itens[0].label}`,
                label: (c) => moeda.format(c.parsed.y),
              },
            },
          },
          scales: {
            x: {
              title: { display: true, text: "Mês" },
              ticks: { maxTicksLimit: 7 },
              grid: {},
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: "Parcela (R$)" },
              ticks: { callback: (v) => v.toLocaleString("pt-BR") },
              grid: {},
            },
          },
        },
      };
      pintarGrafico(config);
      grafico = new Chart(canvas, config);
    }

    entrada.addEventListener("input", () => { params.entrada_pct = Number(entrada.value); atualizar(); });
    prazo.addEventListener("input", () => { params.prazo_meses = Number(prazo.value); atualizar(); });
    taxa.addEventListener("input", () => {
      // Campo vazio vira NaN: a simulação devolve o erro de faixa em vez de usar um valor inventado.
      params.taxa_juros_anual_pct = taxa.value === "" ? Number.NaN : Number(taxa.value);
      atualizar();
    });

    const filhos = [
      im.aceita_financiamento == null ? h("p", { class: "fin-nota" }, NOTA_SEM_INFORMACAO) : null,
      h("div", { class: "campo" }, h("label", { for: "fin-entrada" }, "Entrada ", saidaEntrada), entrada),
      h("div", { class: "campo" }, h("label", { for: "fin-prazo" }, "Prazo ", saidaPrazo), prazo),
      h("div", { class: "campo" }, h("label", { for: "fin-taxa" }, "Taxa de juros ao ano (%)"), taxa),
      h("div", { class: "campo" },
        h("span", { class: "campo-rotulo" }, "Sistema de amortização"),
        h("div", { class: "segmentado", role: "group", "aria-label": "Sistema de amortização" }, ...sistemas)),
      resultado,
      h("div", { class: "fin-grafico" }, canvas),
      legenda,
    ];
    painel.replaceChildren(...filhos.filter((f) => f != null));
    atualizar();
  }

  ouvir("selecao", (im) => {
    destruirGrafico();
    if (im) desenhar(im);
  });
  ouvir("tema", () => {
    if (!grafico) return;
    pintarGrafico(grafico);
    grafico.update("none");
  });
}
