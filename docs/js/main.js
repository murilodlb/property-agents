// Ponto de entrada: estado global, barramento de eventos, carga dos dados e criação do mapa.
import { criarMapa } from "./mapa.js";
import { corPvp } from "./mapa-tema.js";
import { criarPainel } from "./painel.js";
import { criarAbaSol } from "./aba-sol.js";
import { criarAbaFin } from "./aba-fin.js";
import { criarTour } from "./tour.js";
import { criarBarraSolar } from "./barra-solar.js";
import { criarArena, mostrarErroArena } from "./arena.js";
import { criarCusto, mostrarErroCusto } from "./custo.js";
import { definirGaveta } from "./dom.js";
import { criarTema, temaAtual } from "./tema.js";

/** Hoje no fuso fixo do RN (UTC−3), como "AAAA-MM-DD". */
function hojeNoRN() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Estado compartilhado por todos os módulos da página. */
export const estado = {
  imoveis: [],
  porId: new Map(),
  filtrados: [],
  selecionado: null,
  dataISO: hojeNoRN(),
  minutos: 9 * 60,
  andares: 1,
  benchmark: null,
  // Metadados de data/imoveis.json: { gerado_em, total, sem_localizacao, estatisticas }.
  meta: null,
};

const ouvintes = new Map();

/** Dispara `evento` ("filtro", "selecao", "sol", "dados", "tema") para todos os ouvintes. */
export function emitir(evento, dados) {
  for (const fn of ouvintes.get(evento) ?? []) fn(dados);
}

/** Registra `fn` para `evento`; devolve uma função que cancela o registro. */
export function ouvir(evento, fn) {
  if (!ouvintes.has(evento)) ouvintes.set(evento, new Set());
  ouvintes.get(evento).add(fn);
  return () => ouvintes.get(evento).delete(fn);
}

/** API do mapa criada em `iniciar()` (null até lá). */
export let mapa = null;

const CENTRO_INICIAL = { lat: -5.85, lon: -35.25 };

/** Posição de exibição do imóvel (a mesma das colunas do mapa). */
const posicaoDoImovel = (im) => mapa?.posicaoDe?.(im) ?? { lat: im.lat, lon: im.lon };

/** Onde calcular o Sol: imóvel selecionado ou, sem seleção, o centro do mapa. */
function posicaoDoSol() {
  const im = estado.selecionado;
  if (im && im.lat != null && im.lon != null) return posicaoDoImovel(im);
  const centro = mapa?.map?.getCenter();
  return centro ? { lat: centro.lat, lon: centro.lng } : CENTRO_INICIAL;
}

const formatoInteiro = new Intl.NumberFormat("pt-BR");

function preencherTextos({ total, gerado_em: geradoEm }, imoveis) {
  document.getElementById("resumo-dados").textContent = ` · ${formatoInteiro.format(total)} imóveis`;
  const naRua = imoveis.filter((im) => im.precisao_geo === "rua").length;
  const nota = document.getElementById("nota-precisao");
  nota.append(
    ` Dos ${formatoInteiro.format(total)} imóveis, ${formatoInteiro.format(naRua)} estão` +
      " localizados na rua; os demais, no bairro ou na cidade.",
  );
  const [a, m, d] = geradoEm.split("-");
  document.getElementById("data-dados").textContent = `Dados gerados em ${d}/${m}/${a}.`;
}

function mostrarAviso(texto) {
  const aviso = document.getElementById("aviso-mapa");
  aviso.textContent = texto;
  aviso.hidden = false;
}

/** Liga as alças das gavetas (usadas abaixo de 820 px). */
function ligarGavetas() {
  for (const alca of document.querySelectorAll(".gaveta .alca")) {
    alca.addEventListener("click", () => {
      const gaveta = alca.closest(".gaveta");
      definirGaveta(gaveta, !gaveta.classList.contains("aberta"));
    });
  }
}

