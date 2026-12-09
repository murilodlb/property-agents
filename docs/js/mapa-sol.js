// Lado do mapa do simulador solar: luz, tinta do céu, volume do imóvel, sombra, arco e Sol.
// Recebe a instância MapLibre e a paleta do tema (mapa-tema.js); a geometria vem de sol.js e
// sol-visual.js.
import { ladoDaPegada, pegadaQuadrada, poligonoSombra, pontosDoArco } from "./sol.js";
import { circuloNoChao, corDaLuz, posicaoDaLuz, pontoNoCeu, tintaDoCeu } from "./sol-visual.js";

const RAIO_ARCO_M = 260;
const LADO_CUBO_ARCO_M = 5;
const LADO_SOL_M = 16;
const METROS_POR_ANDAR = 3;
// "sel-chao" é o disco iluminado sob o arco: dá contraste à sombra sobre o mapa escuro (no
// claro a paleta o dispensa, com `chaoFator` 0, e a sombra fica mais densa).
const FONTES = ["sel-chao", "sel-volume", "sel-sombra", "sel-arco", "sel-sol"];
// Camadas da Task 7 que marcam o imóvel selecionado (coluna de dados de até ~2,5 km, coroa e
// anel de 130 m): escondidas enquanto o volume em escala real está na tela, para não encobri-lo.
const CAMADAS_COLUNA_SELECIONADA = [
  "imovel-selecionado",
  "imovel-selecionado-topo",
  "imovel-selecionado-contorno",
];
const colecao = (features) => ({ type: "FeatureCollection", features });
const poligono = (anel, propriedades = {}) => ({
  type: "Feature",
  properties: propriedades,
  geometry: { type: "Polygon", coordinates: [anel] },
});

/** Pintura das camadas do simulador que depende do tema. */
function pinturaDoTema(sol) {
  return {
    "sel-chao-borda": { "line-color": sol.chaoBorda, "line-opacity": sol.chaoBordaOpacidade },
    "sel-sombra": { "fill-color": sol.sombra, "fill-opacity": sol.sombraOpacidade },
    "sel-contorno": { "line-color": sol.contorno },
    "sel-arco": { "fill-extrusion-color": sol.arco, "fill-extrusion-opacity": sol.arcoOpacidade },
    "sel-volume": { "fill-extrusion-color": sol.volume },
    "sel-sol": { "fill-extrusion-color": sol.sol },
  };
}

function adicionarCamadas(map, sol) {
  const tema = pinturaDoTema(sol);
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
      paint: { ...tema["sel-chao-borda"], "line-width": 1, "line-dasharray": [2, 3] },
    },
    abaixoDo3d,
  );
  map.addLayer(
    {
      id: "sel-sombra",
      type: "fill",
      source: "sel-sombra",
      paint: { ...tema["sel-sombra"], "fill-antialias": true },
    },
    abaixoDo3d,
  );
  map.addLayer(
    {
      id: "sel-contorno",
      type: "line",
      source: "sel-volume",
      filter: ["==", ["get", "altura"], 0],
      paint: { ...tema["sel-contorno"], "line-width": 2.5 },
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
      ...tema["sel-arco"],
      "fill-extrusion-base": ["get", "base"],
      "fill-extrusion-height": ["get", "topo"],
    },
  }, antesDasColunas);
  map.addLayer({
    id: "sel-volume",
    type: "fill-extrusion",
    source: "sel-volume",
    filter: [">", ["get", "altura"], 0],
    paint: {
      ...tema["sel-volume"],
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
      ...tema["sel-sol"],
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
 * `posicaoDe(imovel)` devolve a posição de exibição ({ lat, lon }) usada pelas colunas;
 * `paleta` é a do tema inicial (`paletaMapa` de mapa-tema.js).
 */
export function criarCamadasSol(map, container, posicaoDe, paleta) {
  let { sol: corSol, ceu: ceuDoTema } = paleta;
  adicionarCamadas(map, corSol);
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
    if (tinta.fase !== feito.fase && typeof map.setSky === "function") map.setSky(ceuDoTema[tinta.fase]);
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
    /** Troca as cores da cena (volume, sombra, arco, Sol, disco do chão e céu) para a `paleta`. */
    aplicarTema(novaPaleta) {
      ({ sol: corSol, ceu: ceuDoTema } = novaPaleta);
      for (const [id, pintura] of Object.entries(pinturaDoTema(corSol))) {
        for (const [prop, valor] of Object.entries(pintura)) map.setPaintProperty(id, prop, valor);
      }
      // Força o disco do chão e o céu a serem repintados com as cores novas.
      feito.chao = "";
      feito.fase = "";
      if (ultimaPos) this.aplicarSol(ultimaPos);
    },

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
      const opacidadeChao = (luz.dia ? 0.05 + 0.18 * luz.intensidade : 0.03) * corSol.chaoFator;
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
