// Lado do mapa do simulador solar: luz, tinta do céu, volume do imóvel, sombra, arco e Sol.
// Recebe a instância MapLibre; a geometria vem de sol.js e sol-visual.js.
import { ladoDaPegada, pegadaQuadrada, poligonoSombra, pontosDoArco } from "./sol.js";
import { circuloNoChao, corDaLuz, posicaoDaLuz, pontoNoCeu, tintaDoCeu } from "./sol-visual.js";

const COR_VOLUME = "#f2c14e";
const COR_SOL = "#ffd866";
const RAIO_ARCO_M = 260;
const LADO_CUBO_ARCO_M = 5;
const LADO_SOL_M = 16;
const METROS_POR_ANDAR = 3;
// "sel-chao" é o disco iluminado sob o arco: dá contraste à sombra sobre o mapa escuro.
const FONTES = ["sel-chao", "sel-volume", "sel-sombra", "sel-arco", "sel-sol"];
// Camadas da Task 7 que marcam o imóvel selecionado (coluna de dados de até ~2,5 km, coroa e
// anel de 130 m): escondidas enquanto o volume em escala real está na tela, para não encobri-lo.
const CAMADAS_COLUNA_SELECIONADA = [
  "imovel-selecionado",
  "imovel-selecionado-topo",
  "imovel-selecionado-contorno",
];
const CEU_MAPA = {
  noite: { "sky-color": "#050a18", "horizon-color": "#0b1631", "fog-color": "#0e1116" },
  crepusculo: { "sky-color": "#1d2a52", "horizon-color": "#e08a4a", "fog-color": "#2a2230" },
  dia: { "sky-color": "#6f9fd8", "horizon-color": "#c9dcf0", "fog-color": "#1a222d" },
};

const colecao = (features) => ({ type: "FeatureCollection", features });
const poligono = (anel, propriedades = {}) => ({
  type: "Feature",
  properties: propriedades,
  geometry: { type: "Polygon", coordinates: [anel] },
});

function adicionarCamadas(map) {
  for (const id of FONTES) map.addSource(id, { type: "geojson", data: colecao([]) });
  // Sombra e contorno no chão ficam abaixo de toda camada 3D.
  const abaixoDo3d = map.getLayer("edificios-3d") ? "edificios-3d" : undefined;
  map.addLayer(
    {
      id: "sel-chao",
      type: "fill",
      source: "sel-chao",
      paint: { "fill-color": "#ffffff", "fill-opacity": 0 },
    },
    abaixoDo3d,
  );
  map.addLayer(
    {
      id: "sel-chao-borda",
      type: "line",
      source: "sel-chao",
      paint: { "line-color": COR_VOLUME, "line-opacity": 0.35, "line-width": 1, "line-dasharray": [2, 3] },
    },
    abaixoDo3d,
  );
  map.addLayer(
    {
      id: "sel-sombra",
      type: "fill",
      source: "sel-sombra",
      paint: { "fill-color": "#000000", "fill-opacity": 0.35, "fill-antialias": true },
    },
    abaixoDo3d,
  );
  map.addLayer(
    {
      id: "sel-contorno",
      type: "line",
      source: "sel-volume",
      filter: ["==", ["get", "altura"], 0],
      paint: { "line-color": COR_VOLUME, "line-width": 2.5 },
    },
    abaixoDo3d,
  );
  // As camadas 3D entram antes das colunas de dados: as colunas vizinhas são translúcidas, mas
  // escrevem profundidade; desenhadas depois, deixam ver o arco e o Sol atrás delas em vez de escondê-los.
  const antesDasColunas = map.getLayer("imoveis-colunas") ? "imoveis-colunas" : undefined;
  map.addLayer({
    id: "sel-arco",
    type: "fill-extrusion",
    source: "sel-arco",
    paint: {
      "fill-extrusion-color": COR_VOLUME,
      "fill-extrusion-base": ["get", "base"],
      "fill-extrusion-height": ["get", "topo"],
      "fill-extrusion-opacity": 0.55,
    },
  }, antesDasColunas);
  map.addLayer({
    id: "sel-volume",
    type: "fill-extrusion",
    source: "sel-volume",
    filter: [">", ["get", "altura"], 0],
    paint: {
      "fill-extrusion-color": COR_VOLUME,
      "fill-extrusion-height": ["get", "altura"],
      "fill-extrusion-opacity": 1,
      "fill-extrusion-vertical-gradient": false,
    },
  }, antesDasColunas);
  map.addLayer({
    id: "sel-sol",
    type: "fill-extrusion",
    source: "sel-sol",
    paint: {
      "fill-extrusion-color": COR_SOL,
      "fill-extrusion-base": ["get", "base"],
      "fill-extrusion-height": ["get", "topo"],
      "fill-extrusion-opacity": 1,
      "fill-extrusion-vertical-gradient": false,
    },
  }, antesDasColunas);
}

/** Cubo flutuante de lado `ladoM` com a base na altura `baseM`. */
function cubo(lat, lon, ladoM, baseM) {
  return poligono(pegadaQuadrada(lat, lon, ladoM), { base: baseM, topo: baseM + ladoM });
}

