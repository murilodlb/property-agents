// Posição solar e geometria de sombra (porte de src/geo.py, algoritmo SunCalc). Sem dependências.

const RAD = Math.PI / 180;
const OBLIQUIDADE = RAD * 23.4397;
const HORIZONTE_GRAUS = -0.833;
const METROS_POR_GRAU = 111320;

/** Normais das fachadas em graus (azimute de bússola). */
export const FACHADAS = { norte: 0, leste: 90, sul: 180, oeste: 270 };

const arred = (x, casas) => {
  const f = 10 ** casas;
  return Math.round((x + Number.EPSILON) * f) / f;
};

/** Azimute (0=N, 90=L) e elevação do Sol em graus, sem arredondamento. */
export function posicaoSolar(date, lat, lon) {
  const dias = date.getTime() / 86400000 - 0.5 + 2440588 - 2451545;
  const anomalia = RAD * (357.5291 + 0.98560028 * dias);
  const centro =
    RAD * (1.9148 * Math.sin(anomalia) + 0.02 * Math.sin(2 * anomalia) + 0.0003 * Math.sin(3 * anomalia));
  const longEcl = anomalia + centro + RAD * 102.9372 + Math.PI;
  const declinacao = Math.asin(Math.sin(OBLIQUIDADE) * Math.sin(longEcl));
  const ascensao = Math.atan2(Math.sin(longEcl) * Math.cos(OBLIQUIDADE), Math.cos(longEcl));
  const phi = RAD * lat;
  const horario = RAD * (280.16 + 360.9856235 * dias) + RAD * lon - ascensao;
  const elevacao = Math.asin(
    Math.sin(phi) * Math.sin(declinacao) + Math.cos(phi) * Math.cos(declinacao) * Math.cos(horario),
  );
  const azimuteSul = Math.atan2(
    Math.sin(horario),
    Math.cos(horario) * Math.sin(phi) - Math.tan(declinacao) * Math.cos(phi),
  );
  const graus = (azimuteSul / RAD + 180) % 360;
  return { azimute: graus < 0 ? graus + 360 : graus, elevacao: elevacao / RAD };
}

/** Instante (Date) em minutos após 00:00 do dia "AAAA-MM-DD" no fuso fixo UTC−3. */
export function dataNoRN(dataISO, minutos) {
  const [a, m, d] = dataISO.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d, 0, minutos + 180));
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Nascer, pôr, duração, elevação máxima e horas de sol direto por fachada num dia. */
export function resumoSolar(dataISO, lat, lon) {
  const acima = [];
  let maxima = -90;
  const fachadas = Object.fromEntries(Object.keys(FACHADAS).map((k) => [k, 0]));
  for (let min = 0; min < 1440; min++) {
    // Como o Python, compara valores já arredondados a 2 casas.
    const p = posicaoSolar(dataNoRN(dataISO, min), lat, lon);
    const elev = arred(p.elevacao, 2);
    const azim = arred(p.azimute, 2);
    maxima = Math.max(maxima, elev);
    if (elev > HORIZONTE_GRAUS) acima.push(min);
    if (min % 10 === 0 && elev > 0) {
      for (const [nome, normal] of Object.entries(FACHADAS)) {
        if (Math.cos(((azim - normal) * Math.PI) / 180) > 1e-9) fachadas[nome] += 1 / 6;
      }
    }
  }
  if (!acima.length) {
    return {
      nascer: null,
      por: null,
      duracaoHoras: 0,
      elevacaoMaxima: arred(maxima, 2),
      horasPorFachada: Object.fromEntries(Object.keys(FACHADAS).map((k) => [k, 0])),
    };
  }
  return {
    nascer: hhmm(acima[0]),
    por: hhmm(acima.at(-1)),
    duracaoHoras: arred(acima.length / 60, 2),
    elevacaoMaxima: arred(maxima, 2),
    horasPorFachada: Object.fromEntries(Object.entries(fachadas).map(([k, v]) => [k, arred(v, 1)])),
  };
}

/** Desloca um ponto em metros (leste, norte); devolve [lon, lat]. */
export function deslocarMetros(lat, lon, lesteM, norteM) {
  return [
    lon + lesteM / (METROS_POR_GRAU * Math.cos(lat * RAD)),
    lat + norteM / METROS_POR_GRAU,
  ];
}

/** Anel fechado [[lon, lat] × 5] de um quadrado de lado `ladoM` centrado no ponto. */
export function pegadaQuadrada(lat, lon, ladoM) {
  const h = ladoM / 2;
  const cantos = [[-h, -h], [h, -h], [h, h], [-h, h]];
  const anel = cantos.map(([e, n]) => deslocarMetros(lat, lon, e, n));
  return [...anel, anel[0]];
}

/** Lado da pegada: raiz da área, no máximo 40 m e no mínimo 4 m. */
export function ladoDaPegada(areaM2) {
  return Math.max(4, Math.min(Math.sqrt(areaM2), 40));
}

const cruzado = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function fechoConvexo(pontos) {
  const p = [...pontos].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const metade = (lista) => {
    const h = [];
    for (const q of lista) {
      while (h.length >= 2 && cruzado(h.at(-2), h.at(-1), q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...metade(p), ...metade([...p].reverse())];
}

/** Anel fechado da sombra projetada pelo prédio, ou null se o Sol está baixo/abaixo do horizonte. */
export function poligonoSombra(lat, lon, ladoM, alturaM, pos) {
  if (pos.elevacao <= 0.5 || alturaM <= 0) return null;
  const comprimento = Math.min(alturaM / Math.tan(pos.elevacao * RAD), 600);
  const dir = (pos.azimute + 180) * RAD;
  const dE = comprimento * Math.sin(dir);
  const dN = comprimento * Math.cos(dir);
  const h = ladoM / 2;
  const base = [[-h, -h], [h, -h], [h, h], [-h, h]];
  const todos = [...base, ...base.map(([e, n]) => [e + dE, n + dN])];
  const anel = fechoConvexo(todos).map(([e, n]) => deslocarMetros(lat, lon, e, n));
  return [...anel, anel[0]];
}

/** Pontos do arco solar (nascer ao pôr) numa esfera de raio `raioM`, relativos ao imóvel. */
export function pontosDoArco(dataISO, lat, lon, raioM, passoMin = 20) {
  const pontos = [];
  for (let min = 0; min < 1440; min += passoMin) {
    const pos = posicaoSolar(dataNoRN(dataISO, min), lat, lon);
    if (pos.elevacao < 0) continue;
    const az = pos.azimute * RAD;
    const el = pos.elevacao * RAD;
    const horizontal = raioM * Math.cos(el);
    const [pLon, pLat] = deslocarMetros(lat, lon, horizontal * Math.sin(az), horizontal * Math.cos(az));
    pontos.push({ lon: pLon, lat: pLat, alturaM: raioM * Math.sin(el), minutos: min });
  }
  return pontos;
}
