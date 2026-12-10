// Linha do tempo de replay das execuções dos agentes. Sem dependências.

/** Duração de cada passo em segundos (latência dividida igualmente). */
export function duracaoPasso(execucao) {
  return execucao.latencia / execucao.passos.length;
}

/** Estado do replay no instante tSeg: passo atual, progresso nele e fração total. */
export function estadoEm(execucao, tSeg) {
  const n = execucao.passos.length;
  const d = duracaoPasso(execucao);
  const t = Math.max(0, tSeg);
  const indice = Math.min(Math.floor(t / d), n - 1);
  const progresso = Math.min(1, Math.max(0, (t - indice * d) / d));
  const concluido = t >= execucao.latencia;
  return { indice, progresso, concluido, fracaoTotal: concluido ? 1 : (indice + progresso) / n };
}

/** Contadores acumulados (chamadas de ferramenta, tokens, chamadas ao modelo) até tSeg. */
export function contadoresEm(execucao, tSeg) {
  const { indice, concluido, fracaoTotal } = estadoEm(execucao, tSeg);
  const totalTokens = execucao.tokens_entrada + execucao.tokens_saida;
  if (concluido) {
    return {
      chamadasFerramenta: execucao.passos.filter((p) => p.tipo === "chamada_ferramenta").length,
      tokens: totalTokens,
      chamadasModelo: execucao.chamadas_modelo,
    };
  }
  return {
    chamadasFerramenta: execucao.passos.filter((p, i) => i <= indice && p.tipo === "chamada_ferramenta").length,
    tokens: Math.round(totalTokens * fracaoTotal),
    chamadasModelo: Math.round(execucao.chamadas_modelo * fracaoTotal),
  };
}

/** Maior latência entre as execuções de cada sistema. */
export function duracaoMaxima(execucoesPorSistema) {
  return Math.max(...Object.values(execucoesPorSistema).map((e) => e.latencia));
}
