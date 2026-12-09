// Cálculos puros da Arena dos agentes: layout dos grafos, arestas, fronteiras de passo e textos.
// Sem DOM: testado em Node (tests/js/arena.test.mjs).
import { duracaoPasso } from "./replay.js";

/** Dimensões do viewBox de cada grafo. */
export const VIEWBOX = { largura: 320, altura: 240 };

const ROTULOS_NOS = {
  usuario: ["Usuário"],
  agente_unico: ["Agente"],
  gerador: ["Gerador"],
  verificador: ["Verificador"],
  supervisor: ["Supervisor"],
  pesquisador_mercado: ["Pesquisador", "de mercado"],
  analista_imoveis: ["Analista", "de imóveis"],
  analista_financeiro: ["Analista", "financeiro"],
  mcp: ["Servidor MCP"],
};
const PRINCIPAIS = new Set(["agente_unico", "gerador", "supervisor", "verificador"]);
const ALTURA_NO = 30;
const MARGEM_Y = 24;

/** Rótulo do nó em uma ou duas linhas, para caber na caixa do grafo. */
export function linhasDoNo(no) {
  return ROTULOS_NOS[no] ?? [no.replaceAll("_", " ")];
}

/** Nome legível do nó ("Pesquisador de mercado"). */
export function nomeDoNo(no) {
  return linhasDoNo(no).join(" ");
}

/**
 * Caixa {x, y, largura, altura} (centro) de cada nó: usuário no topo, agentes principais
 * numa linha, especialistas na seguinte e o servidor MCP na base, tudo centralizado.
 */
export function posicoesNos(nos) {
  const linhas = [
    nos.filter((n) => n === "usuario"),
    nos.filter((n) => PRINCIPAIS.has(n)),
    nos.filter((n) => n !== "usuario" && n !== "mcp" && !PRINCIPAIS.has(n)),
    nos.filter((n) => n === "mcp"),
  ].filter((l) => l.length);
  const { largura: W, altura: H } = VIEWBOX;
  const passoY = linhas.length > 1 ? (H - 2 * MARGEM_Y) / (linhas.length - 1) : 0;
  const pos = {};
  linhas.forEach((linha, i) => {
    const n = linha.length;
    const passoX = n === 2 ? 140 : Math.min(106, (W - 8) / n);
    const largura = Math.min(104, passoX - 8);
    linha.forEach((no, j) => {
      pos[no] = { x: W / 2 + (j - (n - 1) / 2) * passoX, y: MARGEM_Y + i * passoY, largura, altura: ALTURA_NO };
    });
  });
  return pos;
}

/** Nome da propriedade CSS com a cor fixa da arquitetura. */
export function corArq(id) {
  if (id.endsWith("verificador")) return "--arq-verificador";
  if (id.endsWith("supervisor")) return "--arq-supervisor";
  return "--arq-unico";
}

