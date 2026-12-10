// Cores do mapa por tema: escala de P/VP, mapa base recolorido e cena solar. Sem DOM nem
// MapLibre no escopo de topo, para ser testado em Node (as cores da legenda, em styles.css,
// são conferidas contra estas por tests/js/tema-css.test.mjs).

/** Paradas da escala divergente de P/VP por tema: [valor, cor]. O claro é mais escuro e saturado. */
export const ESCALAS_PVP = {
  escuro: [
    [0.6, "#1b9e9a"],
    [0.8, "#7fcdbb"],
    [1.0, "#d9d9d9"],
    [1.3, "#fdae61"],
    [1.6, "#e8601c"],
  ],
  claro: [
    [0.6, "#00706c"],
    [0.8, "#2e8c80"],
    [1.0, "#7a746b"],
    [1.3, "#c0620c"],
    [1.6, "#a2360a"],
  ],
};

/** Cor para imóvel sem P/VP de mercado, por tema. */
export const COR_SEM_DADO = { escuro: "#5c6570", claro: "#8e96a0" };

/**
 * Paletas do mapa. `base`: o mapa base inteiro recolorido (figura-fundo: só os dados têm cor);
 * `sol`: volume, sombra, arco e Sol do simulador; `ceu`: o `setSky` do MapLibre por fase.
 */
export const PALETAS_MAPA = {
  escuro: {
    fundo: "#0e1116",
    agua: "#0c1e2b",
    terra: "#121720",
    via: "#212833",
    fronteira: "#39414d",
    rotulo: "#7c8694",
    edificio: "#3a4350",
    edificioOpacidade: 0.7,
    destaque: "#f2c14e",
    sol: {
      volume: "#f2c14e",
      contorno: "#f2c14e",
      arco: "#f2c14e",
      arcoOpacidade: 0.55,
      sol: "#ffd866",
      sombra: "#000000",
      sombraOpacidade: 0.35,
      // Disco iluminado sob o arco: dá contraste à sombra sobre o mapa escuro.
      chaoFator: 1,
      chaoBorda: "#f2c14e",
      chaoBordaOpacidade: 0.35,
    },
    ceu: {
      noite: { "sky-color": "#050a18", "horizon-color": "#0b1631", "fog-color": "#0e1116" },
      crepusculo: { "sky-color": "#1d2a52", "horizon-color": "#e08a4a", "fog-color": "#2a2230" },
      dia: { "sky-color": "#6f9fd8", "horizon-color": "#c9dcf0", "fog-color": "#1a222d" },
    },
  },
  claro: {
    fundo: "#ebe4d8",
    agua: "#bcd2dc",
    terra: "#e4dccd",
    via: "#fbf8f2",
    fronteira: "#a99d8b",
    rotulo: "#6b6255",
    edificio: "#d3cabb",
    edificioOpacidade: 0.85,
    destaque: "#a86e00",
    sol: {
      volume: "#e3a21a",
      contorno: "#8a5a00",
      arco: "#c98a00",
      arcoOpacidade: 0.85,
      sol: "#ffb000",
      // Sombra fria e mais densa: lê bem sobre o chão claro, sem precisar do disco iluminado.
      sombra: "#1f2a3a",
      sombraOpacidade: 0.55,
      chaoFator: 0,
      chaoBorda: "#8a5a00",
      chaoBordaOpacidade: 0.45,
    },
    ceu: {
      noite: { "sky-color": "#0b1530", "horizon-color": "#26365e", "fog-color": "#3a4562" },
      crepusculo: { "sky-color": "#5b6fa8", "horizon-color": "#f0a46a", "fog-color": "#e9d6c4" },
      dia: { "sky-color": "#8fbbe8", "horizon-color": "#e6eef4", "fog-color": "#ebe4d8" },
    },
  },
};

const hexParaRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const temaValido = (tema) => (tema === "claro" ? "claro" : "escuro");

/** Cor (hex) da escala de P/VP do `tema` para o valor dado; null/negativo → cor "sem dado". */
export function corPvp(valor, tema = "escuro") {
  const t = temaValido(tema);
  const escala = ESCALAS_PVP[t];
  if (valor == null || valor < 0) return COR_SEM_DADO[t];
  if (valor <= escala[0][0]) return escala[0][1];
  for (let i = 1; i < escala.length; i++) {
    const [v1, c1] = escala[i];
    if (valor > v1) continue;
    const [v0, c0] = escala[i - 1];
    const f = (valor - v0) / (v1 - v0);
    const [a, b] = [hexParaRgb(c0), hexParaRgb(c1)];
    return `#${a.map((x, k) => Math.round(x + (b[k] - x) * f).toString(16).padStart(2, "0")).join("")}`;
  }
  return escala.at(-1)[1];
}

/** Expressão MapLibre da cor de P/VP (propriedade `pvp`, −1 = sem dado) para o `tema`. */
export function exprCorPvp(tema = "escuro") {
  const t = temaValido(tema);
  return [
    "case",
    ["<", ["get", "pvp"], 0],
    COR_SEM_DADO[t],
    ["interpolate", ["linear"], ["get", "pvp"], ...ESCALAS_PVP[t].flat()],
  ];
}

/** Paleta do mapa para o `tema`. */
export function paletaMapa(tema) {
  return PALETAS_MAPA[temaValido(tema)];
}

/**
 * Recolore o mapa base com a `paleta`: dessatura e uniformiza para que só os dados tenham cor.
 * Só toca as camadas do estilo base (o fundo e as que têm `source-layer` vetorial), nunca as
 * camadas GeoJSON próprias; por isso pode ser chamada de novo a cada troca de tema.
 */
export function harmonizarBase(map, paleta) {
  for (const camada of map.getStyle().layers) {
    const { id, type: tipo } = camada;
    const fonte = camada["source-layer"];
    if (tipo === "background") {
      map.setPaintProperty(id, "background-color", paleta.fundo);
      continue;
    }
    if (!fonte) continue;
    if (tipo === "fill" && fonte === "water") map.setPaintProperty(id, "fill-color", paleta.agua);
    else if (tipo === "fill") {
      // Padrões (ex.: "wood-pattern") nem sempre existem no sprite; a cor lisa basta.
      if (map.getPaintProperty(id, "fill-pattern")) map.setPaintProperty(id, "fill-pattern", undefined);
      map.setPaintProperty(id, "fill-color", paleta.terra);
    }
    else if (tipo === "line" && fonte === "waterway") map.setPaintProperty(id, "line-color", paleta.agua);
    else if (tipo === "line" && fonte === "boundary") map.setPaintProperty(id, "line-color", paleta.fronteira);
    else if (tipo === "line") map.setPaintProperty(id, "line-color", paleta.via);
    else if (tipo === "symbol" && map.getLayoutProperty(id, "text-field") !== undefined) {
      map.setPaintProperty(id, "text-color", paleta.rotulo);
      map.setPaintProperty(id, "text-halo-color", paleta.fundo);
      map.setPaintProperty(id, "text-halo-width", 1.2);
    }
  }
}
