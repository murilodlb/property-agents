// Arena dos agentes: cartões por arquitetura, gráficos, matriz por categoria e o replay animado.
import { nomeCategoria } from "./arena-calc.js";
import { corArq, criarReplay } from "./arena-replay.js";

const inteiro = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const umaCasa = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const decimal2 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const token = (nome) => getComputedStyle(document.documentElement).getPropertyValue(nome).trim();

function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...filhos.filter((f) => f != null));
  return el;
}

function textoIntroducao(benchmark) {
  const nPerguntas = benchmark.perguntas.length;
  const nRespostas = benchmark.sistemas.reduce((soma, s) => soma + s.execucoes, 0);
  return `Três arquiteturas de agentes — um agente único, um gerador com verificador e um supervisor `
    + `com especialistas — responderam às mesmas ${nPerguntas} perguntas sobre estes imóveis, com o mesmo `
    + `modelo local e as mesmas ferramentas MCP. Um juiz automático avaliou as ${nRespostas} respostas; `
    + "abaixo estão os resultados e um replay de como cada arquitetura conversou.";
}

function criarCartao(s) {
  const item = (rotulo, valor) => h("div", {}, h("dt", {}, rotulo), h("dd", {}, valor));
  return h("article", { class: "arena-cartao", style: `--cor-arq: var(${corArq(s.id)})` },
    h("h3", { class: "cartao-nome" }, s.nome),
    h("p", { class: "cartao-agentes" }, `${s.num_agentes} ${s.num_agentes === 1 ? "agente" : "agentes"}`),
    h("p", { class: "cartao-acerto" },
      h("strong", {}, `${s.acertos}/${s.execucoes} · ${decimal.format(s.taxa_acerto)}%`),
      h("span", {}, "respostas corretas")),
    h("dl", { class: "cartao-numeros" },
      item("Alucinação", `${decimal.format(s.taxa_alucinacao)}%`),
      item("Latência média", `${umaCasa.format(s.latencia_media)} s`),
      item("Tokens médios", inteiro.format(s.tokens_medios)),
      item("Chamadas ao modelo", decimal2.format(s.chamadas_modelo_media))));
}

// Rótulo direto ao lado de cada ponto, no lugar de uma legenda separada.
const rotulosDiretos = {
  id: "rotulosDiretos",
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    ctx.save();
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    chart.data.datasets.forEach((ds, i) => {
      const ponto = chart.getDatasetMeta(i).data[0];
      if (!ponto) return;
      const direita = ponto.x < chart.chartArea.right - 140;
      ctx.textAlign = direita ? "left" : "right";
      ctx.fillStyle = ds.borderColor;
      ctx.fillText(ds.label, ponto.x + (direita ? 12 : -12), ponto.y);
    });
    ctx.restore();
  },
};

