// Replay da comunicação como palco cinematográfico: seletor de pergunta, um único relógio,
// palco (constelações, mensagens, balões, momentos, selos), placar, controles, legenda e, abaixo,
// o registro textual. Tudo o que aparece é função do instante t do relógio.
import { duracaoMaxima } from "./replay.js";
import { fronteiraAnterior, nomeCategoria, proximaFronteira } from "./arena-calc.js";
import { CAUDA, truncar } from "./arena-palco-calc.js";
import { criarPalco } from "./arena-palco.js";
import { criarPlacar } from "./arena-placar.js";
import { criarRegistro } from "./arena-registro.js";
import { NOMES_VEREDITO } from "./arena-baloes.js";
import { alternarTelaCheia, criarControles, elementoEmTelaCheia } from "./arena-controles.js";
import { LEGENDA_MENSAGENS, caminhoDaForma, formaVazada } from "./arena-glifos.js";
import { aoMudarMovimento, h, reduzMovimento } from "./dom.js";

const NS = "http://www.w3.org/2000/svg";

/** Botões numerados das perguntas, agrupados por categoria, com um ponto por sistema. */
function criarSeletor(benchmark, aoEscolher) {
  const grupos = new Map();
  for (const p of benchmark.perguntas) {
    if (!grupos.has(p.categoria)) grupos.set(p.categoria, []);
    grupos.get(p.categoria).push(p);
  }
  const botoes = [];
  const el = h("div", { class: "seletor-perguntas", role: "group", "aria-label": "Escolha a pergunta" });
  for (const [categoria, perguntas] of grupos) {
    const linha = h("div", { class: "seletor-botoes" });
    for (const p of perguntas) {
      const resumo = benchmark.sistemas
        .map((s) => `${s.nome}: ${p.execucoes[s.id].acerto ? "acertou" : "errou"}`).join("; ");
      const botao = h("button", {
        type: "button", class: "pergunta-btn", "aria-pressed": "false",
        "aria-label": `Pergunta ${p.id}, ${nomeCategoria(categoria)}. ${resumo}.`,
        onclick: () => aoEscolher(p),
      }, h("span", { class: "pergunta-num" }, String(p.id)),
      h("span", { class: "pergunta-pontos", "aria-hidden": "true" },
        ...benchmark.sistemas.map((s) => h("span", { class: `ponto ${p.execucoes[s.id].acerto ? "ok" : "erro"}` }))));
      botoes.push([p, botao]);
      linha.append(botao);
    }
    el.append(h("div", { class: "seletor-grupo" }, h("span", { class: "seletor-rotulo" }, nomeCategoria(categoria)), linha));
  }
  const marcar = (atual) => botoes.forEach(([p, b]) => b.setAttribute("aria-pressed", String(p === atual)));
  return { el, marcar };
}

function formaSvg(forma) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "-9 -9 18 18");
  svg.setAttribute("class", `legenda-forma${formaVazada(forma) ? " vazada" : ""}`);
  svg.setAttribute("aria-hidden", "true");
  const caminho = document.createElementNS(NS, "path");
  caminho.setAttribute("d", caminhoDaForma(forma));
  svg.append(caminho);
  return svg;
}

function criarLegenda() {
  return h("ul", { class: "palco-legenda", "aria-label": "Formas e cores das mensagens" },
    ...LEGENDA_MENSAGENS.map(([tipo, forma, categoria, texto]) => h("li", { class: `cat-${categoria}`, "data-tipo": tipo },
      formaSvg(forma), texto)));
}

/**
 * Monta o replay em `container`. `deps` = { estado, emitir, ouvir } de main.js: levar um imóvel
 * citado ao mapa e repintar a luz do palco a cada troca de tema.
 */
