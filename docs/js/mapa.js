// Mapa 3D (MapLibre): colunas dos imóveis, edifícios do OSM, seleção e enquadramentos.
// Usa o global `maplibregl` carregado por <script> no index.html.
import { reduzMovimento } from "./dom.js";
import { emitir, estado } from "./main.js";
import { posicoesVisuais } from "./layout.js";
import { pegadaQuadrada } from "./sol.js";
import { criarCamadasSol } from "./mapa-sol.js";
import { rodarTour } from "./tour.js";

const ESTILOS = [
  "https://tiles.openfreemap.org/styles/dark",
  "https://tiles.openfreemap.org/styles/positron",
];
const VISTA_NATAL = { center: [-35.25, -5.85], zoom: 10.3, pitch: 55, bearing: -15 };
const LIMITES_RN = [[-38.7, -7.0], [-34.9, -4.7]];
const LADO_COLUNA_M = 90;
const LADO_ANEL_M = 130;
const OPACIDADE = { rua: 1, aprox: 0.6, esmaecida: 0.25 };
const COR_DESTAQUE = "#f2c14e";
const COR_FUNDO = "#0e1116";
// Nomes acessíveis dos controles do MapLibre em português (o padrão da biblioteca é inglês).
const LOCALE_MAPA = {
  "Map.Title": "Mapa 3D dos imóveis",
  "NavigationControl.ZoomIn": "Aproximar",
  "NavigationControl.ZoomOut": "Afastar",
  "NavigationControl.ResetBearing": "Voltar o norte para cima",
  "AttributionControl.ToggleAttribution": "Mostrar ou ocultar as atribuições",
};
const MSG_SEM_MAPA =
  "Não foi possível carregar o mapa 3D neste navegador. A lista de imóveis e a Arena continuam disponíveis.";

/** Paradas da escala divergente de P/VP: [valor, cor]. */
export const ESCALA_PVP = [
  [0.6, "#1b9e9a"],
  [0.8, "#7fcdbb"],
  [1.0, "#d9d9d9"],
  [1.3, "#fdae61"],
  [1.6, "#e8601c"],
];
/** Cor para imóvel sem P/VP de mercado. */
export const COR_SEM_DADO = "#5c6570";

const hexParaRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Cor (hex) da escala de P/VP para o valor dado; null/indefinido → cor "sem dado". */
export function corPvp(valor) {
  if (valor == null || valor < 0) return COR_SEM_DADO;
  if (valor <= ESCALA_PVP[0][0]) return ESCALA_PVP[0][1];
  for (let i = 1; i < ESCALA_PVP.length; i++) {
    const [v1, c1] = ESCALA_PVP[i];
    if (valor > v1) continue;
    const [v0, c0] = ESCALA_PVP[i - 1];
    const t = (valor - v0) / (v1 - v0);
    const [a, b] = [hexParaRgb(c0), hexParaRgb(c1)];
    return `#${a.map((x, k) => Math.round(x + (b[k] - x) * t).toString(16).padStart(2, "0")).join("")}`;
  }
  return ESCALA_PVP.at(-1)[1];
}

const EXPR_COR_PVP = [
  "case",
  ["<", ["get", "pvp"], 0],
  COR_SEM_DADO,
  ["interpolate", ["linear"], ["get", "pvp"], ...ESCALA_PVP.flat()],
];

const colecao = (features) => ({ type: "FeatureCollection", features });

// Marcador circular sob cada coluna, em todos os zooms: lê como ponto na vista regional e fica
// discreto quando as colunas de 90 m já são legíveis (zoom 13+).
const RAIO_CIRCULO = ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 6, 13, 6.5, 16, 7.5];
const OPACIDADE_BASE_CIRCULO = ["case", ["==", ["get", "aprox"], 1], OPACIDADE.aprox, OPACIDADE.rua];
/** Opacidade do círculo: `base` (expressão por imóvel) até o zoom 12, 40% dela a partir do 14. */
const opacidadeCirculo = (base) => ["interpolate", ["linear"], ["zoom"], 12, base, 14, ["*", base, 0.4]];