function criarDispersao(benchmark, pai) {
  const canvas = h("canvas", { role: "img" });
  const caixa = h("div", { class: "arena-grafico" }, canvas);
  const segmentado = h("div", { class: "segmentado arena-eixo", role: "group", "aria-label": "Eixo horizontal" });
  // A figura entra no DOM antes do Chart.js, para ele medir o tamanho do contêiner.
  pai.prepend(h("figure", { class: "arena-figura" },
    h("figcaption", {}, h("span", {}, "Acerto × custo"), segmentado), caixa));
  const eixos = {
    tokens: { campo: "tokens_medios", titulo: "Tokens médios por resposta", fmt: (v) => inteiro.format(v) },
    latencia: { campo: "latencia_media", titulo: "Latência média (s)", fmt: (v) => `${decimal.format(v)} s` },
  };
  let eixo = "tokens";
  const descrever = () => canvas.setAttribute("aria-label", `Taxa de acerto versus ${eixos[eixo].titulo.toLowerCase()}: `
    + benchmark.sistemas.map((s) => `${s.nome} ${decimal.format(s.taxa_acerto)}% com ${eixos[eixo].fmt(s[eixos[eixo].campo])}`)
      .join("; "));
  const texto = token("--texto-suave");
  const grade = token("--borda");
  const grafico = new Chart(canvas, {
    type: "scatter",
    data: {
      datasets: benchmark.sistemas.map((s) => ({
        label: s.nome,
        data: [{ x: s.tokens_medios, y: s.taxa_acerto }],
        backgroundColor: token(corArq(s.id)),
        borderColor: token(corArq(s.id)),
        pointRadius: 8,
        pointHoverRadius: 10,
      })),
    },
    options: {
      maintainAspectRatio: false,
      layout: { padding: { right: 16, top: 8 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => `${c.dataset.label}: ${decimal.format(c.parsed.y)}% · ${eixos[eixo].fmt(c.parsed.x)}`,
          },
        },
      },
      scales: {
        x: {
          grace: "25%",
          title: { display: true, text: eixos[eixo].titulo, color: texto },
          ticks: { color: texto, callback: (v) => eixos[eixo].fmt(v) },
          grid: { color: grade },
        },
        y: {
          suggestedMin: 50, suggestedMax: 75,
          title: { display: true, text: "Taxa de acerto (%)", color: texto },
          ticks: { color: texto, callback: (v) => `${v}%` },
          grid: { color: grade },
        },
      },
    },
    plugins: [rotulosDiretos],
  });
  const botoes = Object.keys(eixos).map((chave) => h("button", {
    type: "button", "aria-pressed": String(chave === eixo),
    onclick: () => {
      eixo = chave;
      botoes.forEach((b, i) => b.setAttribute("aria-pressed", String(Object.keys(eixos)[i] === eixo)));
      grafico.data.datasets.forEach((ds, i) => { ds.data[0].x = benchmark.sistemas[i][eixos[eixo].campo]; });
      grafico.options.scales.x.title.text = eixos[eixo].titulo;
      grafico.update();
      descrever();
    },
  }, chave === "tokens" ? "Tokens" : "Latência"));
  segmentado.append(...botoes);
  descrever();
}

function criarMatriz(benchmark) {
  const cabecalho = h("tr", {}, h("th", { scope: "col" }, "Categoria"),
    ...benchmark.sistemas.map((s) => h("th", { scope: "col", style: `--cor-arq: var(${corArq(s.id)})` }, s.nome)));
  const linhas = benchmark.categorias.map((c) => h("tr", {},
    h("th", { scope: "row" }, nomeCategoria(c.categoria)),
    ...benchmark.sistemas.map((s) => {
      const n = c.acertos[s.id];
      const taxa = c.total ? n / c.total : 0;
      return h("td", {
        style: `--cor-arq: var(${corArq(s.id)}); --taxa: ${Math.round(taxa * 100)}%`,
        title: `${s.nome}: ${n} de ${c.total} (${decimal.format(taxa * 100)}%)`,
      }, `${n}/${c.total}`);
    })));
  return h("figure", { class: "arena-figura" },
    h("figcaption", {}, h("span", {}, "Acertos por categoria de pergunta")),
    h("div", { class: "arena-matriz-caixa" },
      h("table", { class: "arena-matriz" }, h("thead", {}, cabecalho), h("tbody", {}, ...linhas))));
}

/**
 * Monta a Arena em `container` (#arena-corpo) a partir de data/benchmark.json.
 * `deps` = { estado, emitir } de main.js, para levar os imóveis citados ao mapa.
 */
export function criarArena(container, benchmark, deps) {
  const intro = container.closest("section")?.querySelector(".arena-texto");
  if (intro) intro.textContent = textoIntroducao(benchmark);
  const graficos = h("div", { class: "arena-graficos" }, criarMatriz(benchmark));
  container.replaceChildren(
    h("div", { class: "arena-cartoes" }, ...benchmark.sistemas.map(criarCartao)),
    graficos,
    h("section", { class: "arena-replay", "aria-label": "Replay da comunicação entre os agentes" }),
  );
  if (typeof Chart === "function") criarDispersao(benchmark, graficos);
  criarReplay(container.querySelector(".arena-replay"), benchmark, deps);
}

/** Mensagem exibida no lugar da Arena quando benchmark.json não carrega. */
export function mostrarErroArena(container) {
  container.replaceChildren(h("p", { class: "arena-erro", role: "status" },
    "Não foi possível carregar os resultados do benchmark."));
}
