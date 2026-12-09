import test from "node:test";
import assert from "node:assert/strict";
import * as sv from "../../docs/js/sol-visual.js";
import { deslocarMetros } from "../../docs/js/sol.js";

const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);

test("corDaLuz: noite, quente, branca e interpolada", () => {
  assert.deepEqual(sv.corDaLuz(-5), { cor: "#7d8fb3", intensidade: 0.08, dia: false });
  assert.deepEqual(sv.corDaLuz(0), { cor: "#7d8fb3", intensidade: 0.08, dia: false });
  const baixa = sv.corDaLuz(6);
  assert.equal(baixa.cor, "#ffb36b");
  assert.equal(baixa.dia, true);
  perto(baixa.intensidade, 0.25 + 0.45 * Math.sin((6 * Math.PI) / 180), 1e-9);
  assert.equal(sv.corDaLuz(12).cor, "#ffb36b");
  assert.equal(sv.corDaLuz(30).cor, "#ffffff");
  assert.equal(sv.corDaLuz(75).cor, "#ffffff");
  perto(sv.corDaLuz(90).intensidade, 0.7, 1e-9);
  // Meio do caminho entre 12° e 30°: média de #ffb36b e #ffffff.
  assert.equal(sv.corDaLuz(21).cor, "#ffd9b5");
});

test("posicaoDaLuz: polar = 90 − elevação, no mínimo 5° e no máximo 90°", () => {
  const [r, , polarAlto] = sv.posicaoDaLuz({ azimute: 90, elevacao: 88 });
  assert.equal(r, 1.5);
  assert.equal(polarAlto, 5);
  assert.equal(sv.posicaoDaLuz({ azimute: 90, elevacao: 30 })[2], 60);
  assert.equal(sv.posicaoDaLuz({ azimute: 90, elevacao: -20 })[2], 90);
});

test("posicaoDaLuz: o ângulo azimutal acompanha o azimute do Sol", () => {
  const a = sv.posicaoDaLuz({ azimute: 90, elevacao: 30 })[1];
  const b = sv.posicaoDaLuz({ azimute: 180, elevacao: 30 })[1];
  perto(((b - a) % 360 + 360) % 360, 90, 1e-9);
  for (const az of [0, 45, 270, 359]) {
    const v = sv.posicaoDaLuz({ azimute: az, elevacao: 10 })[1];
    assert.ok(v >= 0 && v < 360, `fora de [0, 360): ${v}`);
  }
});

test("minutosDoHorario e fracaoDoDia", () => {
  assert.equal(sv.minutosDoHorario("05:12"), 312);
  assert.equal(sv.minutosDoHorario("17:40"), 1060);
  assert.equal(sv.minutosDoHorario(null), null);
  assert.equal(sv.fracaoDoDia(0), 0);
  assert.equal(sv.fracaoDoDia(1439), 1);
  perto(sv.fracaoDoDia(720), 720 / 1439, 1e-12);
});

test("horario formata minutos como HH:MM", () => {
  assert.equal(sv.horario(0), "00:00");
  assert.equal(sv.horario(545), "09:05");
  assert.equal(sv.horario(1439), "23:59");
});

test("petalasDaRosa: comprimento proporcional às horas, máximo = duração do dia", () => {
  const horas = { norte: 0, leste: 6.2, sul: 12.4, oeste: 6.1 };
  const p = sv.petalasDaRosa(horas, 12.4, 80);
  assert.deepEqual(p.map((x) => x.sigla), ["N", "L", "S", "O"]);
  assert.deepEqual(p.map((x) => x.angulo), [0, 90, 180, 270]);
  assert.equal(p[0].comprimento, 0);
  perto(p[1].comprimento, 40, 1e-9);
  perto(p[2].comprimento, 80, 1e-9);
  assert.equal(p[2].horas, 12.4);
  // Duração zero (noite polar) não divide por zero.
  assert.ok(sv.petalasDaRosa(horas, 0, 80).every((x) => x.comprimento === 0));
  // Nunca passa do raio máximo.
  assert.equal(sv.petalasDaRosa({ ...horas, sul: 20 }, 12.4, 80)[2].comprimento, 80);
});

