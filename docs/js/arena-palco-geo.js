// Geometria do palco da Arena: posição das três constelações num viewBox, foco (largura das
// colunas), curvas das mensagens e posição dos balões. Funções puras, sem DOM: testadas em Node
// (tests/js/arena-palco.test.mjs).

/** Altura do viewBox do palco; a largura depende do modo (três colunas ou uma). */
export const ALTURA_PALCO = 600;
/** Largura de cada coluna no modo de três constelações. */
export const LARGURA_COLUNA = 440;
/** Largura do viewBox no celular, com uma constelação por vez. */
export const LARGURA_UMA = 420;
/** Linhas fixas (y): cabeçalho, céu (usuário), agentes principais, especialistas, chão (MCP). */
export const FAIXAS = { cabeca: 44, ceu: 100, principal: 226, especialistas: 370, chao: 534 };
/** Tamanho estimado de um balão de fala, em unidades do viewBox. */
export const BALAO = { largura: 168, altura: 66 };

const RAIOS = { usuario: 20, mcp: 24, principal: 28, especialista: 22 };
const PRINCIPAIS = new Set(["agente_unico", "gerador", "verificador", "supervisor"]);
const ESPACO_PRINCIPAIS = 170;
const ESPACO_ESPECIALISTAS = 136;
// Rótulo de até duas linhas abaixo do nó (usuário e MCP não têm: a faixa já diz quem são).
const ALTURA_ROTULO = 34;
const MEIA_LARGURA_ROTULO = 54;
// Largura do texto mais longo de uma linha de rótulo ("Pesquisador") a 12 px.
const LARGURA_TEXTO_ROTULO = 74;

const limitar = (v, min, max) => Math.min(max, Math.max(min, v));

/** Papel visual do nó: "usuario", "mcp", "principal" ou "especialista". */
export function papelDoNo(no) {
  if (no === "usuario" || no === "mcp") return no;
  return PRINCIPAIS.has(no) ? "principal" : "especialista";
}

/** true para os nós com rótulo de texto abaixo do círculo. */
export function temRotulo(no) {
  const papel = papelDoNo(no);
  return papel === "principal" || papel === "especialista";
}

/**
 * Layout base do palco. `modo` "tres": uma coluna de LARGURA_COLUNA por sistema, lado a lado; "uma": todas
 * as constelações no mesmo lugar (o celular mostra uma por vez). Usuário no céu e MCP no chão,
 * na mesma altura em todas as colunas. Devolve { largura, altura, modo, constelacoes: { id:
 * { x0, x1, cx, escala, nos: { no: { x, y, r, papel } } } } }.
 */
export function layoutPalco(sistemas, modo) {
  const uma = modo === "uma";
  const largura = uma ? LARGURA_UMA : LARGURA_COLUNA * sistemas.length;
  const constelacoes = {};
  sistemas.forEach((s, i) => {
    const x0 = uma ? 0 : i * LARGURA_COLUNA;
    const x1 = uma ? largura : x0 + LARGURA_COLUNA;
    const cx = (x0 + x1) / 2;
    const principais = s.nos.filter((n) => papelDoNo(n) === "principal");
    const especialistas = s.nos.filter((n) => papelDoNo(n) === "especialista");
    const espalhar = (lista, no, passo) => cx + (lista.indexOf(no) - (lista.length - 1) / 2) * passo;
    const nos = {};
    for (const no of s.nos) {
      const papel = papelDoNo(no);
      let x = cx;
      let y = FAIXAS.ceu;
      if (papel === "mcp") y = FAIXAS.chao;
      if (papel === "principal") {
        x = espalhar(principais, no, ESPACO_PRINCIPAIS);
        y = FAIXAS.principal;
      }
      if (papel === "especialista") {
        x = espalhar(especialistas, no, ESPACO_ESPECIALISTAS);
        y = FAIXAS.especialistas;
      }
      nos[no] = { x, y, r: RAIOS[papel], papel };
    }
    constelacoes[s.id] = { x0, x1, cx, escala: 1, nos };
  });
  return { largura, altura: ALTURA_PALCO, modo: uma ? "uma" : "tres", constelacoes };
}

