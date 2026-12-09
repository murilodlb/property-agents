// Ponto de entrada: estado global, barramento de eventos, carga dos dados e criação do mapa.
import { corPvp, criarMapa } from "./mapa.js";
import { criarPainel } from "./painel.js";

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

/** Dispara `evento` ("filtro", "selecao", "sol", "dados") para todos os ouvintes. */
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

/** Liga as alças das gavetas (usadas abaixo de 820 px). */
function ligarGavetas() {
  for (const alca of document.querySelectorAll(".gaveta .alca")) {
    alca.addEventListener("click", () => {
      const gaveta = alca.closest(".gaveta");
      const aberta = gaveta.classList.toggle("aberta");
      alca.setAttribute("aria-expanded", String(aberta));
    });
  }
}

async function iniciar() {
  ligarGavetas();
  const mapaPronto = criarMapa(document.getElementById("mapa"));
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
    corPvp,
  });
  emitir("dados", estado);

  mapa = await mapaPronto;
  mapa.atualizarImoveis(estado.filtrados);
  mapa.selecionar(estado.selecionado);
}

iniciar().catch((erro) => {
  console.error(erro);
  const aviso = document.getElementById("aviso-mapa");
  aviso.textContent = "Não foi possível carregar os dados dos imóveis. Tente recarregar a página.";
  aviso.hidden = false;
});
