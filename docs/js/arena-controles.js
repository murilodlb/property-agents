// Controles do palco: reproduzir/pausar, passo anterior/próximo, velocidades, linha do tempo
// arrastável com as marcas dos momentos e tela cheia (Fullscreen API, com degradação).
import { corArq, formatarSegundos } from "./arena-calc.js";
import { ehEscLivre, h } from "./dom.js";

const VELOCIDADES = [0.5, 1, 2, 4];
const textoVelocidade = (v) => `${String(v).replace(".", ",")}×`;
const SIMBOLOS = { delegacao: "▸", reprovacao: "✕", revisao: "↺", aprovacao: "✓", resposta: "★" };

const ESPERA_TELA_CHEIA = 700;

/** Elemento em tela cheia (Fullscreen API) agora, ou null. */
export function elementoEmTelaCheia() {
  return document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
}

/**
 * Tela cheia de `alvo`. Usa a Fullscreen API; se ela não existe, recusa ou não responde em
 * 700 ms (alguns navegadores embutidos), cai para uma tela cheia na própria página (camada fixa,
 * saída por Esc ou pelo botão). `aoMudar(ativa)` é chamada a cada entrada e saída.
 * Devolve { alternar(), ativa() }.
 */
export function criarTelaCheia(alvo, aoMudar) {
  let simulada = false;
  const ativa = () => simulada || elementoEmTelaCheia() === alvo;
  const avisar = () => {
    alvo.classList.toggle("em-tela-cheia", ativa());
    alvo.classList.toggle("tela-cheia-simulada", simulada);
    document.documentElement.classList.toggle("palco-em-tela-cheia", simulada);
    aoMudar(ativa());
  };
  const simular = (sim) => {
    simulada = sim;
    avisar();
    if (sim) alvo.focus();
  };

  function alternar() {
    if (simulada) return simular(false);
    if (elementoEmTelaCheia()) {
      (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document);
      return undefined;
    }
    const pedir = alvo.requestFullscreen ?? alvo.webkitRequestFullscreen;
    if (!pedir || !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return simular(true);
    let respondeu = false;
    Promise.resolve(pedir.call(alvo)).then(() => {
      respondeu = true;
      // Resposta tardia (depois do prazo): a tela cheia nativa vale, a simulada sai.
      if (simulada) simular(false);
    }, () => {
      respondeu = true;
      simular(true);
    });
    setTimeout(() => {
      if (!respondeu && !elementoEmTelaCheia()) simular(true);
    }, ESPERA_TELA_CHEIA);
    return undefined;
  }

  document.addEventListener("fullscreenchange", avisar);
  document.addEventListener("webkitfullscreenchange", avisar);
  // Na captura: o preventDefault chega antes dos ouvintes do painel e do tour, e o mesmo Esc
  // não fecha também a ficha do imóvel.
  document.addEventListener("keydown", (e) => {
    if (simulada && ehEscLivre(e)) {
      e.preventDefault();
      simular(false);
    }
  }, true);
  return { alternar, ativa };
}

/**
 * Cria os controles. `acoes` = { alternar, anterior, proximo, velocidade(v), buscar(t), pausar,
 * telaCheia }. Devolve { el, atualizar(estado), definirMarcas(marcas, max), botaoTelaCheia }.
 */
export function criarControles(acoes) {
  const btnTocar = h("button", { type: "button", class: "btn btn-sec destaque lt-tocar", onclick: acoes.alternar });
  const glifoTocar = h("span", { "aria-hidden": "true" });
  const textoTocar = document.createTextNode("");
  btnTocar.append(glifoTocar, textoTocar);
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
    title: "Tela cheia (F)", onclick: acoes.telaCheia,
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
      glifoTocar.textContent = rotulo.slice(0, 2);
      textoTocar.data = rotulo.slice(2);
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
