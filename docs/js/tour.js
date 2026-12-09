// Tour das oportunidades: escolha dos imóveis, percurso temporizado no mapa e faixa de controle.
import { ehEscLivre, reduzMovimento } from "./dom.js";

const INTERVALO_MS = 5000;

/** Os `n` imóveis de menor P/VP (não nulo) com localização na rua; completa com bairro se faltar. */
export function escolherTour(imoveis, n = 5) {
  const ordenar = (a, b) => a.p_vp_mercado - b.p_vp_mercado || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const candidatos = (precisao) =>
    imoveis
      .filter((im) => im.precisao_geo === precisao && im.p_vp_mercado != null && im.lat != null)
      .sort(ordenar);
  const escolhidos = candidatos("rua").slice(0, n);
  if (escolhidos.length < n) escolhidos.push(...candidatos("bairro").slice(0, n - escolhidos.length));
  return escolhidos;
}

/**
 * Percorre `lista`: para cada imóvel chama `aoMudar(imovel, i)` e, no modo automático, espera
 * 5 s. O voo da câmera não é feito aqui: `aoMudar` emite "selecao", e o painel voa até o imóvel. Arrastar ou rolar o mapa cancela. Devolve `cancelar()`, que também
 * traz `anterior()` e `proximo()` (usados sem animação, com prefers-reduced-motion).
 */
export function rodarTour({ lista, aoMudar, aoEncerrar, map, automatico = true }) {
  let indice = -1;
  let ativo = true;
  let temporizador = null;

  function cancelar() {
    if (!ativo) return;
    ativo = false;
    clearTimeout(temporizador);
    map?.off("dragstart", cancelar);
    map?.off("wheel", cancelar);
    aoEncerrar?.();
  }

  function ir(i) {
    if (!ativo || i < 0 || i >= lista.length) return;
    clearTimeout(temporizador);
    indice = i;
    aoMudar(lista[i], i);
    if (!automatico) return;
    temporizador = setTimeout(() => (i + 1 < lista.length ? ir(i + 1) : cancelar()), INTERVALO_MS);
  }

  map?.on("dragstart", cancelar);
  map?.on("wheel", cancelar);
  ir(0);

  cancelar.anterior = () => ir(indice - 1);
  cancelar.proximo = () => ir(indice + 1);
  return cancelar;
}

function textoDaMediana(pvp) {
  const pct = Math.round((1 - pvp) * 100);
  if (pct === 0) return "na mediana";
  return `${Math.abs(pct)}% ${pct > 0 ? "abaixo" : "acima"} da mediana`;
}

function botao(rotulo, aoClicar) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-sec";
  b.textContent = rotulo;
  b.addEventListener("click", aoClicar);
  return b;
}

/**
 * Liga `#btn-tour`: ao clicar, percorre `escolherTour(estado.imoveis)` e mostra uma faixa com o
 * andamento. Esc, "Parar", arrastar/rolar o mapa ou escolher outro imóvel encerram o tour.
 * O botão fica desativado até `mapaPronto()` (devolvido) ser chamado.
 */
export function criarTour({ estado, emitir, ouvir, obterMapa, botaoEl, containerEl }) {
  botaoEl.disabled = true;
  botaoEl.title = "Carregando o mapa…";
  const faixa = document.createElement("div");
  faixa.className = "tour-faixa painel";
  faixa.setAttribute("role", "status");
  faixa.hidden = true;
  containerEl.append(faixa);

  let cancelar = null;
  let esperado = null;

  function encerrar() {
    faixa.hidden = true;
    faixa.replaceChildren();
    cancelar = null;
    botaoEl.disabled = false;
  }

  function mostrarParada(im, i, total, manual) {
    const texto = document.createElement("span");
    texto.className = "tour-texto";
    texto.textContent = `Oportunidade ${i + 1} de ${total} — ${im.id} · ${textoDaMediana(im.p_vp_mercado)}`;
    const controles = [botao("Parar", () => cancelar?.())];
    if (manual) {
      const anterior = botao("Anterior", () => cancelar?.anterior());
      const proximo = botao("Próximo", () => cancelar?.proximo());
      anterior.disabled = i === 0;
      proximo.disabled = i === total - 1;
      controles.unshift(anterior);
      controles.splice(1, 0, proximo);
    }
    faixa.replaceChildren(texto, ...controles);
    faixa.hidden = false;
  }

  botaoEl.addEventListener("click", () => {
    const mapa = obterMapa();
    const lista = escolherTour(estado.imoveis);
    if (!mapa || !lista.length || cancelar) return;
    const manual = reduzMovimento();
    botaoEl.disabled = true;
    cancelar = mapa.tour(
      lista,
      (im, i) => {
        esperado = im.id;
        emitir("selecao", im);
        mostrarParada(im, i, lista.length, manual);
      },
      encerrar,
    );
  });

  // Outra seleção (clique no mapa, fechar a ficha) assume o controle: o tour termina.
  ouvir("selecao", (im) => {
    if (cancelar && im?.id !== esperado) cancelar();
  });
  document.addEventListener("keydown", (e) => {
    if (ehEscLivre(e) && cancelar) cancelar();
  });

  return {
    /** Libera o botão quando o mapa (ou a tabela alternativa) está pronto. */
    mapaPronto() {
      botaoEl.disabled = false;
      botaoEl.removeAttribute("title");
    },
    /** Mapa não carregou: o botão segue desativado, com um texto que explica o motivo. */
    mapaIndisponivel() {
      const texto = "Mapa indisponível: o tour precisa do mapa 3D.";
      botaoEl.disabled = true;
      botaoEl.title = texto;
      botaoEl.setAttribute("aria-label", `Tour das oportunidades (${texto})`);
    },
  };
}