/**
 * Foco de câmera como largura de coluna: cada constelação recebe largura proporcional ao seu
 * peso e se espalha (ou se comprime) na horizontal, com nós maiores ou menores. As alturas não
 * mudam, então céu e chão continuam alinhados. No modo "uma" devolve o próprio layout.
 */
export function aplicarFoco(layout, pesos) {
  if (layout.modo === "uma") return layout;
  const ids = Object.keys(layout.constelacoes);
  const soma = ids.reduce((acc, id) => acc + (pesos[id] ?? 1), 0);
  const constelacoes = {};
  let x0 = 0;
  for (const id of ids) {
    const base = layout.constelacoes[id];
    const largura = (layout.largura * (pesos[id] ?? 1)) / soma;
    const cx = x0 + largura / 2;
    const fx = limitar(largura / (base.x1 - base.x0), 0.7, 1.3);
    const escala = 0.6 + 0.4 * fx;
    const nos = {};
    for (const [no, n] of Object.entries(base.nos)) nos[no] = { ...n, x: cx + (n.x - base.cx) * fx, r: n.r * escala };
    constelacoes[id] = { x0, x1: x0 + largura, cx, escala, nos };
    x0 += largura;
  }
  return { ...layout, constelacoes };
}

/**
 * Curva quadrática da mensagem de `a` para `b` ({x, y, r}): arqueia para a direita de quem
 * viaja, então ida e volta formam uma lente. As pontas saem da borda dos círculos.
 */
export function curvaDaAresta(a, b, curvatura = 0.14) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const comprimento = Math.hypot(dx, dy) || 1;
  const c = {
    x: (a.x + b.x) / 2 - (dy / comprimento) * curvatura * comprimento,
    y: (a.y + b.y) / 2 + (dx / comprimento) * curvatura * comprimento,
  };
  const naBorda = (n) => {
    const d = Math.hypot(c.x - n.x, c.y - n.y) || 1;
    return { x: n.x + ((c.x - n.x) / d) * n.r, y: n.y + ((c.y - n.y) / d) * n.r };
  };
  return { p0: naBorda(a), c, p2: naBorda(b) };
}

/** Ponto {x, y} e ângulo da tangente (rad) da curva no parâmetro s (0–1, limitado). */
export function pontoNaCurva(curva, s) {
  const u = limitar(s, 0, 1);
  const { p0, c, p2 } = curva;
  const a = (1 - u) * (1 - u);
  const b = 2 * (1 - u) * u;
  const d = u * u;
  const tx = 2 * (1 - u) * (c.x - p0.x) + 2 * u * (p2.x - c.x);
  const ty = 2 * (1 - u) * (c.y - p0.y) + 2 * u * (p2.y - c.y);
  return { x: a * p0.x + b * c.x + d * p2.x, y: a * p0.y + b * c.y + d * p2.y, angulo: Math.atan2(ty, tx) };
}

/** Caixa {x0, y0, x1, y1} ocupada pelo nó: círculo e, se houver, o rótulo abaixo. */
export function pegadaDoNo(no, n) {
  const meia = temRotulo(no) ? Math.max(n.r, MEIA_LARGURA_ROTULO) : n.r;
  const baixo = temRotulo(no) ? n.r + ALTURA_ROTULO : n.r;
  return { x0: n.x - meia, y0: n.y - n.r, x1: n.x + meia, y1: n.y + baixo };
}

/**
 * Caixas que o balão do próprio emissor não pode cobrir: o disco e o texto do rótulo (mais
 * estreito que a folga de `pegadaDoNo`, que separa nós vizinhos).
 */
export function pegadaDoEmissor(no, n) {
  const disco = { x0: n.x - n.r, y0: n.y - n.r, x1: n.x + n.r, y1: n.y + n.r };
  if (!temRotulo(no)) return [disco];
  return [disco, { x0: n.x - LARGURA_TEXTO_ROTULO / 2, y0: n.y + n.r + 5, x1: n.x + LARGURA_TEXTO_ROTULO / 2, y1: n.y + n.r + ALTURA_ROTULO }];
}

const areaComum = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

