// Replay da comunicação: seletor de pergunta, relógio compartilhado, três colunas (grafo,
// contadores, registro, resposta final) e linha do tempo. Um único relógio move as três colunas.
import { contadoresEm, duracaoMaxima, estadoEm } from "./replay.js";
import {
  formatarSegundos, fronteiraAnterior, nomeCategoria, nomeDoNo, proximaFronteira, rotuloDoPasso,
} from "./arena-calc.js";
import { criarGrafo } from "./arena-grafo.js";

const VELOCIDADES = [0.5, 1, 2, 4];
const NOMES_VEREDITO = { correta: "Correta", parcial: "Parcial", incorreta: "Incorreta", alucinacao: "Alucinação" };
const inteiro = new Intl.NumberFormat("pt-BR");
const textoVelocidade = (v) => `${String(v).replace(".", ",")}×`;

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

/** Uma coluna (uma arquitetura): grafo, contadores, registro e bloco final. */
function criarColuna(sistema, benchmark, deps) {
  const grafo = criarGrafo(sistema, benchmark.perguntas.map((p) => p.execucoes[sistema.id]));
  const status = h("p", { class: "coluna-status" });
  const valores = {};
  const contador = (chave, rotulo) => {
    valores[chave] = h("dd", {});
    return h("div", {}, h("dt", {}, rotulo), valores[chave]);
  };
  const contadores = h("dl", { class: "coluna-contadores" },
    contador("modelo", "Chamadas ao modelo"), contador("ferramentas", "Ferramentas"),
    contador("tokens", "Tokens"), contador("tempo", "Tempo"));
  const registro = h("ol", { class: "coluna-registro", "aria-label": `Mensagens de ${sistema.nome}` });
  const final = h("div", { class: "coluna-final", hidden: true });
  const el = h("article", { class: `coluna coluna-${sistema.id}`, style: `--cor-arq: var(${corArq(sistema.id)})` },
    h("h4", { class: "coluna-titulo" }, sistema.nome), status, grafo.svg, contadores, registro, final);

  let execucao = null;
  let itens = [];
  let ultimo = { indice: -1, concluido: null };

  function definir(pergunta) {
    execucao = pergunta.execucoes[sistema.id];
    itens = execucao.passos.map((p) => {
      const cab = h("span", { class: "registro-cab" },
        `${nomeDoNo(p.de)} → ${nomeDoNo(p.para)} · ${rotuloDoPasso(p)}`);
      let corpo = null;
      if (p.detalhe) {
        corpo = h("details", {}, h("summary", {}, "detalhe"), h("p", { class: "registro-detalhe" }, p.detalhe));
      } else if (p.tipo === "retorno_ferramenta") {
        corpo = h("span", { class: "registro-suave" }, "conteúdo do retorno não gravado");
      }
      return h("li", { hidden: true }, cab, corpo);
    });
    registro.replaceChildren(...itens);
    final.replaceChildren();
    final.hidden = true;
    ultimo = { indice: -1, concluido: null };
  }

  function montarFinal() {
    const resposta = h("p", { class: "final-resposta recolhida" }, execucao.resposta);
    const verTudo = h("button", {
      type: "button", class: "btn btn-sec final-ver", "aria-expanded": "false",
      onclick: () => {
        const recolhida = resposta.classList.toggle("recolhida");
        verTudo.textContent = recolhida ? "ver tudo" : "recolher";
        verTudo.setAttribute("aria-expanded", String(!recolhida));
      },
    }, "ver tudo");
    const citados = execucao.imoveis_citados.map((id) => {
      const im = deps.estado.porId.get(id);
      if (!im || im.lat == null || im.lon == null) return h("span", { class: "citado-texto" }, id);
      return h("button", {
        type: "button", class: "citado-btn", title: `Ver ${id} no mapa`,
        onclick: () => {
          const reduzir = matchMedia("(prefers-reduced-motion: reduce)").matches;
          document.getElementById("mapa-secao")?.scrollIntoView({ behavior: reduzir ? "auto" : "smooth" });
          deps.emitir("selecao", im);
        },
      }, id);
    });
    final.replaceChildren(
      h("p", { class: `selo-veredito veredito-${execucao.veredito}` },
        "Veredito do juiz: ", h("strong", {}, NOMES_VEREDITO[execucao.veredito] ?? execucao.veredito)),
      h("p", { class: "final-rotulo" }, "Resposta do agente (como registrada)"),
      resposta, verTudo,
      h("p", { class: "final-justificativa" }, h("span", { class: "final-rotulo" }, "Justificativa: "), execucao.justificativa),
      citados.length ? h("div", { class: "final-citados" }, h("span", { class: "final-rotulo" }, "Imóveis citados: "), ...citados) : null,
    );
    final.hidden = false;
    // Só oferece "ver tudo" quando o texto passa das 6 linhas.
    verTudo.hidden = resposta.scrollHeight <= resposta.clientHeight + 2;
  }

  function desenhar(t, semMovimento) {
    const est = estadoEm(execucao, t);
    grafo.desenhar(execucao, est, semMovimento);
    const c = contadoresEm(execucao, t);
    valores.modelo.textContent = inteiro.format(c.chamadasModelo);
    valores.ferramentas.textContent = inteiro.format(c.chamadasFerramenta);
    valores.tokens.textContent = inteiro.format(c.tokens);
    valores.tempo.textContent = formatarSegundos(Math.min(t, execucao.latencia));
    if (est.indice === ultimo.indice && est.concluido === ultimo.concluido) return;
    const visiveis = est.concluido ? itens.length : est.indice + 1;
    itens.forEach((li, i) => {
      li.hidden = i >= visiveis;
      li.classList.toggle("atual", i === est.indice && !est.concluido);
    });
    status.textContent = est.concluido
      ? `Concluído em ${formatarSegundos(execucao.latencia)}`
      : `Passo ${est.indice + 1} de ${itens.length}`;
    el.classList.toggle("concluida", est.concluido);
    const atual = itens[est.indice];
    if (atual && !est.concluido) {
      const fim = atual.offsetTop + atual.offsetHeight;
      if (fim > registro.scrollTop + registro.clientHeight) registro.scrollTop = fim - registro.clientHeight;
      if (atual.offsetTop < registro.scrollTop) registro.scrollTop = atual.offsetTop;
    }
    if (est.concluido && !ultimo.concluido) montarFinal();
    if (!est.concluido) {
      final.hidden = true;
      final.replaceChildren();
    }
    ultimo = { indice: est.indice, concluido: est.concluido };
  }

  return { el, registro, definir, desenhar };
}

