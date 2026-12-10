// Sobreposições HTML do palco: balão de fala do passo atual (texto gravado, via textContent),
// legenda dos momentos, selo do veredito do juiz e o quadro-resumo ao fim das três execuções.
// Tudo é posicionado a partir do viewBox (transform, sem recalcular layout) e derivado de t.
import { FAIXAS, caixaDoBalao } from "./arena-palco-geo.js";
import { ordemDeChegada, textoDoBalao } from "./arena-palco-calc.js";
import { corArq, formatarSegundos } from "./arena-calc.js";
import { duracaoPasso } from "./replay.js";
import { h } from "./dom.js";

/** Nomes dos vereditos do juiz, como aparecem no selo e no registro. */
export const NOMES_VEREDITO = { correta: "Correta", parcial: "Parcial", incorreta: "Incorreta", alucinacao: "Alucinação" };
const SIMBOLO_MOMENTO = { delegacao: "➜", reprovacao: "✕", revisao: "↺", aprovacao: "✓", resposta: "★" };
const inteiro = new Intl.NumberFormat("pt-BR");

const suave = (x) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

// Escreve só quando muda: evita invalidar estilo a cada quadro.
function definirEstilo(el, prop, valor) {
  if (el.style[prop] !== valor) el.style[prop] = valor;
}

function criarBalao() {
  const tipo = h("span", { class: "balao-tipo" });
  const titulo = h("span", { class: "balao-titulo" });
  const corpo = h("span", { class: "balao-corpo" });
  const el = h("div", { class: "balao", "aria-hidden": "true" }, tipo, titulo, corpo);
  return { el, tipo, titulo, corpo, chave: null };
}

/**
 * Cria as sobreposições dentro de `sobre` (um div absoluto do tamanho da cena).
 * Devolve { definir(pergunta), desenhar(quadro) }.
 */