function candidatos(no, n) {
  const { largura: w, altura: h } = BALAO;
  const abaixoDe = n.y + (temRotulo(no) ? n.r + ALTURA_ROTULO : n.r) + 8;
  return [
    { lado: "direita", x: n.x + n.r + 12, y: n.y - 6, caixa: { x0: n.x + n.r + 12, y0: n.y - 6 - h / 2, x1: n.x + n.r + 12 + w, y1: n.y - 6 + h / 2 } },
    { lado: "esquerda", x: n.x - n.r - 12, y: n.y - 6, caixa: { x0: n.x - n.r - 12 - w, y0: n.y - 6 - h / 2, x1: n.x - n.r - 12, y1: n.y - 6 + h / 2 } },
    { lado: "abaixo", x: n.x, y: abaixoDe, caixa: { x0: n.x - w / 2, y0: abaixoDe, x1: n.x + w / 2, y1: abaixoDe + h } },
    { lado: "acima", x: n.x, y: n.y - n.r - 10, caixa: { x0: n.x - w / 2, y0: n.y - n.r - 10 - h, x1: n.x + w / 2, y1: n.y - n.r - 10 } },
  ];
}

/**
 * Onde pôr o balão de fala de `no` (o emissor) na constelação `k` de `layout`, para uma
 * mensagem rumo a `destino` (ou null). Escolhe, entre direita, esquerda, abaixo e acima, o lado
 * que não cobre nós, não sai do palco, sai menos da coluna e cobre menos o caminho da mensagem.
 * Balões acima e abaixo deslizam na horizontal para caber. Devolve { lado, x, y, caixa }: (x, y)
 * é o ponto de onde sai a ponta do balão.
 */
export function caixaDoBalao(layout, k, no, destino) {
  const constelacao = layout.constelacoes[k];
  const n = constelacao.nos[no];
  const curva = destino && constelacao.nos[destino] ? curvaDaAresta(n, constelacao.nos[destino]) : null;
  const amostras = curva ? Array.from({ length: 9 }, (_, i) => pontoNaCurva(curva, (i + 1) / 10)) : [];
  const pegadas = Object.entries(constelacao.nos).flatMap(([nome, m]) => (nome === no ? pegadaDoEmissor(nome, m) : [pegadaDoNo(nome, m)]));
  const palco = { x0: 4, y0: FAIXAS.cabeca, x1: layout.largura - 4, y1: layout.altura - 4 };
  let melhor = null;
  candidatos(no, n).forEach((cand, ordem) => {
    const caixa = { ...cand.caixa };
    if (cand.lado === "abaixo" || cand.lado === "acima") {
      // Desliza para dentro da coluna (e do palco), mantendo a ponta sobre o nó.
      const min = Math.max(palco.x0, constelacao.x0 + 4);
      const max = Math.min(palco.x1, constelacao.x1 - 4);
      const desvio = Math.max(0, min - caixa.x0) - Math.max(0, caixa.x1 - max);
      caixa.x0 += desvio;
      caixa.x1 += desvio;
    }
    const cobreNos = pegadas.reduce((acc, p) => acc + areaComum(caixa, p), 0);
    const largura = caixa.x1 - caixa.x0;
    const altura = caixa.y1 - caixa.y0;
    const foraDoPalco = largura * altura - areaComum(caixa, palco);
    const foraDaColuna = largura - Math.max(0, Math.min(caixa.x1, constelacao.x1) - Math.max(caixa.x0, constelacao.x0));
    const cobreCaminho = amostras.filter((p) => p.x > caixa.x0 && p.x < caixa.x1 && p.y > caixa.y0 && p.y < caixa.y1).length;
    const custo = (cobreNos + foraDoPalco) * 100 + foraDaColuna * 5 + cobreCaminho * 30 + ordem;
    if (!melhor || custo < melhor.custo) melhor = { ...cand, caixa, custo };
  });
  const { custo, ...resultado } = melhor;
  return resultado;
}

/** Converte (x, y) do viewBox em pixels do elemento, com o encaixe "meet" centralizado. */
export function encaixe(larguraPx, alturaPx, layout) {
  const escala = Math.min(larguraPx / layout.largura, alturaPx / layout.altura);
  return {
    escala,
    dx: (larguraPx - layout.largura * escala) / 2,
    dy: (alturaPx - layout.altura * escala) / 2,
  };
}