/**
 * Prepara fontes, camadas e a tinta do céu (um `.ceu` irmão de `container`).
 * `posicaoDe(imovel)` devolve a posição de exibição ({ lat, lon }) usada pelas colunas.
 */
export function criarCamadasSol(map, container, posicaoDe) {
  adicionarCamadas(map);
  const ceu = document.createElement("div");
  ceu.className = "ceu";
  ceu.setAttribute("aria-hidden", "true");
  container.after(ceu);

  let ultimaPos = null;
  // Chaves do que já está no mapa: cada evento "sol" (um por quadro na reprodução do dia) só
  // repassa ao MapLibre o que mudou.
  const feito = { luz: "", chao: "", fase: "", fixo: null, sombra: "", sol: "", colunaVisivel: true };
  let arco = { chave: "", features: [] };

  function pintarCeu() {
    if (!ultimaPos) return;
    const tinta = tintaDoCeu(ultimaPos, map.getBearing());
    ceu.style.background = tinta.fundo;
    ceu.style.opacity = String(tinta.opacidade);
    ceu.dataset.fase = tinta.fase;
    if (tinta.fase !== feito.fase && typeof map.setSky === "function") map.setSky(CEU_MAPA[tinta.fase]);
    feito.fase = tinta.fase;
  }
  map.on("rotate", pintarCeu);

  function colunaSelecionadaVisivel(visivel) {
    if (visivel === feito.colunaVisivel) return;
    feito.colunaVisivel = visivel;
    for (const id of CAMADAS_COLUNA_SELECIONADA) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visivel ? "visible" : "none");
    }
  }

  /** `setData` na fonte `id` só quando `chave` difere da última enviada para ela. */
  function trocarDados(id, chave, features) {
    if (feito[id] === chave) return;
    feito[id] = chave;
    map.getSource(`sel-${id}`).setData(colecao(features()));
  }

  return {
    /** Luz do mapa (direção, cor, intensidade) e tinta do céu para a posição do Sol. */
    aplicarSol(pos) {
      ultimaPos = pos;
      const luz = corDaLuz(pos.elevacao);
      const chaveLuz = `${pos.azimute}|${pos.elevacao}`;
      if (chaveLuz !== feito.luz) {
        feito.luz = chaveLuz;
        map.setLight({
          anchor: "map",
          position: posicaoDaLuz(pos),
          color: luz.cor,
          intensity: luz.intensidade,
        });
      }
      const opacidadeChao = luz.dia ? 0.05 + 0.18 * luz.intensidade : 0.03;
      const chaveChao = `${luz.cor}|${opacidadeChao.toFixed(3)}`;
      if (chaveChao !== feito.chao) {
        feito.chao = chaveChao;
        map.setPaintProperty("sel-chao", "fill-color", luz.cor);
        map.setPaintProperty("sel-chao", "fill-opacity", opacidadeChao);
      }
      pintarCeu();
    },

    /** Volume em escala real, sombra, arco do dia e Sol do imóvel; `imovel = null` limpa tudo. */
    mostrarVolume(imovel, andares, pos, dataISO) {
      const local = imovel ? posicaoDe(imovel) : null;
      if (!local || local.lat == null || local.lon == null) {
        if (feito.fixo !== "") {
          for (const id of FONTES) map.getSource(id).setData(colecao([]));
          Object.assign(feito, { fixo: "", sombra: "", sol: "" });
          arco = { chave: "", features: [] };
        }
        colunaSelecionadaVisivel(true);
        return;
      }
      colunaSelecionadaVisivel(false);
      const { lat, lon } = local;
      const lado = ladoDaPegada(imovel.area_m2 ?? 0);
      const altura = Math.max(0, andares) * METROS_POR_ANDAR;
      // Chão e volume só mudam com o imóvel, os andares ou a posição.
      const fixo = `${imovel.id}|${altura}|${lat}|${lon}`;
      if (fixo !== feito.fixo) {
        feito.fixo = fixo;
        map.getSource("sel-chao").setData(colecao([poligono(circuloNoChao(lat, lon, RAIO_ARCO_M))]));
        map.getSource("sel-volume").setData(colecao([poligono(pegadaQuadrada(lat, lon, lado), { altura })]));
      }

      const chaveSol = `${fixo}|${pos.azimute}|${pos.elevacao}`;
      trocarDados("sombra", chaveSol, () => {
        const sombra = altura > 0 ? poligonoSombra(lat, lon, lado, altura, pos) : null;
        return sombra ? [poligono(sombra)] : [];
      });

      const chave = `${imovel.id}|${dataISO}|${lat}|${lon}`;
      if (arco.chave !== chave) {
        const pontos = pontosDoArco(dataISO, lat, lon, RAIO_ARCO_M);
        arco = { chave, features: pontos.map((p) => cubo(p.lat, p.lon, LADO_CUBO_ARCO_M, p.alturaM)) };
        map.getSource("sel-arco").setData(colecao(arco.features));
      }

      trocarDados("sol", pos.elevacao > 0 ? chaveSol : `${fixo}|noite`, () => {
        if (pos.elevacao <= 0) return [];
        const p = pontoNoCeu(lat, lon, pos, RAIO_ARCO_M);
        return [cubo(p.lat, p.lon, LADO_SOL_M, Math.max(0, p.alturaM - LADO_SOL_M / 2))];
      });
    },
  };
}
