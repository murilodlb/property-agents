import test from "node:test";
import assert from "node:assert/strict";
import { posicoesVisuais } from "../../docs/js/layout.js";

const METROS_POR_GRAU = 111320;

/** Distância aproximada em metros entre dois {lat, lon} próximos. */
function distanciaM(a, b) {
  const latMedia = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const dE = (a.lon - b.lon) * METROS_POR_GRAU * Math.cos(latMedia);
  const dN = (a.lat - b.lat) * METROS_POR_GRAU;
  return Math.hypot(dE, dN);
}

const imovel = (id, extra) => ({
  id,
  cidade: "Natal",
  bairro: "Ponta Negra",
  titulo: "Rua A",
  precisao_geo: "bairro",
  lat: -5.88,
  lon: -35.17,
  ...extra,
});

test("grupo de um só membro mantém a própria posição", () => {
  const r = posicoesVisuais([imovel("a1", { lat: -5.9, lon: -35.2 })]);
  assert.deepEqual(r.get("a1"), { lat: -5.9, lon: -35.2 });
});

test("grupo de 30 fica espaçado e centrado na média", () => {
  const lista = Array.from({ length: 30 }, (_, i) =>
    imovel(`b${String(i).padStart(2, "0")}`, {
      lat: -5.88 + (i % 5) * 0.0004,
      lon: -35.17 - Math.floor(i / 5) * 0.0003,
    }),
  );
  const esp = 130;
  const r = posicoesVisuais(lista, esp);
  assert.equal(r.size, 30);
  const pos = [...r.values()];
  for (let i = 0; i < pos.length; i++) {
    for (let j = i + 1; j < pos.length; j++) {
      assert.ok(distanciaM(pos[i], pos[j]) >= 0.9 * esp, `par ${i},${j} perto demais`);
    }
  }
  const media = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const centroOriginal = { lat: media(lista.map((p) => p.lat)), lon: media(lista.map((p) => p.lon)) };
  const centroVisual = { lat: media(pos.map((p) => p.lat)), lon: media(pos.map((p) => p.lon)) };
  assert.ok(distanciaM(centroOriginal, centroVisual) <= 1, "grupo saiu do centro");
});

test("precisões diferentes no mesmo bairro não se agrupam", () => {
  const rua = imovel("c1", { precisao_geo: "rua", lat: -5.881, lon: -35.171 });
  const bairro = imovel("c2", { precisao_geo: "bairro", lat: -5.882, lon: -35.172 });
  const r = posicoesVisuais([rua, bairro]);
  assert.deepEqual(r.get("c1"), { lat: -5.881, lon: -35.171 });
  assert.deepEqual(r.get("c2"), { lat: -5.882, lon: -35.172 });
});

test("resultado não depende da ordem de entrada", () => {
  const lista = Array.from({ length: 8 }, (_, i) =>
    imovel(`d${i}`, { lat: -5.88 + i * 0.0001, lon: -35.17 + i * 0.0002 }),
  );
  const a = posicoesVisuais(lista);
  const b = posicoesVisuais([...lista].reverse());
  for (const p of lista) assert.deepEqual(a.get(p.id), b.get(p.id));
});

test("imóveis sem coordenadas ficam de fora", () => {
  const r = posicoesVisuais([imovel("e1"), imovel("e2", { lat: null, lon: null })]);
  assert.equal(r.size, 1);
  assert.ok(r.has("e1"));
  assert.ok(!r.has("e2"));
});

test("precisão cidade: agrupa pela cidade, mesmo com bairros diferentes", () => {
  const lista = [
    imovel("c1", { precisao_geo: "cidade", bairro: "Centro", lat: -6.2, lon: -35.6 }),
    imovel("c2", { precisao_geo: "cidade", bairro: "Alecrim", lat: -6.2, lon: -35.6 }),
    imovel("c3", { precisao_geo: "cidade", cidade: "Macaíba", bairro: "Centro", lat: -5.86, lon: -35.35 }),
  ];
  const r = posicoesVisuais(lista, 130);
  // c1 e c2 formam um grupo: espalhados ~130 m entre si em torno do centro comum.
  const d = distanciaM(r.get("c1"), r.get("c2"));
  assert.ok(Math.abs(d - 130) < 1, `distância ${d}`);
  // c3 está sozinho na sua cidade e mantém a posição.
  assert.deepEqual(r.get("c3"), { lat: -5.86, lon: -35.35 });
});

test("precisão rua: títulos diferentes no mesmo bairro ficam separados, na própria posição", () => {
  const lista = [
    imovel("u1", { precisao_geo: "rua", titulo: "Rua A, 10", lat: -5.8801, lon: -35.1702 }),
    imovel("u2", { precisao_geo: "rua", titulo: "Rua B, 20", lat: -5.8811, lon: -35.1712 }),
  ];
  const r = posicoesVisuais(lista);
  assert.deepEqual(r.get("u1"), { lat: -5.8801, lon: -35.1702 });
  assert.deepEqual(r.get("u2"), { lat: -5.8811, lon: -35.1712 });
});
