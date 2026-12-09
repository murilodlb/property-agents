// Controles do palco: reproduzir/pausar, passo anterior/próximo, velocidades, linha do tempo
// arrastável com as marcas dos momentos e tela cheia (Fullscreen API, com degradação).
import { corArq, formatarSegundos } from "./arena-calc.js";
import { h } from "./dom.js";

const VELOCIDADES = [0.5, 1, 2, 4];
const textoVelocidade = (v) => `${String(v).replace(".", ",")}×`;
const SIMBOLOS = { delegacao: "▸", reprovacao: "✕", revisao: "↺", aprovacao: "✓", resposta: "★" };

/** true se o navegador permite tela cheia num elemento. */
export function telaCheiaDisponivel() {
  return Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);
}

/** Elemento em tela cheia agora (ou null). */
export function elementoEmTelaCheia() {
  return document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
}

/** Entra em tela cheia com `alvo` ou sai, se já estiver. */
export function alternarTelaCheia(alvo) {
  if (elementoEmTelaCheia()) {
    (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document);
    return;
  }
  const pedir = alvo.requestFullscreen ?? alvo.webkitRequestFullscreen;
  const r = pedir?.call(alvo);
  r?.catch?.(() => {});
}

/**
 * Cria os controles. `acoes` = { alternar, anterior, proximo, velocidade(v), buscar(t), pausar,
 * telaCheia }. Devolve { el, atualizar(estado), definirMarcas(marcas, max), botaoTelaCheia }.
 */
export function criarControles(acoes) {
  const btnTocar = h("button", { type: "button", class: "btn btn-sec destaque lt-tocar", onclick: acoes.alternar });
  const btnAnterior = h("button", {
    type: "button", class: "btn btn-sec lt-passo", "aria-label": "Passo anterior", title: "Passo anterior (←)",
    onclick: acoes.anterior,
  }, "◀", h("span", { class: "lt-texto" }, " Passo"));
  const btnProximo = h("button", {
    type: "button", class: "btn btn-sec lt-passo", "aria-label": "Próximo passo", title: "Próximo passo (→)",
    onclick: acoes.proximo,
  }, h("span", { class: "lt-texto" }, "Passo "), "▶");
  const velocidades = VELOCIDADES.map((v) => h("button", {
    type: "button", "aria-pressed": String(v === 1), "aria-label": `Velocidade ${textoVelocidade(v)}`,
    onclick: () => {
      velocidades.forEach((b, i) => b.setAttribute("aria-pressed", String(VELOCIDADES[i] === v)));
      acoes.velocidade(v);
    },
  }, textoVelocidade(v)));
  const grupoVelocidade = h("div", { class: "segmentado lt-velocidade", role: "group", "aria-label": "Velocidade" },
    ...velocidades);
  const trilho = h("input", {
    type: "range", class: "lt-trilho", min: 0, step: 0.01, value: 0, "aria-label": "Instante do replay",
    // Pausa já ao tocar no trilho: sem isso o relógio arrasta o polegar para longe do dedo.
    onpointerdown: acoes.pausar,
    oninput: () => acoes.buscar(Number(trilho.value)),
  });
  const marcas = h("div", { class: "lt-marcas", "aria-hidden": "true" });
  const leitura = h("output", { class: "lt-leitura" });
  const botaoTelaCheia = h("button", {
    type: "button", class: "btn btn-sec lt-tela-cheia", "aria-pressed": "false",
    title: "Tela cheia (F)", onclick: acoes.telaCheia, hidden: !telaCheiaDisponivel(),
  }, h("span", { class: "lt-icone", "aria-hidden": "true" }, "⛶"), h("span", { class: "lt-texto-tela" }, "Tela cheia"));

  const el = h("div", { class: "linha-tempo", role: "group", "aria-label": "Controles do replay" },
    h("div", { class: "lt-botoes" }, btnAnterior, btnTocar, btnProximo, grupoVelocidade),
    h("div", { class: "lt-pista" }, h("div", { class: "lt-trilho-caixa" }, trilho, marcas), leitura),
    botaoTelaCheia);

  const ultimo = {};
  /** Reflete o relógio: { t, max, fim, tocando, semMovimento }. */
  function atualizar({ t, max, fim, tocando, semMovimento }) {
    const rotulo = tocando ? "❚❚ Pausar" : t >= max ? "↺ Repetir" : "▶ Reproduzir";
    if (ultimo.rotulo !== rotulo) {
      btnTocar.textContent = rotulo;
      btnTocar.title = `${rotulo.slice(2)} (espaço)`;
      ultimo.rotulo = rotulo;
    }
    btnTocar.hidden = semMovimento;
    grupoVelocidade.hidden = semMovimento;
    trilho.max = max;
    trilho.value = t;
    const texto = `${formatarSegundos(Math.min(t, fim))} / ${formatarSegundos(fim)}`;
    if (ultimo.texto !== texto) {
      leitura.textContent = texto;
      trilho.setAttribute("aria-valuetext", texto);
      ultimo.texto = texto;
    }
  }

  /** Marcas dos momentos na linha do tempo: [{ id, momento }], na escala 0–max. */
  function definirMarcas(lista, max) {
    marcas.replaceChildren(...lista.map(({ id, nome, momento }) => h("span", {
      class: `lt-marca tipo-${momento.tipo}`,
      title: `${formatarSegundos(momento.t)} · ${nome}: ${momento.legenda}`,
      style: `left: ${(momento.t / max) * 100}%; --cor-arq: var(${corArq(id)})`,
    }, SIMBOLOS[momento.tipo] ?? "•")));
  }

  function atualizarTelaCheia(ativa) {
    botaoTelaCheia.setAttribute("aria-pressed", String(ativa));
    botaoTelaCheia.lastChild.textContent = ativa ? "Sair da tela cheia" : "Tela cheia";
    botaoTelaCheia.title = ativa ? "Sair da tela cheia (Esc ou F)" : "Tela cheia (F)";
  }

  return { el, atualizar, definirMarcas, atualizarTelaCheia, botaoTelaCheia };
}
