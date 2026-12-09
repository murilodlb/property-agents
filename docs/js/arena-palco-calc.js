// Estado do palco da Arena em função do relógio: usos das arestas, impactos, momentos, foco de
// câmera, estilo das mensagens, texto dos balões e placar. Tudo é função pura do instante t,
// derivada de estadoEm/contadoresEm (replay.js), para que arrastar a linha do tempo seja exato.
// Sem DOM: testado em Node (tests/js/arena-palco.test.mjs).
import { contadoresEm, duracaoPasso, estadoEm } from "./replay.js";
import { categoriaDoPasso, nomeDoNo } from "./arena-calc.js";

/** Duração mínima (s) de um momento na tela: passos rápidos ainda dão tempo de ler a legenda. */
export const DURACAO_MOMENTO = 1.8;
/** Duração (s) da onda de chegada de uma mensagem no nó de destino. */
export const DURACAO_IMPACTO = 0.5;
/** Rampa (s) de entrada e saída do foco de câmera. */
export const RAMPA_FOCO = 0.35;
/** Segundos de cena depois da última resposta, para o selo e o resumo entrarem. */
export const CAUDA = 1.5;

const suave = (x) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/** Progresso eased (0–1) da partícula ao longo da curva, a partir do progresso do passo. */
export function viagem(progresso) {
  return suave(progresso);
}

/** Chave de uma aresta dirigida ("de>para"). */
export function chaveDirigida(de, para) {
  return `${de}>${para}`;
}

/** Pares [de, para] dirigidos usados em alguma das execuções, ordenados; ignora laços. */
export function arestasDirigidas(execucoes) {
  const chaves = new Set();
  for (const e of execucoes) for (const p of e.passos) if (p.de !== p.para) chaves.add(chaveDirigida(p.de, p.para));
  return [...chaves].sort().map((k) => k.split(">"));
}

/**
 * Quantas mensagens já chegaram por cada aresta dirigida até t: Map "de>para" → contagem.
 * Uma mensagem conta ao chegar, isto é, no fim do seu passo.
 */
export function usosDasArestas(execucao, t) {
  const { indice, concluido } = estadoEm(execucao, t);
  const chegaram = concluido ? execucao.passos.length : indice;
  const usos = new Map();
  for (const p of execucao.passos.slice(0, chegaram)) {
    if (p.de === p.para) continue;
    const k = chaveDirigida(p.de, p.para);
    usos.set(k, (usos.get(k) ?? 0) + 1);
  }
  return usos;
}

/** Fim (s) do passo i: a chegada da mensagem. O último termina exatamente na latência. */
function fimDoPasso(execucao, i) {
  return i === execucao.passos.length - 1 ? execucao.latencia : (i + 1) * duracaoPasso(execucao);
}

/** Chegadas ainda visíveis em t: [{ no, indice, idade }] com 0 ≤ idade < duracao. */
export function impactosEm(execucao, t, duracao = DURACAO_IMPACTO) {
  const impactos = [];
  execucao.passos.forEach((p, i) => {
    const idade = t - fimDoPasso(execucao, i);
    if (idade >= 0 && idade < duracao) impactos.push({ no: p.para, indice: i, idade });
  });
  return impactos;
}

const minusculaInicial = (texto) => texto.charAt(0).toLowerCase() + texto.slice(1);

/**
 * Momentos de uma execução, em ordem: { tipo, t, duracao, indice, no, legenda }. Tipos:
 * "delegacao", "reprovacao", "revisao", "aprovacao" (no instante em que a mensagem parte) e
 * "resposta" (na chegada da resposta final, isto é, na latência).
 */
export function momentosDaExecucao(execucao) {
  const d = duracaoPasso(execucao);
  const momentos = [];
  execucao.passos.forEach((p, i) => {
    let tipo = null;
    let legenda = "";
    let t = i * d;
    if (p.tipo === "delegacao") {
      tipo = "delegacao";
      legenda = `${nomeDoNo(p.de)} delega ao ${minusculaInicial(nomeDoNo(p.para))}`;
    } else if (p.tipo === "veredito") {
      const aprovado = p.rotulo === "Aprovado";
      tipo = aprovado ? "aprovacao" : "reprovacao";
      legenda = `${nomeDoNo(p.de)} ${aprovado ? "aprova" : "reprova"} o rascunho`;
    } else if (p.tipo === "revisao") {
      tipo = "revisao";
      legenda = `${nomeDoNo(p.de)} pede revisão`;
    } else if (p.tipo === "resposta") {
      tipo = "resposta";
      legenda = `${nomeDoNo(p.de)} entrega a resposta final`;
      t = fimDoPasso(execucao, i);
    }
    if (tipo) momentos.push({ tipo, t, duracao: Math.max(d, DURACAO_MOMENTO), indice: i, no: p.de, legenda });
  });
  return momentos;
}

/** O momento mais recente em cartaz no instante t, com a idade (s); null se nenhum. */
export function momentoEm(momentos, t) {
  let atual = null;
  for (const m of momentos) if (t >= m.t && t < m.t + m.duracao) atual = m;
  return atual ? { momento: atual, idade: t - atual.t } : null;
}

/**
 * Destaque de câmera (0–1) de cada sistema em t. Ganha destaque quem vive um momento (com
 * rampas suaves) e quem continua trabalhando depois que outro sistema terminou. Se todos estão
 * igualmente relevantes (ou todos terminaram), o destaque é 0 para todos: o palco mostra os três.
 * `execucoes` e `momentos` são objetos { id: … }.
 */
