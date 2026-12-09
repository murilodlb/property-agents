// Posições de exibição sem sobreposição: imóveis com a mesma localização aproximada
// são espalhados num girassol (filotaxia) em torno do centro do grupo. Sem dependências do DOM.
import { deslocarMetros } from "./sol.js";

const ANGULO_DOURADO = 137.508 * (Math.PI / 180);

function chaveDoGrupo(imovel) {
  const p = imovel.precisao_geo;
  if (p === "rua") return `rua|${imovel.cidade}|${imovel.titulo}`;
  if (p === "bairro") return `bairro|${imovel.cidade}|${imovel.bairro}`;
  return `${p}|${imovel.cidade}`;
}

const porId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Map id → {lat, lon} de exibição: grupos de mesma localização viram espirais de girassol. */
export function posicoesVisuais(imoveis, espacamentoM = 130) {
  const grupos = new Map();
  for (const im of imoveis) {
    if (im.lat == null || im.lon == null) continue;
    const chave = chaveDoGrupo(im);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(im);
  }
  const saida = new Map();
  for (const membros of grupos.values()) {
    if (membros.length === 1) {
      saida.set(membros[0].id, { lat: membros[0].lat, lon: membros[0].lon });
      continue;
    }
    membros.sort(porId);
    const n = membros.length;
    const lat = membros.reduce((s, m) => s + m.lat, 0) / n;
    const lon = membros.reduce((s, m) => s + m.lon, 0) / n;
    const offsets = membros.map((_, i) => {
      const r = espacamentoM * Math.sqrt(i);
      return [r * Math.sin(i * ANGULO_DOURADO), r * Math.cos(i * ANGULO_DOURADO)];
    });
    // A espiral pura tem centroide deslocado (≈ 11 m para n = 30); recentra sem mudar o espaçamento.
    const cE = offsets.reduce((s, o) => s + o[0], 0) / n;
    const cN = offsets.reduce((s, o) => s + o[1], 0) / n;
    membros.forEach((m, i) => {
      const [pLon, pLat] = deslocarMetros(lat, lon, offsets[i][0] - cE, offsets[i][1] - cN);
      saida.set(m.id, { lat: pLat, lon: pLon });
    });
  }
  return saida;
}
