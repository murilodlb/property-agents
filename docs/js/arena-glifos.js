// Desenhos do palco da Arena: glifos dos papéis (caminhos SVG numa grade 24×24, só traço) e as
// formas das partículas de mensagem (centradas em 0,0, apontando para +x). As mesmas strings
// servem ao SVG dos nós, à legenda e ao canvas (via Path2D).

const GLIFOS = {
  usuario: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20.5c1.2-3.8 4-5.8 7.5-5.8s6.3 2 7.5 5.8",
  agente_unico: "M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M12 4.5V8 M9 13v1 M15 13v1",
  gerador: "M4 20l1-4.2L15.5 5.3a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19 4 20z M13.8 7l3.2 3.2",
  verificador: "M12 3l7 2.8v5.4c0 4.4-2.9 7.9-7 9.8-4.1-1.9-7-5.4-7-9.8V5.8L12 3z M8.6 12.2l2.4 2.4 4.4-4.8",
  supervisor: "M9.5 3.5h5v4h-5z M3.5 16.5h5v4h-5z M9.5 16.5h5v4h-5z M15.5 16.5h5v4h-5z M12 7.5v9 M6 16.5V12h12v4.5",
  pesquisador_mercado: "M4 20h16 M5 16l4.5-5 3.5 3.2L19 7 M15.5 7H19v3.5",
  analista_imoveis: "M3.5 11.5L12 4l8.5 7.5 M6 9.8V20h12V9.8 M10 20v-5.5h4V20",
  analista_financeiro: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M14.8 9.2c-.5-1-1.6-1.6-2.8-1.6-1.6 0-2.8.9-2.8 2.1 0 2.9 5.8 1.6 5.8 4.6 0 1.2-1.2 2.1-2.9 2.1-1.4 0-2.5-.6-3-1.7 M12 6v1.6 M12 16.4V18",
  mcp: "M4.5 4h15v6.5h-15z M4.5 13.5h15V20h-15z M8 7.2v.1 M8 16.7v.1 M12 7.2h4.5 M12 16.7h4.5",
};
const GLIFO_PADRAO = "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z";

/** Caminho SVG (grade 24×24) do glifo de um nó; um círculo para papéis desconhecidos. */
export function glifoDoNo(no) {
  return GLIFOS[no] ?? GLIFO_PADRAO;
}

const FORMAS = {
  circulo: "M5 0A5 5 0 1 1-5 0 5 5 0 1 1 5 0z",
  anel: "M5 0A5 5 0 1 1-5 0 5 5 0 1 1 5 0z",
  losango: "M6.5 0L0 6.5-6.5 0 0-6.5z",
  seta: "M7 0L-5 5.5-2.5 0-5-5.5z",
  quadrado: "M-4.6-4.6h9.2v9.2h-9.2z",
  estrela: "M8 0L2 2 0 8-2 2-8 0-2-2 0-8 2-2z",
};

/** Caminho SVG da forma da partícula (centrada em 0,0; a "seta" aponta para +x). */
export function caminhoDaForma(forma) {
  return FORMAS[forma] ?? FORMAS.circulo;
}

/** true para formas só de contorno (o anel do retorno: conteúdo não gravado). */
export function formaVazada(forma) {
  return forma === "anel";
}

/** Itens da legenda do palco: [tipo de passo, forma, categoria de cor, texto]. */
export const LEGENDA_MENSAGENS = [
  ["pergunta", "circulo", "neutro", "pergunta"],
  ["resposta", "estrela", "neutro", "resposta final"],
  ["delegacao", "seta", "arquitetura", "delegação"],
  ["relatorio", "quadrado", "arquitetura", "relatório ou rascunho"],
  ["chamada_ferramenta", "losango", "ferramenta", "chamada de ferramenta MCP"],
  ["retorno_ferramenta", "anel", "ferramenta", "retorno (conteúdo não gravado)"],
  ["veredito", "circulo", "aprovado", "veredito do juiz (verde aprova, vermelho reprova)"],
  ["revisao", "seta", "reprovado", "pedido de revisão"],
];
