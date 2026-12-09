// Palco da Arena: as três constelações num único quadro (SVG para céu, chão e nós; canvas para
// a luz das mensagens; HTML para balões, momentos e selos). `desenhar(t)` é função pura do
// relógio, exceto a transição de fixar o foco, que é animada no tempo de parede.
import {
  FAIXAS, aplicarFoco, encaixe, layoutPalco, papelDoNo,
} from "./arena-palco-geo.js";
import { arestasDirigidas, focoDaCamera, momentoEm, momentosDaExecucao } from "./arena-palco-calc.js";
import { corArq, formatarSegundos, linhasDoNo } from "./arena-calc.js";
import { estadoEm } from "./replay.js";
import { glifoDoNo } from "./arena-glifos.js";
import { criarLuz } from "./arena-particulas.js";
import { criarSobreposicoes } from "./arena-baloes.js";
import { h } from "./dom.js";

const NS = "http://www.w3.org/2000/svg";
const CONSULTA_CELULAR = "(max-width: 819.98px)";
const DURACAO_FIXAR = 450;

function s(tag, attrs = {}, ...filhos) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...filhos);
  return el;
}

const suave = (x) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

function criarNo(no, n) {
  const papel = papelDoNo(no);
  const linhas = papel === "usuario" || papel === "mcp" ? [] : linhasDoNo(no);
  const k = (n.r * 1.05) / 12;
  return s("g", { class: `no-palco papel-${papel}`, "data-no": no },
    s("circle", { class: "no-aura", r: n.r + 9 }),
    s("circle", { class: "no-disco", r: n.r }),
    s("path", { class: "no-glifo", d: glifoDoNo(no), transform: `scale(${k.toFixed(3)}) translate(-12 -12)` }),
    ...linhas.map((t, i) => s("text", { class: "no-rotulo", y: n.r + 16 + i * 14, "text-anchor": "middle" }, t)));
}

/**
 * Cria o palco para as perguntas de `benchmark`. Devolve { el, definir(pergunta),
 * desenhar(t, { animar, semMovimento }), fixar(id), precisaQuadro(), modo(), ligar({...}) }.
 * `desenhar` devolve os momentos em cartaz: [{ id, momento }].
 */
