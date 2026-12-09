// Barra do simulador solar: data, atalhos, horário com nascer/pôr no trilho, reproduzir e leitura.
// Dona de `estado.dataISO` e `estado.minutos`; emite "sol" com { dataISO, minutos, pos }.
import { dataNoRN, posicaoSolar, resumoSolar } from "./sol.js";
import { fracaoDoDia, horario, minutosDoHorario } from "./sol-visual.js";

const DURACAO_DIA_MS = 20000;
const MINUTOS_NO_DIA = 1440;

/** Cria um elemento: `h("button", { class: "x", onclick }, "texto", filho)`. */
function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...filhos.filter((f) => f != null));
  return el;
}

/**
 * Monta a barra em `corpoEl`. `posicaoAtual()` devolve { lat, lon } do imóvel selecionado
 * (posição de exibição) ou do centro do mapa. Devolve { emitirSol, recalcular }.
 */
export function criarBarraSolar({ corpoEl, estado, emitir, ouvir, posicaoAtual }) {
  const ano = estado.dataISO.slice(0, 4);
  const atalhos = [
    [`${ano}-03-20`, "Equinócio (20 mar)"],
    [`${ano}-06-21`, "Solstício de junho (21 jun)"],
    [`${ano}-12-21`, "Solstício de dezembro (21 dez)"],
  ];
  const menosMovimento = window.matchMedia("(prefers-reduced-motion: reduce)");

  const campoData = h("input", { type: "date", id: "sb-data", value: estado.dataISO, required: true });
  const botoesAtalho = atalhos.map(([data, rotulo]) =>
    h("button", { type: "button", class: "sb-atalho", "data-data": data, "aria-pressed": "false" }, rotulo));
  const faixa = h("input", {
    type: "range", id: "sb-hora", min: 0, max: MINUTOS_NO_DIA - 1, step: 5, value: estado.minutos,
    "aria-label": "Hora do dia",
  });
  const rotuloHora = h("output", { id: "sb-hora-valor", for: "sb-hora", class: "sb-hora-valor" });
  const diaClaro = h("span", { class: "sb-dia", "aria-hidden": "true" });
  const marcaNascer = h("span", { class: "sb-marca sb-marca-nascer" });
  const marcaPor = h("span", { class: "sb-marca sb-marca-por" });
  const botaoPlay = h("button", { type: "button", class: "sb-play", "aria-pressed": "false" });
  const leitura = h("p", { class: "sb-leitura" });

  corpoEl.replaceChildren(
    h("div", { class: "sb-linha sb-linha-data" },
      h("label", { class: "sr-only", for: "sb-data" }, "Data da simulação"),
      campoData,
      h("div", { class: "sb-atalhos", role: "group", "aria-label": "Datas notáveis" }, ...botoesAtalho)),
    h("div", { class: "sb-linha sb-linha-hora" },
      botaoPlay,
      h("div", { class: "sb-trilho" }, diaClaro, marcaNascer, marcaPor, faixa),
      rotuloHora),
    leitura,
  );

  // ---------- Cálculo e emissão ----------

  function emitirSol() {
    const { lat, lon } = posicaoAtual();
    const pos = posicaoSolar(dataNoRN(estado.dataISO, estado.minutos), lat, lon);
    const texto = horario(estado.minutos);
    rotuloHora.textContent = texto;
    faixa.setAttribute("aria-valuetext", texto);
    leitura.textContent = pos.elevacao > 0
      ? `Azimute ${Math.round(pos.azimute)}° · Elevação ${Math.round(pos.elevacao)}°`
      : "Sol abaixo do horizonte";
    leitura.classList.toggle("noite", pos.elevacao <= 0);
    emitir("sol", { dataISO: estado.dataISO, minutos: estado.minutos, pos });
  }

  const noTrilho = (fracao) => `calc(var(--polegar) / 2 + ${fracao} * (100% - var(--polegar)))`;

  /** Recalcula nascer e pôr (data ou local mudaram), atualiza o trilho e emite "sol". */
  function recalcular() {
    const { lat, lon } = posicaoAtual();
    const resumo = resumoSolar(estado.dataISO, lat, lon);
    const nascer = minutosDoHorario(resumo.nascer);
    const por = minutosDoHorario(resumo.por);
    const temDia = nascer != null && por != null;
    for (const el of [diaClaro, marcaNascer, marcaPor]) el.hidden = !temDia;
    if (temDia) {
      diaClaro.style.left = noTrilho(fracaoDoDia(nascer));
      diaClaro.style.right = `calc(100% - ${noTrilho(fracaoDoDia(por))})`;
      marcaNascer.style.left = noTrilho(fracaoDoDia(nascer));
      marcaPor.style.left = noTrilho(fracaoDoDia(por));
      marcaNascer.textContent = `nascer ${resumo.nascer}`;
      marcaPor.textContent = `pôr ${resumo.por}`;
    }
    for (const b of botoesAtalho) b.setAttribute("aria-pressed", String(b.dataset.data === estado.dataISO));
    emitirSol();
  }

  // ---------- Reproduzir / pausar ----------

  let quadro = null;
  let anterior = 0;
  let acumulado = estado.minutos;

  function rotularPlay() {
    const tocando = quadro != null;
    botaoPlay.setAttribute("aria-pressed", String(tocando));
    botaoPlay.setAttribute("aria-label", tocando ? "Pausar a animação do dia" : "Reproduzir o dia (20 s)");
    botaoPlay.dataset.estado = tocando ? "pausar" : "reproduzir";
    botaoPlay.disabled = menosMovimento.matches;
    botaoPlay.title = menosMovimento.matches
      ? "Animação desativada: o sistema pede menos movimento. Use o controle de horário."
      : botaoPlay.getAttribute("aria-label");
  }

  function passo(agora) {
    acumulado = (acumulado + ((agora - anterior) * MINUTOS_NO_DIA) / DURACAO_DIA_MS) % MINUTOS_NO_DIA;
    anterior = agora;
    const minutos = Math.floor(acumulado);
    if (minutos !== estado.minutos) {
      estado.minutos = minutos;
      faixa.value = minutos;
      emitirSol();
    }
    quadro = requestAnimationFrame(passo);
  }

  function pausar() {
    if (quadro != null) cancelAnimationFrame(quadro);
    quadro = null;
    rotularPlay();
  }

  function reproduzir() {
    if (menosMovimento.matches) return;
    acumulado = estado.minutos;
    anterior = performance.now();
    quadro = requestAnimationFrame(passo);
    rotularPlay();
  }

  botaoPlay.addEventListener("click", () => (quadro == null ? reproduzir() : pausar()));
  menosMovimento.addEventListener("change", () => (menosMovimento.matches ? pausar() : rotularPlay()));

  // ---------- Controles ----------

  faixa.addEventListener("input", () => {
    pausar();
    estado.minutos = Number(faixa.value);
    emitirSol();
  });

  function mudarData(dataISO) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataISO)) return;
    estado.dataISO = dataISO;
    campoData.value = dataISO;
    recalcular();
  }
  campoData.addEventListener("change", () => mudarData(campoData.value));
  for (const b of botoesAtalho) b.addEventListener("click", () => mudarData(b.dataset.data));

  ouvir("selecao", recalcular);
  rotularPlay();
  recalcular();

  return { emitirSol, recalcular };
}
