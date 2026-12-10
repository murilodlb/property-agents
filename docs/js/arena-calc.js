// Cálculos puros da Arena dos agentes: nomes dos nós, arestas, fronteiras de passo e textos.
// Sem DOM: testado em Node (tests/js/arena.test.mjs).
import { duracaoPasso } from "./replay.js";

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

/** Rótulo do nó em uma ou duas linhas, para caber abaixo do nó no palco. */
export function linhasDoNo(no) {
  return ROTULOS_NOS[no] ?? [no.replaceAll("_", " ")];
}

/** Nome legível do nó ("Pesquisador de mercado"). */
export function nomeDoNo(no) {
  return linhasDoNo(no).join(" ");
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