export function criarPalco(benchmark) {
  const { sistemas } = benchmark;
  const pares = Object.fromEntries(sistemas.map((sis) => [sis.id,
    arestasDirigidas(benchmark.perguntas.map((p) => p.execucoes[sis.id]))]));
  const svg = s("svg", { class: "palco-svg", "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  const canvas = h("canvas", { class: "palco-luz", "aria-hidden": "true" });
  const sobre = h("div", { class: "palco-sobre" });
  const cena = h("div", { class: "palco-cena" }, svg, canvas, sobre);
  const abas = h("div", { class: "palco-abas", role: "group", "aria-label": "Arquiteturas no palco" });
  const el = h("div", { class: "palco-quadro" }, abas, cena);
  const luz = criarLuz(canvas);
  const sobreposicoes = criarSobreposicoes(sobre, sistemas);
  const midia = window.matchMedia(CONSULTA_CELULAR);

  let layoutBase = null;
  let ultimoLayout = null;
  let medida = { escala: 1, dx: 0, dy: 0 };
  let execucoes = null;
  let momentos = null;
  let fim = 0;
  let visivel = sistemas[0].id;
  let fixacao = { id: null, de: 0, para: 0, desde: -Infinity };
  let aoMudar = () => {};
  const grupos = new Map();
  const botoes = new Map();
  const cache = new Map();

  const botoesDeAba = sistemas.map((sis) => {
    const status = h("span", { class: "aba-status" });
    const botao = h("button", {
      type: "button", class: "palco-aba", "aria-pressed": "false",
      style: `--cor-arq: var(${corArq(sis.id)})`,
      onclick: () => (layoutBase.modo === "uma" ? mostrar(sis.id) : fixar(sis.id)),
    }, h("span", { class: "aba-ponto", "aria-hidden": "true" }),
    h("span", { class: "aba-nome" }, sis.nome), status);
    botoes.set(sis.id, { botao, status, texto: "" });
    return botao;
  });
  abas.append(...botoesDeAba);

  function construir() {
    layoutBase = layoutPalco(sistemas, midia.matches ? "uma" : "tres");
    ultimoLayout = null;
    const { largura: W, altura: H } = layoutBase;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    el.dataset.modo = layoutBase.modo;
    cena.style.setProperty("--proporcao", `${W} / ${H}`);
    const defs = s("defs");
    // Céu e chão passam das bordas do viewBox: se a cena sobrar dos lados, as faixas continuam.
    const fundo = s("g", { class: "palco-faixas" },
      s("rect", { class: "faixa-ceu", x: -W, y: FAIXAS.ceu - 30, width: 3 * W, height: 60 }),
      s("text", { class: "faixa-rotulo", x: 22, y: FAIXAS.ceu + 4 }, "USUÁRIO"),
      s("rect", { class: "faixa-chao", x: -W, y: FAIXAS.chao - 36, width: 3 * W, height: H - FAIXAS.chao + 236 }),
      s("line", { class: "faixa-chao-borda", x1: -W, x2: 2 * W, y1: FAIXAS.chao - 36, y2: FAIXAS.chao - 36 }),
      s("text", { class: "faixa-rotulo", x: 22, y: FAIXAS.chao + 4 }, "SERVIDOR MCP"));
    svg.replaceChildren(defs, fundo);
    grupos.clear();
    cache.clear();
    for (const sis of sistemas) {
      const k = layoutBase.constelacoes[sis.id];
      const idGrad = `palco-nebulosa-${sis.id}`;
      defs.append(s("radialGradient", { id: idGrad },
        s("stop", { offset: "0", class: "nebulosa-centro" }), s("stop", { offset: "1", class: "nebulosa-borda" })));
      const nebulosa = s("ellipse", {
        class: "nebulosa", cx: k.cx, cy: (FAIXAS.ceu + FAIXAS.chao) / 2, rx: 200, ry: 240, fill: `url(#${idGrad})`,
      });
      const separador = s("line", { class: "palco-separador", x1: k.x1, x2: k.x1, y1: FAIXAS.cabeca + 40, y2: FAIXAS.chao - 50 });
      const nos = new Map(Object.entries(k.nos).map(([no, n]) => [no, criarNo(no, n)]));
      const g = s("g", { class: "constelacao", style: `--cor-arq: var(${corArq(sis.id)})` }, nebulosa, ...nos.values());
      const ultimo = sis === sistemas.at(-1) || layoutBase.modo === "uma";
      if (!ultimo) g.append(separador);
      svg.append(g);
      grupos.set(sis.id, { g, nebulosa, separador: ultimo ? null : separador, nos });
    }
    for (const sis of sistemas) {
      const { botao } = botoes.get(sis.id);
      botao.removeAttribute("style");
      botao.style.setProperty("--cor-arq", `var(${corArq(sis.id)})`);
    }
    medir();
  }

  function medir() {
    const largura = cena.clientWidth;
    const altura = cena.clientHeight;
    if (!largura || !altura || !layoutBase) return;
    medida = encaixe(largura, altura, layoutBase);
    luz.redimensionar(largura, altura, medida);
    el.style.setProperty("--escala-palco", medida.escala.toFixed(4));
    aoMudar();
  }

  function valorFixacao() {
    const f = suave((performance.now() - fixacao.desde) / DURACAO_FIXAR);
    return fixacao.de + (fixacao.para - fixacao.de) * f;
  }

  /** Fixa (ou solta, se já fixado) o foco de câmera na arquitetura `id`. */
  function fixar(id) {
    const atual = valorFixacao();
    const agora = performance.now();
    if (fixacao.id === id && fixacao.para === 1) fixacao = { id, de: atual, para: 0, desde: agora };
    else fixacao = { id, de: fixacao.id === id ? atual : 0, para: 1, desde: agora };
    for (const [sid, b] of botoes) b.botao.setAttribute("aria-pressed", String(fixacao.para === 1 && sid === fixacao.id));
    aoMudar();
  }

  /** No celular: mostra a constelação `id` (uma por vez). */
  function mostrar(id) {
    visivel = id;
    for (const [sid, b] of botoes) b.botao.setAttribute("aria-pressed", String(sid === id));
    aoMudar();
  }

  function atualizarAbas(layout, destaques, est) {
    const uma = layout.modo === "uma";
    for (const sis of sistemas) {
      const b = botoes.get(sis.id);
      const e = execucoes[sis.id];
      const texto = est[sis.id].concluido ? `pronto · ${formatarSegundos(e.latencia)}`
        : `passo ${est[sis.id].indice + 1} de ${e.passos.length}`;
      if (b.texto !== texto) {
        b.status.textContent = texto;
        b.texto = texto;
        b.botao.title = "";
      }
      const acao = uma ? `Mostrar ${sis.nome}` : (b.botao.getAttribute("aria-pressed") === "true"
        ? `Soltar o foco de ${sis.nome}` : `Fixar o foco em ${sis.nome}`);
      if (b.botao.title !== acao) {
        b.botao.title = acao;
        b.botao.setAttribute("aria-label", `${acao} (${texto})`);
      }
      b.botao.classList.toggle("em-destaque", !uma && destaques[sis.id] > 0.5);
      if (uma) continue;
      const k = layout.constelacoes[sis.id];
      const esquerda = `${(medida.dx + k.x0 * medida.escala).toFixed(1)}px`;
      const largura = `${((k.x1 - k.x0) * medida.escala).toFixed(1)}px`;
      if (b.botao.style.left !== esquerda) b.botao.style.left = esquerda;
      if (b.botao.style.width !== largura) b.botao.style.width = largura;
    }
  }

  function atualizarSvg(layout, brilhos, est) {
    for (const sis of sistemas) {
      const grupo = grupos.get(sis.id);
      const k = layout.constelacoes[sis.id];
      const mostrarK = layout.modo === "tres" || sis.id === visivel;
      grupo.g.style.display = mostrarK ? "" : "none";
      if (!mostrarK) continue;
      const opacidade = brilhos[sis.id].toFixed(3);
      if (grupo.g.getAttribute("opacity") !== opacidade) grupo.g.setAttribute("opacity", opacidade);
      const chaveGeo = `${k.cx.toFixed(2)}|${k.escala.toFixed(3)}`;
      if (cache.get(`geo-${sis.id}`) !== chaveGeo) {
        for (const [no, g] of grupo.nos) {
          const n = k.nos[no];
          g.setAttribute("transform", `translate(${n.x.toFixed(2)} ${n.y}) scale(${k.escala.toFixed(3)})`);
        }
        grupo.nebulosa.setAttribute("cx", k.cx.toFixed(2));
        grupo.nebulosa.setAttribute("rx", (200 * k.escala).toFixed(1));
        grupo.separador?.setAttribute("x1", k.x1.toFixed(2));
        grupo.separador?.setAttribute("x2", k.x1.toFixed(2));
        cache.set(`geo-${sis.id}`, chaveGeo);
      }
      const e = execucoes[sis.id];
      const { indice, concluido } = est[sis.id];
      const chavePasso = `${e.latencia}|${indice}|${concluido}`;
      if (cache.get(`passo-${sis.id}`) !== chavePasso) {
        const passo = e.passos[indice];
        for (const [no, g] of grupo.nos) {
          g.classList.toggle("emissor", !concluido && no === passo.de);
          g.classList.toggle("receptor", !concluido && no === passo.para);
        }
        grupo.g.classList.toggle("concluida", concluido);
        cache.set(`passo-${sis.id}`, chavePasso);
      }
    }
  }

  /** Troca a pergunta: execuções e momentos de cada sistema. */
  function definir(pergunta) {
    execucoes = Object.fromEntries(sistemas.map((sis) => [sis.id, pergunta.execucoes[sis.id]]));
    momentos = Object.fromEntries(sistemas.map((sis) => [sis.id, momentosDaExecucao(execucoes[sis.id])]));
    fim = Math.max(...Object.values(execucoes).map((e) => e.latencia));
    sobreposicoes.definir(pergunta);
    svg.setAttribute("aria-label", `Palco da pergunta ${pergunta.id}: ${sistemas.map((x) => x.nome).join(", ")}`);
  }

  /** Desenha o instante t. Devolve os momentos em cartaz: [{ id, momento }]. */
  function desenhar(t, { animar, semMovimento }) {
    const est = Object.fromEntries(sistemas.map((sis) => [sis.id, estadoEm(execucoes[sis.id], t)]));
    const auto = focoDaCamera(execucoes, momentos, t);
    const f = semMovimento ? fixacao.para : valorFixacao();
    const destaques = Object.fromEntries(sistemas.map((sis) => {
      const fixo = fixacao.id === sis.id ? 1 : 0;
      return [sis.id, auto[sis.id] + (fixo - auto[sis.id]) * f];
    }));
    // Sem movimento não há zoom: só o brilho marca o foco.
    const intensidade = semMovimento ? 0 : 0.34 + 0.56 * f;
    const pesos = Object.fromEntries(sistemas.map((sis) => [sis.id, 1 + intensidade * destaques[sis.id]]));
    const layout = aplicarFoco(layoutBase, pesos);
    ultimoLayout = layout;
    const maior = Math.max(...Object.values(destaques));
    const brilhos = Object.fromEntries(sistemas.map((sis) => [sis.id,
      layout.modo === "uma" ? 1 : 1 - 0.42 * (maior - destaques[sis.id])]));
    atualizarSvg(layout, brilhos, est);
    atualizarAbas(layout, destaques, est);
    const constelacoes = sistemas.map((sis) => ({
      id: sis.id,
      execucao: execucoes[sis.id],
      estado: est[sis.id],
      brilho: brilhos[sis.id],
      pares: pares[sis.id],
      momento: momentoEm(momentos[sis.id], t),
      visivel: layout.modo === "tres" || sis.id === visivel,
    }));
    const visiveis = constelacoes.filter((k) => k.visivel);
    luz.desenhar({ layout, t, animar, semMovimento, constelacoes: visiveis });
    sobreposicoes.desenhar({ layout, medida, t, animar, fim, constelacoes });
    return constelacoes.filter((k) => k.momento).map((k) => ({ id: k.id, momento: k.momento.momento }));
  }

  // Clique numa coluna fixa o foco nela (no celular, as abas e o arraste lateral trocam a vista).
  cena.addEventListener("click", (e) => {
    if (!layoutBase || layoutBase.modo === "uma" || e.target.closest("button, .palco-resumo")) return;
    const r = cena.getBoundingClientRect();
    const x = (e.clientX - r.left - medida.dx) / medida.escala;
    const cols = Object.entries((ultimoLayout ?? layoutBase).constelacoes);
    const alvo = cols.find(([, k]) => x >= k.x0 && x < k.x1);
    if (alvo) fixar(alvo[0]);
  });
  let toque = null;
  cena.addEventListener("pointerdown", (e) => {
    toque = { x: e.clientX, y: e.clientY };
  });
  cena.addEventListener("pointerup", (e) => {
    if (!toque || layoutBase.modo !== "uma") return;
    const dx = e.clientX - toque.x;
    const dy = e.clientY - toque.y;
    toque = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const i = sistemas.findIndex((sis) => sis.id === visivel);
    const j = Math.min(sistemas.length - 1, Math.max(0, i + (dx < 0 ? 1 : -1)));
    mostrar(sistemas[j].id);
  });

  new ResizeObserver(medir).observe(cena);
  midia.addEventListener("change", () => {
    construir();
    if (layoutBase.modo === "uma") mostrar(visivel);
    else for (const [sid, b] of botoes) b.botao.setAttribute("aria-pressed", String(fixacao.para === 1 && sid === fixacao.id));
  });
  construir();
  if (layoutBase.modo === "uma") mostrar(visivel);

  return {
    el,
    cena,
    definir,
    desenhar,
    fixar,
    /** true enquanto a transição de fixar/soltar o foco ainda anda. */
    precisaQuadro: () => performance.now() - fixacao.desde < DURACAO_FIXAR,
    /** Registra a função que redesenha o quadro atual (após medir ou trocar a vista). */
    aoMudar: (fn) => {
      aoMudar = fn;
    },
    /** Relê as cores do tema no canvas. */
    atualizarTema: () => luz.atualizarTema(),
    /** Momentos da pergunta atual para o sistema `id` (marcas da linha do tempo). */
    momentosDe: (id) => momentos[id],
  };
}