/** Escurece e dessaturar o mapa base para que só os dados tenham cor (figura-fundo). */
function harmonizarBase(map) {
  for (const camada of map.getStyle().layers) {
    const { id, type: tipo } = camada;
    const fonte = camada["source-layer"];
    if (tipo === "background") map.setPaintProperty(id, "background-color", COR_FUNDO);
    else if (tipo === "fill" && fonte === "water") map.setPaintProperty(id, "fill-color", "#0c1e2b");
    else if (tipo === "fill") {
      // Padrões (ex.: "wood-pattern") nem sempre existem no sprite; a cor lisa basta.
      if (map.getPaintProperty(id, "fill-pattern")) map.setPaintProperty(id, "fill-pattern", undefined);
      map.setPaintProperty(id, "fill-color", "#121720");
    }
    else if (tipo === "line" && fonte === "waterway") map.setPaintProperty(id, "line-color", "#0c1e2b");
    else if (tipo === "line" && fonte === "boundary") map.setPaintProperty(id, "line-color", "#39414d");
    else if (tipo === "line") map.setPaintProperty(id, "line-color", "#212833");
    else if (tipo === "symbol" && map.getLayoutProperty(id, "text-field") !== undefined) {
      map.setPaintProperty(id, "text-color", "#7c8694");
      map.setPaintProperty(id, "text-halo-color", COR_FUNDO);
      map.setPaintProperty(id, "text-halo-width", 1.2);
    }
  }
}

function adicionarEdificios(map) {
  const comPredios = map.getStyle().layers.find((c) => c["source-layer"] === "building");
  const fonte = comPredios?.source ?? Object.keys(map.getStyle().sources)[0];
  const primeiroRotulo = map.getStyle().layers.find((c) => c.type === "symbol")?.id;
  map.addLayer(
    {
      id: "edificios-3d",
      type: "fill-extrusion",
      source: fonte,
      "source-layer": "building",
      minzoom: 14,
      paint: {
        "fill-extrusion-color": "#3a4350",
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.7,
      },
    },
    primeiroRotulo,
  );
}

function adicionarCamadasImoveis(map) {
  map.addSource("imoveis-pontos", { type: "geojson", data: colecao([]) });
  map.addSource("imoveis-colunas", { type: "geojson", data: colecao([]) });
  map.addSource("imovel-selecionado-anel", { type: "geojson", data: colecao([]) });

  map.addLayer({
    id: "imoveis-circulos",
    type: "circle",
    source: "imoveis-pontos",
    paint: {
      "circle-color": EXPR_COR_PVP,
      "circle-radius": RAIO_CIRCULO,
      "circle-opacity": opacidadeCirculo(OPACIDADE_BASE_CIRCULO),
      "circle-stroke-color": COR_FUNDO,
      "circle-stroke-width": 0.75,
    },
  });
  const coluna = (id, aprox) => ({
    id,
    type: "fill-extrusion",
    source: "imoveis-colunas",
    minzoom: 9.5,
    filter: ["==", ["get", "aprox"], aprox],
    paint: {
      "fill-extrusion-color": EXPR_COR_PVP,
      "fill-extrusion-height": ["get", "altura"],
      "fill-extrusion-opacity": aprox ? OPACIDADE.aprox : OPACIDADE.rua,
      "fill-extrusion-vertical-gradient": true,
    },
  });
  map.addLayer(coluna("imoveis-colunas", 0));
  map.addLayer(coluna("imoveis-colunas-aprox", 1));
  map.addLayer({
    id: "imovel-selecionado-contorno",
    type: "line",
    source: "imovel-selecionado-anel",
    paint: { "line-color": COR_DESTAQUE, "line-width": 3, "line-blur": 0.5 },
  });
  map.addLayer({
    id: "imovel-selecionado",
    type: "fill-extrusion",
    source: "imoveis-colunas",
    minzoom: 9.5,
    filter: ["==", ["get", "id"], ""],
    paint: {
      "fill-extrusion-color": EXPR_COR_PVP,
      "fill-extrusion-height": ["get", "altura"],
      "fill-extrusion-opacity": 1,
    },
  });
  // Coroa amarela no topo da coluna selecionada: ponto focal visível de longe.
  map.addLayer({
    id: "imovel-selecionado-topo",
    type: "fill-extrusion",
    source: "imoveis-colunas",
    minzoom: 9.5,
    filter: ["==", ["get", "id"], ""],
    paint: {
      "fill-extrusion-color": COR_DESTAQUE,
      "fill-extrusion-base": ["get", "altura"],
      "fill-extrusion-height": ["+", ["get", "altura"], 45],
      "fill-extrusion-opacity": 1,
    },
  });
}