/** Nome da propriedade CSS com a cor fixa da arquitetura. */
export function corArq(id) {
  if (id.endsWith("verificador")) return "--arq-verificador";
  if (id.endsWith("supervisor")) return "--arq-supervisor";
  return "--arq-unico";
}

/**
 * Monta o replay em `container`. `deps` = { estado, emitir } de main.js, usados para levar
 * um imóvel citado ao mapa.
 */
export function criarReplay(container, benchmark, deps) {
  const movimento = matchMedia("(prefers-reduced-motion: reduce)");
  const relogio = { t: 0, max: 1, tocando: false, velocidade: 1, anterior: 0, quadro: 0 };
  let pergunta = null;

  const seletor = criarSeletor(benchmark, (p) => escolher(p, true));
  const enunciado = h("p", { class: "replay-enunciado" });
  const colunas = benchmark.sistemas.map((s) => criarColuna(s, benchmark, deps));

  const btnTocar = h("button", { type: "button", class: "btn btn-sec destaque lt-tocar", onclick: () => alternar() });
  const btnAnterior = h("button", {
    type: "button", class: "btn btn-sec", "aria-label": "Passo anterior",
    onclick: () => pular(fronteiraAnterior(execucoes(), relogio.t)),
  }, "◀", h("span", { class: "lt-texto" }, " Passo anterior"));
  const btnProximo = h("button", {
    type: "button", class: "btn btn-sec", "aria-label": "Próximo passo",
    onclick: () => pular(proximaFronteira(execucoes(), relogio.t)),
  }, h("span", { class: "lt-texto" }, "Próximo passo "), "▶");
  const velocidades = VELOCIDADES.map((v) => h("button", {
    type: "button", "aria-pressed": String(v === 1), onclick: () => {
      relogio.velocidade = v;
      velocidades.forEach((b, i) => b.setAttribute("aria-pressed", String(VELOCIDADES[i] === v)));
    },
  }, textoVelocidade(v)));
  const grupoVelocidade = h("div", { class: "segmentado lt-velocidade", role: "group", "aria-label": "Velocidade" },
    ...velocidades);
  const trilho = h("input", {
    type: "range", class: "lt-trilho", min: 0, step: 0.01, value: 0, "aria-label": "Instante do replay",
    oninput: () => {
      pausar();
      relogio.t = Number(trilho.value);
      desenhar();
    },
  });
  const marcas = h("div", { class: "lt-marcas", "aria-hidden": "true" });
  const leitura = h("output", { class: "lt-leitura" });

  const execucoes = () => benchmark.sistemas.map((s) => pergunta.execucoes[s.id]);
  const semMovimento = () => movimento.matches;

  function desenhar() {
    for (const c of colunas) c.desenhar(relogio.t, semMovimento());
    trilho.value = relogio.t;
    const texto = `${formatarSegundos(relogio.t)} / ${formatarSegundos(relogio.max)}`;
    leitura.textContent = texto;
    trilho.setAttribute("aria-valuetext", texto);
  }

  function atualizarBotoes() {
    btnTocar.textContent = relogio.tocando ? "❚❚ Pausar" : relogio.t >= relogio.max ? "↺ Repetir" : "▶ Reproduzir";
    btnTocar.hidden = semMovimento();
    grupoVelocidade.hidden = semMovimento();
    // O registro só é anunciado no modo passo a passo, para não inundar o leitor de tela.
    for (const c of colunas) c.registro.setAttribute("aria-live", relogio.tocando ? "off" : "polite");
  }

  function quadro(agora) {
    const dt = Math.min(0.1, (agora - relogio.anterior) / 1000) * relogio.velocidade;
    relogio.anterior = agora;
    relogio.t = Math.min(relogio.max, relogio.t + dt);
    desenhar();
    if (relogio.t >= relogio.max) pausar();
    else relogio.quadro = requestAnimationFrame(quadro);
  }

  function tocar() {
    if (semMovimento() || relogio.tocando) return;
    if (relogio.t >= relogio.max) relogio.t = 0;
    relogio.tocando = true;
    relogio.anterior = performance.now();
    relogio.quadro = requestAnimationFrame(quadro);
    atualizarBotoes();
  }

  function pausar() {
    cancelAnimationFrame(relogio.quadro);
    relogio.tocando = false;
    atualizarBotoes();
  }

  const alternar = () => (relogio.tocando ? pausar() : tocar());

  function pular(t) {
    pausar();
    relogio.t = Math.min(relogio.max, Math.max(0, t));
    desenhar();
    atualizarBotoes();
  }

  function escolher(p, reproduzir) {
    pausar();
    pergunta = p;
    seletor.marcar(p);
    enunciado.replaceChildren(
      h("span", { class: "replay-enunciado-cat" }, `Pergunta ${p.id} · ${nomeCategoria(p.categoria)}`),
      h("span", {}, `“${p.texto}”`));
    relogio.max = duracaoMaxima(p.execucoes);
    relogio.t = 0;
    trilho.max = relogio.max;
    marcas.replaceChildren(...benchmark.sistemas.map((s) => {
      const lat = p.execucoes[s.id].latencia;
      return h("span", {
        class: "lt-marca", title: `${s.nome} termina em ${formatarSegundos(lat)}`,
        style: `left: ${(lat / relogio.max) * 100}%; background: var(${corArq(s.id)})`,
      });
    }));
    for (const c of colunas) c.definir(p);
    desenhar();
    atualizarBotoes();
    if (reproduzir) tocar();
  }

  const legenda = h("ul", { class: "replay-legenda", "aria-label": "Cores das mensagens" },
    ...[["neutro", "pergunta e resposta"], ["arquitetura", "delegação, rascunho e relatório"],
      ["ferramenta", "ferramenta MCP"], ["aprovado", "aprovado"], ["reprovado", "reprovado ou revisão"]]
      .map(([cat, texto]) => h("li", {}, h("span", { class: `legenda-pulso cat-${cat}`, "aria-hidden": "true" }), texto)));

  container.append(
    h("h3", { class: "arena-subtitulo" }, "Replay: como os agentes conversam"),
    h("p", { class: "arena-suave" },
      "Escolha uma pergunta e acompanhe as mensagens entre o usuário, os agentes e o servidor MCP. "
        + "As três arquiteturas correm no mesmo relógio: quem termina primeiro revela sua resposta primeiro."),
    seletor.el, enunciado, legenda,
    h("div", { class: "replay-colunas" }, ...colunas.map((c) => c.el)),
    h("div", { class: "linha-tempo", role: "group", "aria-label": "Linha do tempo" },
      h("div", { class: "lt-botoes" }, btnAnterior, btnTocar, btnProximo, grupoVelocidade),
      h("div", { class: "lt-pista" }, h("div", { class: "lt-trilho-caixa" }, trilho, marcas), leitura)),
    h("p", { class: "nota-fidelidade", role: "note" },
      h("strong", {}, "Sobre a animação: "), benchmark.nota_fidelidade),
  );

  movimento.addEventListener("change", () => {
    if (semMovimento()) pausar();
    desenhar();
    atualizarBotoes();
  });
  escolher(benchmark.perguntas[0], false);

  // Reprodução automática na primeira vez que o replay aparece na tela.
  const observador = new IntersectionObserver((entradas) => {
    if (!entradas.some((e) => e.isIntersecting)) return;
    observador.disconnect();
    if (relogio.t === 0) tocar();
  }, { threshold: 0.5 });
  observador.observe(colunas[0].el);
}