async function iniciar() {
  ligarGavetas();
  // O mapa nasce já no tema atual e acompanha as trocas (que podem chegar antes dele existir).
  ouvir("tema", (tema) => mapa?.aplicarTema(tema));
  // O catch dá dono à falha do mapa mesmo quando a carga dos dados falha antes do `await` dele.
  const mapaPronto = criarMapa(document.getElementById("mapa"), temaAtual()).catch((erro) => {
    console.error(erro);
    return null;
  });
  const resposta = await fetch("data/imoveis.json");
  if (!resposta.ok) throw new Error(`data/imoveis.json: HTTP ${resposta.status}`);
  const { imoveis, ...meta } = await resposta.json();
  estado.meta = meta;
  estado.imoveis = imoveis;
  estado.porId = new Map(imoveis.map((im) => [im.id, im]));
  estado.filtrados = imoveis;
  preencherTextos(meta, imoveis);

  // O mapa pode chegar depois dos dados: os ouvintes só o usam quando ele existir.
  ouvir("filtro", () => mapa?.atualizarImoveis(estado.filtrados));
  ouvir("selecao", (imovel) => {
    estado.selecionado = imovel;
    mapa?.selecionar(imovel);
  });
  criarPainel({
    filtrosEl: document.getElementById("filtros"),
    fichaEl: document.getElementById("ficha"),
    estado,
    emitir,
    ouvir,
    obterMapa: () => mapa,
    corPvp: (valor) => corPvp(valor, temaAtual()),
  });
  // Simulador solar: a aba Sol ouve "selecao" antes da barra, que então emite "sol".
  let barraSolar = null;
  criarAbaSol({ estado, ouvir, posicaoDe: posicaoDoImovel, aoMudarAndares: () => barraSolar?.emitirSol() });
  criarAbaFin({ ouvir });
  const tour = criarTour({
    estado,
    emitir,
    ouvir,
    obterMapa: () => mapa,
    botaoEl: document.getElementById("btn-tour"),
    containerEl: document.getElementById("mapa-secao"),
  });
  ouvir("sol", ({ dataISO, pos }) => {
    mapa?.aplicarSol(pos);
    mapa?.mostrarVolume(estado.selecionado, estado.andares, pos, dataISO);
  });
  barraSolar = criarBarraSolar({
    corpoEl: document.getElementById("barra-solar-corpo"),
    estado,
    emitir,
    ouvir,
    posicaoAtual: posicaoDoSol,
  });
  emitir("dados", estado);

  mapa = await mapaPronto;
  if (!mapa) {
    tour.mapaIndisponivel();
    mostrarAviso("Não foi possível carregar o mapa 3D. Os filtros e a Arena continuam disponíveis.");
    return;
  }
  tour.mapaPronto();
  // Tema trocado enquanto o mapa carregava.
  mapa.aplicarTema(temaAtual());
  mapa.atualizarImoveis(estado.filtrados);
  mapa.selecionar(estado.selecionado);
  mapa.map?.on("moveend", () => estado.selecionado || barraSolar.recalcular());
  barraSolar.recalcular();
}

/** Carrega o benchmark e monta a Arena; uma falha aqui não afeta o mapa. */
async function iniciarArena() {
  const container = document.getElementById("arena-corpo");
  try {
    const resposta = await fetch("data/benchmark.json");
    if (!resposta.ok) throw new Error(`data/benchmark.json: HTTP ${resposta.status}`);
    estado.benchmark = await resposta.json();
    criarArena(container, estado.benchmark, { estado, emitir, ouvir });
  } catch (erro) {
    console.error(erro);
    mostrarErroArena(container);
  }
}

/** Carrega o custo do desenvolvimento e monta a seção do fim da página; falha isolada. */
async function iniciarCusto() {
  const container = document.getElementById("custo-corpo");
  try {
    const resposta = await fetch("data/custo.json");
    if (!resposta.ok) throw new Error(`data/custo.json: HTTP ${resposta.status}`);
    criarCusto(container, await resposta.json());
  } catch (erro) {
    console.error(erro);
    mostrarErroCusto(container);
  }
}

criarTema({ botaoEl: document.getElementById("btn-tema"), emitir });
iniciarArena();
iniciarCusto();

iniciar().catch((erro) => {
  console.error(erro);
  mostrarAviso("Não foi possível carregar os dados dos imóveis. Tente recarregar a página.");
});