/** Controle com os botões "Grande Natal" e "RN inteiro". */
function controleEnquadrar(enquadrar) {
  const div = document.createElement("div");
  div.className = "maplibregl-ctrl maplibregl-ctrl-group ctrl-enquadrar";
  for (const [alvo, rotulo, titulo] of [
    ["natal", "Grande Natal", "Voltar à vista da Grande Natal"],
    ["rn", "Ver o RN inteiro", "Enquadrar todo o Rio Grande do Norte"],
  ]) {
    const botao = document.createElement("button");
    botao.type = "button";
    botao.textContent = rotulo;
    botao.title = titulo;
    botao.addEventListener("click", () => enquadrar(alvo));
    div.append(botao);
  }
  return { onAdd: () => div, onRemove: () => div.remove() };
}

/** Tenta os estilos em ordem; resolve com o mapa carregado ou null se todos falharem. */
function carregarMapa(container) {
  return new Promise((resolve) => {
    let indice = 0;
    let estiloOk = false;
    const map = new maplibregl.Map({
      container, style: ESTILOS[0], ...VISTA_NATAL, antialias: true, locale: LOCALE_MAPA,
    });
    map.on("style.load", () => (estiloOk = true));
    // Ícones ausentes do sprite viram um pixel transparente em vez de avisos no console.
    map.on("styleimagemissing", ({ id }) => {
      if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    map.on("error", (e) => {
      if (estiloOk) return;
      console.warn(`Estilo ${ESTILOS[indice]} falhou:`, e.error?.message ?? e);
      indice += 1;
      if (indice < ESTILOS.length) {
        map.setStyle(ESTILOS[indice]);
      } else {
        map.remove();
        resolve(null);
      }
    });
    map.once("load", () => resolve(map));
  });
}

const formatoPreco = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const formatoPvp = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const escapar = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Modo sem mapa: aviso + tabela dos 50 primeiros imóveis filtrados, com a mesma API. */
function modoAlternativo(container) {
  const aviso = document.getElementById("aviso-mapa");
  aviso.textContent = MSG_SEM_MAPA;
  aviso.hidden = false;
  container.replaceChildren();
  const caixa = document.createElement("div");
  caixa.className = "tabela-alternativa";
  container.append(caixa);
  const nada = () => {};
  return {
    atualizarImoveis(lista) {
      const linhas = lista.slice(0, 50).map((im) => {
        const pvp = im.p_vp_mercado == null ? "—" : formatoPvp.format(im.p_vp_mercado);
        return `<tr tabindex="0" data-id="${escapar(im.id)}"><td>${escapar(im.id)}</td>
          <td>${escapar(im.cidade)}</td><td>${escapar(im.tipo)}</td>
          <td class="num">${formatoPreco.format(im.preco)}</td>
          <td class="num"><span class="chip-pvp" style="background:${corPvp(im.p_vp_mercado)}"></span>${pvp}</td></tr>`;
      });
      caixa.innerHTML = `<table><caption class="sr-only">Primeiros 50 imóveis filtrados</caption>
        <thead><tr><th>Id</th><th>Cidade</th><th>Tipo</th><th class="num">Preço</th><th class="num">P/VP</th></tr></thead>
        <tbody>${linhas.join("")}</tbody></table>`;
      for (const tr of caixa.querySelectorAll("tbody tr")) {
        const escolher = () => emitir("selecao", estado.porId.get(tr.dataset.id) ?? null);
        tr.addEventListener("click", escolher);
        tr.addEventListener("keydown", (e) => e.key === "Enter" && escolher());
      }
    },
    selecionar: nada,
    voarPara: nada,
    enquadrar: nada,
    aplicarSol: nada,
    mostrarVolume: nada,
    posicaoDe: (im) => ({ lat: im.lat, lon: im.lon }),
    tour: (lista, aoMudar, aoEncerrar) =>
      rodarTour({ lista, aoMudar, aoEncerrar, voarPara: nada, automatico: !reduzMovimento() }),
  };
}

/** Cria o mapa 3D em `container` e devolve a API do mapa (ou a da tabela, sem WebGL). */
export async function criarMapa(container) {
  const temBiblioteca = typeof maplibregl !== "undefined";
  const suportado = temBiblioteca && (maplibregl.supported?.({ failIfMajorPerformanceCaveat: false }) ?? true);
  if (!suportado) {
    return modoAlternativo(container);
  }
  let map;
  try {
    map = await carregarMapa(container);
  } catch (erro) {
    console.error(erro);
    map = null;
  }
  if (!map) return modoAlternativo(container);

  harmonizarBase(map);
  adicionarEdificios(map);
  adicionarCamadasImoveis(map);

  let cacheLayout = { fonte: null, posicoes: new Map() };
  const posicoes = () => {
    if (cacheLayout.fonte !== estado.imoveis) {
      cacheLayout = { fonte: estado.imoveis, posicoes: posicoesVisuais(estado.imoveis) };
    }
    return cacheLayout.posicoes;
  };
  const posicaoDe = (im) => posicoes().get(im.id) ?? { lat: im.lat, lon: im.lon };
  const p95 = () => estado.meta?.estatisticas?.preco_m2_p95 ?? 1;
  const camadasSol = criarCamadasSol(map, container, posicaoDe);

  const mover = (opcoes) => (reduzMovimento() ? map.jumpTo(opcoes) : map.flyTo(opcoes));

  function enquadrar(alvo) {
    if (alvo === "rn") {
      const largo = container.clientWidth >= 820;
      const padding = largo ? { top: 40, bottom: 140, left: 340, right: 40 } : 24;
      const duration = reduzMovimento() ? 0 : 1800;
      map.fitBounds(LIMITES_RN, { pitch: 45, bearing: 0, padding, duration });
    } else {
      mover({ ...VISTA_NATAL, duration: 1800 });
    }
  }

  /** No celular, põe o imóvel na faixa de mapa livre acima da ficha (o arco sobe acima dele). */
  function deslocamentoNoCelular() {
    const caixa = container.getBoundingClientRect();
    const ficha = document.getElementById("ficha");
    const base = ficha && !ficha.hidden ? ficha.getBoundingClientRect().top : caixa.bottom;
    const alvo = caixa.top + (base - caixa.top) * 0.62;
    return Math.round(alvo - (caixa.top + caixa.bottom) / 2);
  }

  map.addControl(controleEnquadrar(enquadrar), "top-right");
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

  const clicaveis = [
    "imoveis-circulos",
    "imoveis-colunas",
    "imoveis-colunas-aprox",
    "imovel-selecionado",
    "imovel-selecionado-topo",
  ];
  const imovelNoPonto = (ponto) => {
    const [f] = map.queryRenderedFeatures(ponto, { layers: clicaveis });
    return f ? estado.porId.get(f.properties.id) ?? null : null;
  };
  map.on("click", (e) => emitir("selecao", imovelNoPonto(e.point)));
  map.on("mousemove", (e) => {
    map.getCanvas().style.cursor = imovelNoPonto(e.point) ? "pointer" : "";
  });

  return {
    /** Redesenha pontos e colunas para a lista (já filtrada). */
    atualizarImoveis(lista) {
      const pontos = [];
      const colunas = [];
      for (const im of lista) {
        const pos = posicoes().get(im.id);
        if (!pos) continue;
        const propriedades = {
          id: im.id,
          pvp: im.p_vp_mercado ?? -1,
          altura: (Math.min(im.preco_m2 ?? 0, p95()) / p95()) * 2500 + 60,
          aprox: im.precisao_geo === "rua" ? 0 : 1,
        };
        pontos.push({
          type: "Feature",
          properties: propriedades,
          geometry: { type: "Point", coordinates: [pos.lon, pos.lat] },
        });
        colunas.push({
          type: "Feature",
          properties: propriedades,
          geometry: { type: "Polygon", coordinates: [pegadaQuadrada(pos.lat, pos.lon, LADO_COLUNA_M)] },
        });
      }
      map.getSource("imoveis-pontos").setData(colecao(pontos));
      map.getSource("imoveis-colunas").setData(colecao(colunas));
    },

    /** Destaca um imóvel (contorno amarelo) e esmaece os demais; null limpa a seleção. */
    selecionar(imovel) {
      const id = imovel?.id ?? "";
      const fora = ["!=", ["get", "id"], id];
      map.setFilter("imoveis-colunas", ["all", ["==", ["get", "aprox"], 0], fora]);
      map.setFilter("imoveis-colunas-aprox", ["all", ["==", ["get", "aprox"], 1], fora]);
      map.setFilter("imovel-selecionado", ["==", ["get", "id"], id]);
      map.setFilter("imovel-selecionado-topo", ["==", ["get", "id"], id]);
      const fator = imovel ? OPACIDADE.esmaecida : 1;
      map.setPaintProperty("imoveis-colunas", "fill-extrusion-opacity", OPACIDADE.rua * fator);
      map.setPaintProperty("imoveis-colunas-aprox", "fill-extrusion-opacity", OPACIDADE.aprox * fator);
      const eh = ["==", ["get", "id"], id];
      map.setPaintProperty(
        "imoveis-circulos",
        "circle-opacity",
        opacidadeCirculo(imovel ? ["case", eh, 1, OPACIDADE.esmaecida] : OPACIDADE_BASE_CIRCULO),
      );
      map.setPaintProperty("imoveis-circulos", "circle-stroke-color", ["case", eh, COR_DESTAQUE, COR_FUNDO]);
      map.setPaintProperty("imoveis-circulos", "circle-stroke-width", ["case", eh, 2.5, 0.75]);
      const anel = [];
      if (imovel) {
        const pos = posicaoDe(imovel);
        anel.push({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: pegadaQuadrada(pos.lat, pos.lon, LADO_ANEL_M) },
        });
      }
      map.getSource("imovel-selecionado-anel").setData(colecao(anel));
    },

    /** Voa até o imóvel (salto direto com prefers-reduced-motion). */
    voarPara(imovel) {
      const pos = posicaoDe(imovel);
      // Enquadra o volume, a sombra e o arco solar de 260 m (Task 9) na área livre entre os painéis.
      const largo = container.clientWidth >= 820;
      const offset = largo ? [-30, -40] : [0, deslocamentoNoCelular()];
      const zoom = largo ? 16.4 : 15.7;
      mover({ center: [pos.lon, pos.lat], zoom, pitch: 48, offset, duration: 2200 });
    },

    /** Enquadra "natal" (vista inicial) ou "rn" (estado inteiro). */
    enquadrar,

    /** Luz do mapa e tinta do céu para a posição do Sol (`{ azimute, elevacao }`). */
    aplicarSol: camadasSol.aplicarSol,

    /** Volume em escala real, sombra, arco e Sol do imóvel; `imovel = null` limpa. */
    mostrarVolume: camadasSol.mostrarVolume,

    /** Posição de exibição ({ lat, lon }) do imóvel, a mesma das colunas. */
    posicaoDe,

    /** Tour guiado (ver tour.js): devolve `cancelar()`, com `anterior()`/`proximo()`. */
    tour(lista, aoMudar, aoEncerrar) {
      return rodarTour({
        lista, aoMudar, aoEncerrar, map, voarPara: (im) => this.voarPara(im), automatico: !reduzMovimento(),
      });
    },

    /** Instância MapLibre, para as camadas das próximas tarefas. */
    map,
  };
}