export function focoDaCamera(execucoes, momentos, t) {
  const ids = Object.keys(execucoes);
  const relevancia = {};
  for (const id of ids) {
    const e = execucoes[id];
    let r = 0;
    if (t < e.latencia) {
      const outros = ids.filter((o) => o !== id).map((o) => execucoes[o].latencia);
      const primeiroFim = Math.min(...outros);
      if (t >= primeiroFim) r = suave((t - primeiroFim) / RAMPA_FOCO);
    }
    for (const m of momentos[id] ?? []) {
      if (t < m.t || t > m.t + m.duracao) continue;
      r = Math.max(r, Math.min(suave((t - m.t) / RAMPA_FOCO), suave((m.t + m.duracao - t) / RAMPA_FOCO)));
    }
    relevancia[id] = r;
  }
  const minimo = Math.min(...Object.values(relevancia));
  return Object.fromEntries(ids.map((id) => [id, relevancia[id] - minimo]));
}

const FORMAS = {
  pergunta: "circulo",
  resposta: "estrela",
  chamada_ferramenta: "losango",
  retorno_ferramenta: "anel",
  delegacao: "seta",
  revisao: "seta",
  relatorio: "quadrado",
  rascunho: "quadrado",
  veredito: "circulo",
};

/** Forma e categoria de cor da partícula: { forma, cor } (cor = categoriaDoPasso). */
export function estiloDaMensagem(passo) {
  return { forma: FORMAS[passo.tipo] ?? "circulo", cor: categoriaDoPasso(passo) };
}

/** Corta `texto` (espaços colapsados) em até `max` caracteres, na última palavra, com "…". */
export function truncar(texto, max) {
  const limpo = texto.replace(/\s+/g, " ").trim();
  if (limpo.length <= max) return limpo;
  const corte = limpo.slice(0, max - 1);
  const espaco = corte.lastIndexOf(" ");
  return `${(espaco > max * 0.5 ? corte.slice(0, espaco) : corte).replace(/[\s,.;:·-]+$/, "")}…`;
}

// Tira só a marcação Markdown (negrito, títulos, tabelas), sem mudar palavras nem números.
const semMarkdown = (texto) => texto.replace(/\*\*|__|`|^#+\s*/gm, "").replace(/\|?\s*:?-{3,}:?\s*\|?/g, " ")
  .replace(/\s*\|\s*/g, " · ").replace(/^\s*[-*]\s+/gm, "");

function argumentos(detalhe) {
  let valor;
  try {
    valor = JSON.parse(detalhe);
  } catch {
    return detalhe;
  }
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return detalhe;
  const fmt = (v) => (Array.isArray(v) ? v.map(fmt).join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v));
  return Object.entries(valor).map(([k, v]) => `${k}: ${fmt(v)}`).join(" · ");
}

const TIPOS = {
  pergunta: "Pergunta",
  resposta: "Resposta final",
  chamada_ferramenta: "Chamada de ferramenta",
  retorno_ferramenta: "Retorno da ferramenta",
  delegacao: "Delegação",
  relatorio: "Relatório",
  rascunho: "Rascunho",
  veredito: "Veredito",
  revisao: "Pedido de revisão",
};

/**
 * Texto do balão de fala de um passo, só com o que foi gravado: { tipo, titulo, corpo, suave }.
 * Ferramentas mostram o nome e os argumentos gravados; retornos dizem que o conteúdo não foi
 * gravado; detalhes vazios dizem que o texto não está no registro.
 */
export function textoDoBalao(passo, max = 110) {
  const tipo = TIPOS[passo.tipo] ?? passo.tipo;
  if (passo.tipo === "retorno_ferramenta") {
    return { tipo, titulo: passo.rotulo, corpo: "conteúdo do retorno não gravado", suave: true };
  }
  let titulo = "";
  if (passo.tipo === "chamada_ferramenta") titulo = passo.rotulo;
  if (passo.tipo === "veredito") titulo = passo.rotulo;
  if (passo.tipo === "delegacao") titulo = `para o ${minusculaInicial(nomeDoNo(passo.para))}`;
  const bruto = passo.tipo === "chamada_ferramenta" ? argumentos(passo.detalhe) : semMarkdown(passo.detalhe ?? "");
  const corpo = truncar(bruto, max);
  if (!corpo) return { tipo, titulo, corpo: "conteúdo não incluído no registro", suave: true };
  return { tipo, titulo, corpo, suave: false };
}

/**
 * Placar de uma execução em t, na escala de tempo comum `duracaoMax` (a da mais lenta):
 * { tempo, modelo, ferramentas, tokens, fracao, meta, chegou }. `fracao` é o comprimento
 * percorrido da pista e `meta`, onde fica a chegada desta execução.
 */
export function placarEm(execucao, t, duracaoMax) {
  const c = contadoresEm(execucao, t);
  const tempo = Math.min(Math.max(0, t), execucao.latencia);
  return {
    tempo,
    modelo: c.chamadasModelo,
    ferramentas: c.chamadasFerramenta,
    tokens: c.tokens,
    fracao: tempo / duracaoMax,
    meta: execucao.latencia / duracaoMax,
    chegou: estadoEm(execucao, t).concluido,
  };
}

/** Ordem de chegada (1, 2, 3…) de cada sistema pela latência; empates dividem a posição. */
export function ordemDeChegada(execucoes) {
  const lat = Object.values(execucoes).map((e) => e.latencia);
  return Object.fromEntries(Object.entries(execucoes)
    .map(([id, e]) => [id, 1 + lat.filter((l) => l < e.latencia).length]));
}