export function criarSobreposicoes(sobre, sistemas) {
  const itens = new Map();
  for (const s of sistemas) {
    const balao = criarBalao();
    const momento = h("p", { class: "momento", "aria-hidden": "true" },
      h("span", { class: "momento-simbolo" }), h("span", { class: "momento-texto" }));
    const selo = h("div", { class: "selo-palco", "aria-hidden": "true" },
      h("span", { class: "selo-rotulo" }, "Juiz"), h("strong", { class: "selo-valor" }));
    for (const el of [balao.el, momento, selo]) el.style.setProperty("--cor-arq", `var(${corArq(s.id)})`);
    sobre.append(balao.el, momento, selo);
    itens.set(s.id, { balao, momento, selo, chaveMomento: null, chaveSelo: null });
  }

  const tituloResumo = h("h4", { class: "resumo-titulo", id: "palco-resumo-titulo" });
  const corpoResumo = h("tbody");
  let resumoFechado = false;
  const resumo = h("div", { class: "palco-resumo", role: "group", "aria-labelledby": "palco-resumo-titulo", hidden: true },
    h("div", { class: "resumo-cabeca" }, tituloResumo,
      h("button", {
        type: "button", class: "resumo-fechar", "aria-label": "Fechar o resumo",
        onclick: () => {
          resumoFechado = true;
          resumo.hidden = true;
        },
      }, "×")),
    h("table", { class: "resumo-tabela" },
      h("thead", {}, h("tr", {}, ...["Arquitetura", "Juiz", "Tempo", "Tokens", "Chegada"]
        .map((c) => h("th", { scope: "col" }, c)))),
      corpoResumo));
  sobre.append(resumo);

  /** Prepara o resumo da pergunta e limpa os balões. */
  function definir(pergunta) {
    const ex = Object.fromEntries(sistemas.map((s) => [s.id, pergunta.execucoes[s.id]]));
    const ordem = ordemDeChegada(ex);
    tituloResumo.textContent = `Resumo da pergunta ${pergunta.id}`;
    corpoResumo.replaceChildren(...sistemas.map((s) => {
      const e = ex[s.id];
      return h("tr", { style: `--cor-arq: var(${corArq(s.id)})` },
        h("th", { scope: "row" }, h("span", { class: "resumo-ponto", "aria-hidden": "true" }), s.nome),
        h("td", {}, h("span", { class: `resumo-veredito veredito-${e.veredito}` }, NOMES_VEREDITO[e.veredito] ?? e.veredito)),
        h("td", {}, formatarSegundos(e.latencia)),
        h("td", {}, inteiro.format(e.tokens_entrada + e.tokens_saida)),
        h("td", {}, `${ordem[s.id]}º`));
    }));
    resumoFechado = false;
    resumo.hidden = true;
    for (const item of itens.values()) {
      item.balao.chave = null;
      item.chaveMomento = null;
      item.chaveSelo = null;
    }
  }

  function balaoDe(item, k, quadro, px) {
    const { balao } = item;
    const { execucao, estado } = k;
    const indice = estado.concluido ? execucao.passos.length - 1 : estado.indice;
    const passo = execucao.passos[indice];
    const chave = `${indice}`;
    if (balao.chave !== chave) {
      const texto = textoDoBalao(passo);
      balao.tipo.textContent = texto.tipo;
      balao.titulo.textContent = texto.titulo;
      balao.titulo.hidden = !texto.titulo;
      balao.corpo.textContent = texto.corpo;
      balao.el.classList.toggle("suave", texto.suave);
      balao.el.dataset.tipo = passo.tipo;
      balao.el.dataset.rotulo = passo.rotulo === "Reprovado" ? "reprovado" : passo.rotulo === "Aprovado" ? "aprovado" : "";
      balao.chave = chave;
    }
    const caixa = caixaDoBalao(quadro.layout, k.id, passo.de, passo.para);
    const x = px.x(caixa.caixa.x0);
    let y = px.y(caixa.y);
    let ajuste = -50;
    if (caixa.lado === "abaixo") {
      y = px.y(caixa.caixa.y0);
      ajuste = 0;
    }
    if (caixa.lado === "acima") {
      y = px.y(caixa.caixa.y1);
      ajuste = -100;
    }
    const idade = estado.concluido ? Infinity : quadro.t - indice * duracaoPasso(execucao);
    const entrada = quadro.animar ? suave(idade / 0.18) : 1;
    const deslize = (1 - entrada) * 6;
    balao.el.dataset.lado = caixa.lado;
    definirEstilo(balao.el, "transform", `translate(${x.toFixed(1)}px, ${(y + deslize).toFixed(1)}px) translateY(${ajuste}%)`);
    balao.el.style.setProperty("--ponta", `${((caixa.x - caixa.caixa.x0) * px.escala).toFixed(1)}px`);
    definirEstilo(balao.el, "opacity", String(Math.round(entrada * k.brilho * 100) / 100));
  }

  function momentoDe(item, k, quadro, px) {
    const el = item.momento;
    if (!k.momento) {
      el.hidden = true;
      item.chaveMomento = null;
      return;
    }
    const { momento, idade } = k.momento;
    const chave = `${momento.tipo}:${momento.indice}`;
    if (item.chaveMomento !== chave) {
      el.firstChild.textContent = SIMBOLO_MOMENTO[momento.tipo] ?? "•";
      el.lastChild.textContent = momento.legenda;
      el.dataset.tipo = momento.tipo;
      item.chaveMomento = chave;
    }
    el.hidden = false;
    const coluna = quadro.layout.constelacoes[k.id];
    const entrada = quadro.animar ? Math.min(suave(idade / 0.25), suave((momento.duracao - idade) / 0.35)) : 1;
    definirEstilo(el, "transform",
      `translate(${px.x(coluna.cx).toFixed(1)}px, ${(px.y(FAIXAS.cabeca + 2) - (1 - entrada) * 8).toFixed(1)}px) translateX(-50%)`);
    definirEstilo(el, "opacity", String(Math.round(entrada * Math.max(k.brilho, 0.75) * 100) / 100));
  }

  function seloDe(item, k, quadro, px) {
    const el = item.selo;
    if (!k.estado.concluido) {
      el.hidden = true;
      return;
    }
    const { veredito, latencia } = k.execucao;
    if (item.chaveSelo !== veredito) {
      el.className = `selo-palco veredito-${veredito}`;
      el.lastChild.textContent = NOMES_VEREDITO[veredito] ?? veredito;
      item.chaveSelo = veredito;
    }
    el.hidden = false;
    const coluna = quadro.layout.constelacoes[k.id];
    const idade = quadro.animar ? quadro.t - latencia : Infinity;
    const carimbo = suave(idade / 0.35);
    const escala = 1 + 0.7 * (1 - carimbo);
    definirEstilo(el, "transform", `translate(${px.x(coluna.x1 - 62).toFixed(1)}px, ${px.y(FAIXAS.ceu + 58).toFixed(1)}px) `
      + `translate(-50%, -50%) rotate(-9deg) scale(${escala.toFixed(3)})`);
    definirEstilo(el, "opacity", String(Math.round(suave(idade / 0.2) * Math.max(k.brilho, 0.8) * 100) / 100));
  }

  /**
   * Atualiza as sobreposições. `quadro` = { layout, medida: { escala, dx, dy }, t, animar,
   * fim, constelacoes: [{ id, execucao, estado, brilho, momento, visivel }] }; `fim` é o
   * instante em que a última execução termina.
   */
  function desenhar(quadro) {
    const { escala, dx, dy } = quadro.medida;
    const px = { escala, x: (v) => dx + v * escala, y: (v) => dy + v * escala };
    for (const k of quadro.constelacoes) {
      const item = itens.get(k.id);
      for (const el of [item.balao.el, item.momento, item.selo]) el.classList.toggle("fora", !k.visivel);
      if (!k.visivel) continue;
      balaoDe(item, k, quadro, px);
      momentoDe(item, k, quadro, px);
      seloDe(item, k, quadro, px);
    }
    if (quadro.t < quadro.fim) resumoFechado = false;
    const mostrar = quadro.t >= quadro.fim && !resumoFechado;
    if (resumo.hidden === mostrar) resumo.hidden = !mostrar;
    if (mostrar) {
      const entrada = quadro.animar ? suave((quadro.t - quadro.fim - 0.25) / 0.45) : 1;
      definirEstilo(resumo, "opacity", String(Math.round(entrada * 100) / 100));
      definirEstilo(resumo, "transform",
        `translate(${px.x(quadro.layout.largura / 2).toFixed(1)}px, ${(px.y(quadro.layout.altura - 8) + (1 - entrada) * 10).toFixed(1)}px) translate(-50%, -100%)`);
    }
  }

  return { definir, desenhar };
}