/** Chave de uma aresta não direcionada. */
export function chaveAresta(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Pares [a, b] (ordenados) que trocam mensagens em alguma das execuções; ignora laços. */
export function arestasDoSistema(execucoes) {
  const chaves = new Set();
  for (const e of execucoes) {
    for (const p of e.passos) if (p.de !== p.para) chaves.add(chaveAresta(p.de, p.para));
  }
  return [...chaves].sort().map((k) => k.split("|"));
}

/** Ponto do pulso entre `origem` e `destino` no progresso 0–1. */
export function pontoNaAresta(origem, destino, progresso) {
  const p = Math.min(1, Math.max(0, progresso));
  return { x: origem.x + (destino.x - origem.x) * p, y: origem.y + (destino.y - origem.y) * p };
}

/** Frações {inicio, fim} da aresta entre a borda da caixa de origem e a da caixa de destino. */
export function trechoVisivel(origem, destino) {
  const dx = Math.abs(destino.x - origem.x);
  const dy = Math.abs(destino.y - origem.y);
  const saida = (c) => Math.min(dx ? c.largura / 2 / dx : Infinity, dy ? c.altura / 2 / dy : Infinity);
  const inicio = saida(origem);
  const fim = 1 - saida(destino);
  return inicio < fim ? { inicio, fim } : { inicio: 0.5, fim: 0.5 };
}

/** Pontos [ponta, base1, base2] de uma seta de `tamanho` px na borda da caixa de destino. */
export function pontaDaSeta(origem, destino, tamanho) {
  const ponta = pontoNaAresta(origem, destino, trechoVisivel(origem, destino).fim);
  const comprimento = Math.hypot(destino.x - origem.x, destino.y - origem.y) || 1;
  const [ux, uy] = [(destino.x - origem.x) / comprimento, (destino.y - origem.y) / comprimento];
  const [bx, by] = [ponta.x - ux * tamanho, ponta.y - uy * tamanho];
  const meia = tamanho * 0.55;
  return [[ponta.x, ponta.y], [bx - uy * meia, by + ux * meia], [bx + uy * meia, by - ux * meia]];
}

/**
 * Posição do rótulo do pulso no progresso 0–1: segue o pulso pelo trecho central da aresta,
 * ao lado das arestas verticais e acima das horizontais, sem cobrir as caixas dos nós.
 */
export function ancoraDoRotulo(origem, destino, progresso) {
  const { inicio, fim } = trechoVisivel(origem, destino);
  const p = Math.min(0.75, Math.max(0.25, progresso));
  const pt = pontoNaAresta(origem, destino, inicio + (fim - inicio) * p);
  const dx = Math.abs(destino.x - origem.x);
  const dy = Math.abs(destino.y - origem.y);
  if (dy < 1) return { x: pt.x, y: pt.y - origem.altura / 2 - 4, ancora: "middle" };
  if (dx > dy) return { x: pt.x, y: pt.y - 7, ancora: "middle" };
  const esquerda = pt.x > VIEWBOX.largura * 0.7;
  return { x: pt.x + (esquerda ? -9 : 9), y: pt.y + 3, ancora: esquerda ? "end" : "start" };
}

/** Chaves das arestas já percorridas antes do passo `indice`. */
export function arestasPercorridas(passos, indice) {
  const chaves = new Set();
  for (const p of passos.slice(0, indice)) if (p.de !== p.para) chaves.add(chaveAresta(p.de, p.para));
  return chaves;
}

// Margem para que o instante devolvido caia sem ambiguidade dentro do novo passo.
const EPS = 1e-6;

/** Instantes (s) em que algum dos sistemas começa um passo ou termina, ordenados e sem repetição. */
export function fronteirasDePasso(execucoes) {
  const ts = new Set([0]);
  for (const e of execucoes) {
    const d = duracaoPasso(e);
    for (let k = 1; k <= e.passos.length; k++) ts.add(k === e.passos.length ? e.latencia : k * d);
  }
  return [...ts].sort((a, b) => a - b);
}

/** Instante logo após a próxima fronteira de passo depois de `t` (ou `t`, se já passou do fim). */
export function proximaFronteira(execucoes, t) {
  const f = fronteirasDePasso(execucoes).find((x) => x > t + EPS);
  return f === undefined ? t : f + EPS;
}

/** Instante logo após a fronteira de passo anterior a `t` (0 no início). */
export function fronteiraAnterior(execucoes, t) {
  const anteriores = fronteirasDePasso(execucoes).filter((x) => x < t - 2 * EPS);
  const f = anteriores.at(-1);
  return f === undefined || f === 0 ? 0 : f + EPS;
}

/** Categoria de cor do pulso: neutro, arquitetura, ferramenta, aprovado ou reprovado. */
export function categoriaDoPasso(passo) {
  switch (passo.tipo) {
    case "delegacao":
    case "relatorio":
    case "rascunho":
      return "arquitetura";
    case "chamada_ferramenta":
    case "retorno_ferramenta":
      return "ferramenta";
    case "veredito":
      return passo.rotulo === "Aprovado" ? "aprovado" : "reprovado";
    case "revisao":
      return "reprovado";
    default:
      return "neutro";
  }
}

const NOMES_TIPOS = {
  pergunta: "Pergunta",
  delegacao: "Delegação",
  relatorio: "Relatório",
  rascunho: "Rascunho",
  revisao: "Pedido de revisão",
  resposta: "Resposta",
};

/** Rótulo do passo no registro ("Delegação", "Chamada de ferramenta: buscar_imoveis"). */
export function rotuloDoPasso(passo) {
  if (passo.tipo === "chamada_ferramenta") return `Chamada de ferramenta: ${passo.rotulo}`;
  if (passo.tipo === "retorno_ferramenta") return `Retorno da ferramenta: ${passo.rotulo}`;
  if (passo.tipo === "veredito") return `Veredito: ${passo.rotulo}`;
  return NOMES_TIPOS[passo.tipo] ?? passo.rotulo;
}

const NOMES_CATEGORIAS = {
  busca_com_filtro: "Busca com filtro",
  consulta_especifica: "Consulta específica",
  comparacao: "Comparação",
  calculo_financeiro: "Cálculo financeiro",
  pegadinha: "Pegadinha",
  fora_do_escopo: "Fora do escopo",
};

/** Nome legível da categoria de pergunta. */
export function nomeCategoria(id) {
  const nome = NOMES_CATEGORIAS[id];
  if (nome) return nome;
  const texto = id.replaceAll("_", " ");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

const umaCasa = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Segundos com uma casa decimal ("3,2 s"). */
export function formatarSegundos(t) {
  return `${umaCasa.format(t)} s`;
}
