import test from "node:test";
import assert from "node:assert/strict";
import * as mt from "../../docs/js/mapa-tema.js";
import { contraste } from "../../docs/js/tema.js";

test("corPvp: paradas, interpolação, extremos e sem dado em cada tema", () => {
  for (const tema of ["escuro", "claro"]) {
    const escala = mt.ESCALAS_PVP[tema];
    for (const [v, cor] of escala) assert.equal(mt.corPvp(v, tema), cor);
    assert.equal(mt.corPvp(0.1, tema), escala[0][1]);
    assert.equal(mt.corPvp(3, tema), escala.at(-1)[1]);
    assert.equal(mt.corPvp(null, tema), mt.COR_SEM_DADO[tema]);
    assert.equal(mt.corPvp(-1, tema), mt.COR_SEM_DADO[tema]);
  }
  // Sem tema: o escuro, como antes desta tarefa.
  assert.equal(mt.corPvp(1.0), "#d9d9d9");
  // Meio do caminho entre #1b9e9a (0,6) e #7fcdbb (0,8).
  assert.equal(mt.corPvp(0.7, "escuro"), "#4db6ab");
  // Tema desconhecido cai no escuro.
  assert.equal(mt.corPvp(1.0, "roxo"), "#d9d9d9");
});

test("exprCorPvp: a mesma escala que corPvp, por tema", () => {
  const expr = mt.exprCorPvp("claro");
  assert.equal(expr[0], "case");
  assert.equal(expr[2], mt.COR_SEM_DADO.claro);
  assert.deepEqual(expr[3].slice(3), mt.ESCALAS_PVP.claro.flat());
});

test("escalas de P/VP: ≥ 3:1 sobre o fundo do mapa e paradas distinguíveis", () => {
  for (const tema of ["escuro", "claro"]) {
    const { fundo } = mt.PALETAS_MAPA[tema];
    const cores = mt.ESCALAS_PVP[tema].map(([, c]) => c);
    for (const cor of cores) {
      assert.ok(contraste(cor, fundo) >= 3, `${tema}: ${cor} sobre ${fundo} = ${contraste(cor, fundo)}`);
    }
    // Vizinhas na escala diferem visivelmente (distância RGB).
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    for (let i = 1; i < cores.length; i++) {
      const d = Math.hypot(...rgb(cores[i]).map((x, k) => x - rgb(cores[i - 1])[k]));
      assert.ok(d >= 40, `${tema}: ${cores[i - 1]} e ${cores[i]} parecidas demais (${d.toFixed(0)})`);
    }
  }
});

test("cena solar: sombra e contorno do volume ≥ 3:1 sobre o mapa de cada tema", () => {
  for (const tema of ["escuro", "claro"]) {
    const p = mt.PALETAS_MAPA[tema];
    const sombra = `rgba(${[1, 3, 5].map((i) => parseInt(p.sol.sombra.slice(i, i + 2), 16)).join(", ")}, ${p.sol.sombraOpacidade})`;
    // No escuro, a sombra cai sobre o disco iluminado; no claro, direto sobre o chão.
    if (tema === "claro") assert.ok(contraste(sombra, p.fundo, p.fundo) >= 3, `sombra ${contraste(sombra, p.fundo, p.fundo)}`);
    assert.ok(contraste(p.sol.contorno, p.fundo) >= 3, `${tema}: contorno`);
    assert.ok(contraste(p.destaque, p.fundo) >= 3, `${tema}: destaque`);
  }
});

/** Mapa falso: só o necessário para harmonizarBase. */
function mapaFalso(camadas) {
  const pintura = new Map();
  return {
    pintura,
    getStyle: () => ({ layers: camadas }),
    setPaintProperty: (id, prop, valor) => pintura.set(`${id}.${prop}`, valor),
    getPaintProperty: () => undefined,
    getLayoutProperty: (id) => (id === "rotulos" ? "{name}" : undefined),
  };
}

test("harmonizarBase: recolore o estilo base e não toca as camadas GeoJSON próprias", () => {
  const map = mapaFalso([
    { id: "fundo", type: "background" },
    { id: "agua", type: "fill", source: "openmaptiles", "source-layer": "water" },
    { id: "parque", type: "fill", source: "openmaptiles", "source-layer": "park" },
    { id: "rua", type: "line", source: "openmaptiles", "source-layer": "transportation" },
    { id: "rotulos", type: "symbol", source: "openmaptiles", "source-layer": "place" },
    { id: "sel-sombra", type: "fill", source: "sel-sombra" },
    { id: "sel-chao-borda", type: "line", source: "sel-chao" },
  ]);
  const p = mt.PALETAS_MAPA.claro;
  mt.harmonizarBase(map, p);
  assert.equal(map.pintura.get("fundo.background-color"), p.fundo);
  assert.equal(map.pintura.get("agua.fill-color"), p.agua);
  assert.equal(map.pintura.get("parque.fill-color"), p.terra);
  assert.equal(map.pintura.get("rua.line-color"), p.via);
  assert.equal(map.pintura.get("rotulos.text-color"), p.rotulo);
  assert.equal(map.pintura.get("rotulos.text-halo-color"), p.fundo);
  assert.equal(map.pintura.has("sel-sombra.fill-color"), false);
  assert.equal(map.pintura.has("sel-chao-borda.line-color"), false);
});