test("caminhoDaPetala começa no centro e tem a ponta na direção da fachada", () => {
  const pontas = (d) => [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((m) => [+m[1], +m[2]]);
  const leste = pontas(sv.caminhoDaPetala(100, 100, 90, 50));
  assert.deepEqual(leste[0], [100, 100]);
  assert.ok(leste.some(([x, y]) => Math.abs(x - 150) < 0.01 && Math.abs(y - 100) < 0.01), "ponta a leste");
  const norte = pontas(sv.caminhoDaPetala(100, 100, 0, 50));
  assert.ok(norte.some(([x, y]) => Math.abs(x - 100) < 0.01 && Math.abs(y - 50) < 0.01), "ponta ao norte (y menor)");
  assert.equal(sv.caminhoDaPetala(100, 100, 0, 0), "");
});

test("pontoNoSvg converte azimute de bússola para coordenadas de tela", () => {
  const [x, y] = sv.pontoNoSvg(100, 100, 180, 30);
  perto(x, 100, 1e-9);
  perto(y, 130, 1e-9);
  const [xo, yo] = sv.pontoNoSvg(100, 100, 270, 30);
  perto(xo, 70, 1e-9);
  perto(yo, 100, 1e-9);
});

test("pontoNoCeu fica na esfera de raio R, na direção do azimute", () => {
  const lat = -5.8;
  const lon = -35.2;
  const p = sv.pontoNoCeu(lat, lon, { azimute: 90, elevacao: 30 }, 260);
  perto(p.alturaM, 130, 1e-9);
  const [eLon, eLat] = deslocarMetros(lat, lon, 260 * Math.cos(Math.PI / 6), 0);
  perto(p.lon, eLon, 1e-12);
  perto(p.lat, eLat, 1e-12);
  // Sol ao sul: latitude menor que a do imóvel.
  assert.ok(sv.pontoNoCeu(lat, lon, { azimute: 180, elevacao: 45 }, 260).lat < lat);
});

test("tintaDoCeu: noite escura, crepúsculo âmbar do lado do Sol, dia neutro", () => {
  const noite = sv.tintaDoCeu({ azimute: 300, elevacao: -30 }, 0);
  assert.equal(noite.fase, "noite");
  assert.ok(noite.opacidade > 0.5);
  const crep = sv.tintaDoCeu({ azimute: 90, elevacao: 3 }, 0);
  assert.equal(crep.fase, "crepusculo");
  // Sol a leste com o mapa apontando para o norte: brilho na borda direita.
  assert.match(crep.fundo, /at 100% 50%/);
  // Com o mapa girado 90° (leste para cima), o brilho vai para o topo.
  assert.match(sv.tintaDoCeu({ azimute: 90, elevacao: 3 }, 90).fundo, /at 50% 0%/);
  const dia = sv.tintaDoCeu({ azimute: 0, elevacao: 60 }, 0);
  assert.equal(dia.fase, "dia");
  assert.ok(dia.opacidade < crep.opacidade);
});

test("circuloNoChao: anel fechado com todos os pontos a raioM do centro", () => {
  const lat = -5.86;
  const lon = -35.21;
  const anel = sv.circuloNoChao(lat, lon, 260, 48);
  assert.equal(anel.length, 49);
  assert.deepEqual(anel[0], anel.at(-1));
  const m = 111320;
  for (const [x, y] of anel) {
    const dE = (x - lon) * m * Math.cos((lat * Math.PI) / 180);
    const dN = (y - lat) * m;
    perto(Math.hypot(dE, dN), 260, 1e-6);
  }
});

test("posicaoDaLuz: convenção verificada no navegador — Sol a leste (azimute 90) dá ângulo azimutal 90", () => {
  assert.equal(sv.posicaoDaLuz({ azimute: 90, elevacao: 30 })[1], 90);
});

test("pontoNoCeu coincide com o ponto de pontosDoArco do mesmo instante", async () => {
  const { dataNoRN, pontosDoArco, posicaoSolar } = await import("../../docs/js/sol.js");
  const [dataISO, lat, lon, raio] = ["2026-12-21", -5.81, -35.21, 260];
  const arco = pontosDoArco(dataISO, lat, lon, raio);
  assert.ok(arco.length > 10);
  for (const ponto of [arco[0], arco[Math.floor(arco.length / 2)], arco.at(-1)]) {
    const pos = posicaoSolar(dataNoRN(dataISO, ponto.minutos), lat, lon);
    const p = sv.pontoNoCeu(lat, lon, pos, raio);
    perto(p.lat, ponto.lat, 1e-12, "lat");
    perto(p.lon, ponto.lon, 1e-12, "lon");
    perto(p.alturaM, ponto.alturaM, 1e-9, "altura");
  }
});
