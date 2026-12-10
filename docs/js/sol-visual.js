// Funções puras do simulador solar: luz do mapa, tinta do céu, rosa de insolação e trilho
// do horário. Sem DOM nem MapLibre, para serem testadas em Node.
import { deslocarMetros } from "./sol.js";

const RAD = Math.PI / 180;
const COR_NOITE = "#7d8fb3";
const COR_QUENTE = "#ffb36b";
const COR_BRANCA = "#ffffff";
const ELEV_QUENTE = 12;
const ELEV_BRANCA = 30;

// MapLibre 4.7.1 com anchor "map": o ângulo azimutal da luz é o azimute de bússola da fonte
// (0 = norte, horário). Conferido no navegador: luz a 90° ilumina as faces leste, em qualquer bearing.
const AJUSTE_AZIMUTAL = 0;

const hexParaRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbParaHex = (c) => `#${c.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
const limitar = (x, a, b) => Math.min(b, Math.max(a, x));
const arred1 = (x) => Math.round(x * 10) / 10;

/** Cor e intensidade da luz do mapa para a elevação do Sol (graus); `dia` = Sol acima do horizonte. */
export function corDaLuz(elevacao) {
  if (elevacao <= 0) return { cor: COR_NOITE, intensidade: 0.08, dia: false };
  const t = limitar((elevacao - ELEV_QUENTE) / (ELEV_BRANCA - ELEV_QUENTE), 0, 1);
  const [a, b] = [hexParaRgb(COR_QUENTE), hexParaRgb(COR_BRANCA)];
  return {
    cor: rgbParaHex(a.map((x, k) => x + (b[k] - x) * t)),
    intensidade: 0.25 + 0.45 * Math.sin(elevacao * RAD),
    dia: true,
  };
}

/** `position` da luz do MapLibre ([radial, azimutal, polar]) para a posição do Sol. */
export function posicaoDaLuz(pos) {
  const azimutal = (((pos.azimute + AJUSTE_AZIMUTAL) % 360) + 360) % 360;
  return [1.5, azimutal, limitar(90 - pos.elevacao, 5, 90)];
}

/** "HH:MM" → minutos desde 00:00 (null → null). */
export function minutosDoHorario(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Minutos desde 00:00 → "HH:MM". */
export function horario(minutos) {
  const m = Math.round(minutos);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Posição (0 a 1) de um horário no trilho de 0 a 1439 minutos. */
export function fracaoDoDia(minutos) {
  return limitar(minutos / 1439, 0, 1);
}

const PETALAS = [
  ["norte", "N", 0],
  ["leste", "L", 90],
  ["sul", "S", 180],
  ["oeste", "O", 270],
];

/** Pétalas N, L, S, O: comprimento = horas de sol / duração do dia × `raioMax`. */
export function petalasDaRosa(horasPorFachada, duracaoHoras, raioMax) {
  return PETALAS.map(([nome, sigla, angulo]) => {
    const horas = horasPorFachada[nome] ?? 0;
    const fracao = duracaoHoras > 0 ? limitar(horas / duracaoHoras, 0, 1) : 0;
    return { nome, sigla, angulo, horas, comprimento: fracao * raioMax };
  });
}

/** Ponto do SVG a `distancia` do centro na direção do azimute de bússola (norte para cima). */
export function pontoNoSvg(cx, cy, azimute, distancia) {
  return [cx + distancia * Math.sin(azimute * RAD), cy - distancia * Math.cos(azimute * RAD)];
}

const fmt = (x) => String(Math.round(x * 100) / 100);

/** Atributo `d` de uma pétala com base no centro e ponta a `comprimento` na direção `angulo`. */
export function caminhoDaPetala(cx, cy, angulo, comprimento) {
  if (comprimento <= 0) return "";
  const largura = Math.min(comprimento * 0.42, 15);
  const [ux, uy] = [Math.sin(angulo * RAD), -Math.cos(angulo * RAD)];
  const [vx, vy] = [-uy, ux];
  const p = (u, v) => `${fmt(cx + u * ux + v * vx)},${fmt(cy + u * uy + v * vy)}`;
  const L = comprimento;
  const w = largura;
  return (
    `M${p(0, 0)} C${p(L * 0.3, w)} ${p(L * 0.8, w * 0.75)} ${p(L, 0)} ` +
    `C${p(L * 0.8, -w * 0.75)} ${p(L * 0.3, -w)} ${p(0, 0)} Z`
  );
}

/** Ponto do céu na esfera de raio `raioM` em torno do imóvel: { lon, lat, alturaM }. */
export function pontoNoCeu(lat, lon, pos, raioM) {
  const horizontal = raioM * Math.cos(pos.elevacao * RAD);
  const az = pos.azimute * RAD;
  const [pLon, pLat] = deslocarMetros(lat, lon, horizontal * Math.sin(az), horizontal * Math.cos(az));
  return { lon: pLon, lat: pLat, alturaM: raioM * Math.sin(pos.elevacao * RAD) };
}

/** Anel fechado [[lon, lat] × (n + 1)] de um círculo de raio `raioM` no chão. */
export function circuloNoChao(lat, lon, raioM, n = 64) {
  const anel = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    anel.push(deslocarMetros(lat, lon, raioM * Math.sin(a), raioM * Math.cos(a)));
  }
  return [...anel, anel[0]];
}

/** Fundo CSS e opacidade da tinta do céu; o brilho fica na borda da tela do lado do Sol. */
export function tintaDoCeu(pos, bearing = 0) {
  const theta = (pos.azimute - bearing) * RAD;
  const x = arred1(50 + 50 * Math.sin(theta));
  const y = arred1(50 - 50 * Math.cos(theta));
  const onde = `at ${x}% ${y}%`;
  if (pos.elevacao <= -6) {
    return {
      fase: "noite",
      opacidade: 0.9,
      // Tokens de styles.css: no tema claro a noite é um azul de anoitecer, que multiplica o papel.
      fundo: "linear-gradient(180deg, var(--ceu-noite-alto) 0%, var(--ceu-noite-baixo) 100%)",
    };
  }
  if (pos.elevacao < ELEV_QUENTE) {
    // Do lusco-fusco (−6°) ao Sol já alto (12°): âmbar do lado do Sol, azul do lado oposto.
    const calor = limitar((pos.elevacao + 6) / 8, 0, 1);
    return {
      fase: "crepusculo",
      opacidade: 0.7,
      fundo:
        `radial-gradient(circle ${onde}, rgba(255, 150, 60, ${arred1(0.4 + 0.4 * calor)}) 0%, ` +
        "rgba(240, 120, 50, 0.18) 40%, rgba(25, 35, 80, 0.6) 100%)",
    };
  }
  return {
    fase: "dia",
    opacidade: 0.35,
    fundo: `radial-gradient(circle ${onde}, rgba(255, 248, 230, 0.7) 0%, rgba(255, 255, 255, 0) 70%)`,
  };
}