export function criarReplay(container, benchmark, deps) {
  const { sistemas } = benchmark;
  const relogio = { t: 0, max: 1, fim: 1, tocando: false, velocidade: 1, anterior: 0, quadro: 0, visivel: true };
  let pergunta = null;
  let anunciados = new Map();

  const palco = criarPalco(benchmark);
  const placar = criarPlacar(sistemas);
  const registro = criarRegistro(sistemas, deps);
  const execucoes = () => sistemas.map((s) => pergunta.execucoes[s.id]);
  const semMovimento = reduzMovimento;
  const controles = criarControles({
    alternar: () => alternar(),
    anterior: () => pular(fronteiraAnterior(execucoes(), relogio.t)),
    proximo: () => pular(proximaFronteira(execucoes(), relogio.t)),
    velocidade: (v) => {
      relogio.velocidade = v;
    },
    buscar: (t) => {
      pausar();
      relogio.t = t;
      desenhar("arraste");
    },
    pausar: () => pausar(),
    telaCheia: () => alternarTelaCheia(raiz),
  });
  const seletor = criarSeletor(benchmark, (p) => escolher(p, true));
  const compacto = h("select", {
    class: "palco-compacto", "aria-label": "Pergunta",
    onchange: () => escolher(benchmark.perguntas.find((p) => String(p.id) === compacto.value), true),
  }, ...benchmark.perguntas.map((p) => h("option", { value: String(p.id) },
    `${p.id} · ${nomeCategoria(p.categoria)} — ${truncar(p.texto, 60)}`)));
  const categoria = h("span", { class: "palco-categoria" });
  const texto = h("span", { class: "palco-texto" });
  const anuncio = h("p", { class: "sr-only", "aria-live": "polite" });
  const raiz = h("section", {
    class: "palco", tabindex: "0", "aria-describedby": "palco-nota",
    "aria-label": "Palco do replay. Atalhos com o palco em foco: espaço reproduz ou pausa, "
      + "setas mudam de passo, F alterna a tela cheia. O registro abaixo traz o mesmo conteúdo em texto.",
  },
  h("div", { class: "palco-cabeca" }, h("p", { class: "palco-enunciado" }, categoria, texto), compacto),
  palco.el, placar.el, controles.el,
  h("div", { class: "palco-rodape" },
    criarLegenda(),
    h("p", { class: "palco-dica" }, "Clique numa arquitetura para fixar o foco nela; clique de novo para soltar."),
    h("p", { class: "nota-fidelidade", role: "note", id: "palco-nota" },
      h("strong", {}, "Sobre a animação: "), benchmark.nota_fidelidade)),
  anuncio);

  /** Anuncia ao leitor de tela os momentos novos (nunca cada partícula; nada ao arrastar). */
  function anunciar(momentos, origem) {
    const novos = [];
    for (const { id, momento } of momentos) {
      const chave = `${momento.tipo}:${momento.indice}`;
      if (anunciados.get(id) === chave) continue;
      anunciados.set(id, chave);
      if (origem === "arraste") continue;
      const nome = sistemas.find((s) => s.id === id).nome;
      let frase = `${nome}: ${momento.legenda}.`;
      if (momento.tipo === "resposta") {
        const v = pergunta.execucoes[id].veredito;
        frase += ` Veredito do juiz: ${NOMES_VEREDITO[v] ?? v}.`;
      }
      novos.push(frase);
    }
    if (novos.length) anuncio.textContent = novos.join(" ");
  }

  function desenhar(origem) {
    const sem = semMovimento();
    const momentos = palco.desenhar(relogio.t, { animar: relogio.tocando && !sem, semMovimento: sem });
    placar.desenhar(relogio.t);
    registro.desenhar(relogio.t);
    controles.atualizar({ t: relogio.t, max: relogio.max, fim: relogio.fim, tocando: relogio.tocando, semMovimento: sem });
    anunciar(momentos, origem);
  }

  function quadro(agora) {
    relogio.quadro = 0;
    if (relogio.tocando) {
      const dt = Math.min(0.1, Math.max(0, agora - relogio.anterior) / 1000) * relogio.velocidade;
      relogio.t = Math.min(relogio.max, relogio.t + dt);
    }
    relogio.anterior = agora;
    desenhar("quadro");
    if (relogio.tocando && relogio.t >= relogio.max) {
      pausar();
      return;
    }
    if ((relogio.tocando || palco.precisaQuadro()) && relogio.visivel) relogio.quadro = requestAnimationFrame(quadro);
  }

  function pedirQuadro() {
    if (relogio.quadro) return;
    relogio.anterior = performance.now();
    relogio.quadro = requestAnimationFrame(quadro);
  }

  function tocar() {
    if (semMovimento() || relogio.tocando) return;
    if (relogio.t >= relogio.max) relogio.t = 0;
    relogio.tocando = true;
    registro.anunciar(false);
    pedirQuadro();
  }

  function pausar() {
    if (!relogio.tocando) return;
    relogio.tocando = false;
    cancelAnimationFrame(relogio.quadro);
    relogio.quadro = 0;
    registro.anunciar(true);
    desenhar("passo");
    if (palco.precisaQuadro()) pedirQuadro();
  }

  const alternar = () => (relogio.tocando ? pausar() : tocar());

  function pular(t) {
    pausar();
    relogio.t = Math.min(relogio.max, Math.max(0, t));
    desenhar("passo");
  }

  function escolher(p, reproduzir) {
    pausar();
    pergunta = p;
    seletor.marcar(p);
    compacto.value = String(p.id);
    categoria.textContent = `Pergunta ${p.id} · ${nomeCategoria(p.categoria)}`;
    texto.textContent = `“${p.texto}”`;
    relogio.fim = duracaoMaxima(p.execucoes);
    relogio.max = relogio.fim + CAUDA;
    relogio.t = 0;
    anunciados = new Map();
    palco.definir(p);
    placar.definir(p);
    registro.definir(p);
    controles.definirMarcas(sistemas.flatMap((s) => palco.momentosDe(s.id).map((momento) => ({ id: s.id, nome: s.nome, momento }))),
      relogio.max);
    desenhar("passo");
    if (reproduzir) tocar();
  }

  raiz.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = e.target.tagName;
    const campo = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
    if (e.key === " " && !campo && tag !== "BUTTON" && tag !== "SUMMARY") {
      e.preventDefault();
      if (semMovimento()) pular(proximaFronteira(execucoes(), relogio.t));
      else alternar();
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !campo) {
      e.preventDefault();
      pular((e.key === "ArrowRight" ? proximaFronteira : fronteiraAnterior)(execucoes(), relogio.t));
    } else if ((e.key === "f" || e.key === "F") && !campo) {
      e.preventDefault();
      alternarTelaCheia(raiz);
    }
  });
  const aoTelaCheia = () => {
    const ativa = elementoEmTelaCheia() === raiz;
    raiz.classList.toggle("em-tela-cheia", ativa);
    controles.atualizarTelaCheia(ativa);
  };
  document.addEventListener("fullscreenchange", aoTelaCheia);
  document.addEventListener("webkitfullscreenchange", aoTelaCheia);

  palco.aoMudar(() => {
    if (pergunta) pedirQuadro();
  });
  deps.ouvir?.("tema", () => {
    palco.atualizarTema();
    if (pergunta) pedirQuadro();
  });
  aoMudarMovimento(() => {
    if (semMovimento()) pausar();
    desenhar("passo");
  });

  container.append(
    h("h3", { class: "arena-subtitulo" }, "Replay: como os agentes conversam"),
    h("p", { class: "arena-suave" },
      "Escolha uma pergunta e acompanhe as mensagens entre o usuário, os agentes e o servidor MCP. "
        + "As três arquiteturas correm no mesmo relógio: quem termina primeiro recebe primeiro o veredito do juiz."),
    seletor.el, raiz, registro.el);
  escolher(benchmark.perguntas[0], false);

  // Reprodução automática na primeira vez que o palco aparece; fora da tela, o laço para.
  let jaTocou = false;
  new IntersectionObserver((entradas) => {
    const entrada = entradas.at(-1);
    relogio.visivel = entrada.isIntersecting;
    if (!relogio.visivel) return;
    if (!jaTocou && entrada.intersectionRatio >= 0.35) {
      jaTocou = true;
      if (relogio.t === 0) tocar();
    }
    if (relogio.tocando) pedirQuadro();
  }, { threshold: [0, 0.35] }).observe(raiz);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && relogio.tocando) {
      relogio.anterior = performance.now();
      pedirQuadro();
    }
  });
}
