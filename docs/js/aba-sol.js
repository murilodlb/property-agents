// Aba "Sol" da ficha: resumo do dia, andares simulados e rosa de insolação por fachada.
import { h } from "./dom.js";
import { resumoSolar } from "./sol.js";
import { caminhoDaPetala, petalasDaRosa, pontoNoSvg } from "./sol-visual.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const decimal1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ANDARES_PADRAO = { casa: 1, apartamento: 8, terreno: 0 };
const NOMES = { norte: "norte", leste: "leste", sul: "sul", oeste: "oeste" };
const ROSA = { largura: 300, altura: 240, raio: 70, agulha: 76 };
// Rótulos: N e S centrados acima/abaixo; L e O alinhados para fora, para caber no SVG.
const ANCORA = { norte: ["middle", 20], sul: ["middle", 20], leste: ["start", 10], oeste: ["end", 10] };

function s(tag, attrs = {}, texto) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (texto != null) el.textContent = texto;
  return el;
}

const dataBR = (iso) => iso.split("-").reverse().join("/");
const textoAndares = (n) => (n === 0 ? "0 · só o terreno" : `${n} ${n === 1 ? "andar" : "andares"} · ${n * 3} m`);

/** Desenha a rosa de insolação; devolve { svg, agulha } (a agulha gira com o Sol). */
function desenharRosa(resumo) {
  const { largura, altura, raio } = ROSA;
  const [cx, cy] = [largura / 2, altura / 2];
  const petalas = petalasDaRosa(resumo.horasPorFachada, resumo.duracaoHoras, raio);
  const descricao = petalas.map((p) => `${NOMES[p.nome]} ${decimal1.format(p.horas)} h`).join(", ");
  const svg = s("svg", {
    viewBox: `0 0 ${largura} ${altura}`,
    class: "rosa-svg",
    role: "img",
    "aria-label": `Horas de sol direto por fachada: ${descricao}; dia de ${decimal1.format(resumo.duracaoHoras)} h`,
  });
  svg.append(
    s("circle", { cx, cy, r: raio, class: "rosa-guia" }),
    s("circle", { cx, cy, r: raio / 2, class: "rosa-guia rosa-guia-meio" }),
    s("line", { x1: cx, y1: cy - raio, x2: cx, y2: cy + raio, class: "rosa-eixo" }),
    s("line", { x1: cx - raio, y1: cy, x2: cx + raio, y2: cy, class: "rosa-eixo" }),
  );
  for (const p of petalas) {
    const d = caminhoDaPetala(cx, cy, p.angulo, p.comprimento);
    if (d) svg.append(s("path", { d, class: "rosa-petala" }));
    const [ancora, folga] = ANCORA[p.nome];
    const [x, y] = pontoNoSvg(cx, cy, p.angulo, raio + folga);
    svg.append(s("text", {
      x, y, class: "rosa-rotulo", "text-anchor": ancora, "dominant-baseline": "middle",
    }, `${p.sigla} · ${decimal1.format(p.horas)} h`));
  }
  const agulha = s("g", { class: "rosa-agulha" });
  agulha.append(
    s("line", { x1: cx, y1: cy, x2: cx, y2: cy - ROSA.agulha }),
    s("circle", { cx, cy: cy - ROSA.agulha, r: 6 }),
  );
  svg.append(agulha, s("circle", { cx, cy, r: 3.5, class: "rosa-centro" }));
  return { svg, agulha };
}

/**
 * Liga a aba Sol: redesenha em `#aba-sol` a cada seleção e acompanha o evento "sol".
 * `posicaoDe(imovel)` dá a posição de exibição; `aoMudarAndares()` reemite "sol".
 */
export function criarAbaSol({ estado, ouvir, posicaoDe, aoMudarAndares }) {
  let atual = null;
  // Imóvel a que `estado.andares` se refere: re-selecionar o mesmo não desfaz a escolha do usuário.
  let idDosAndares = null;

  function desenhar(im, dataISO) {
    const painel = document.getElementById("aba-sol");
    if (!painel) return;
    const local = im.lat != null && im.lon != null ? posicaoDe(im) : null;
    if (!local) {
      painel.replaceChildren(h("p", { class: "ficha-suave" }, "Imóvel sem localização: não há como simular o Sol."));
      // Guardado como desenhado (sem agulha): os ticks de "sol" não refazem o parágrafo.
      atual = { id: im.id, dataISO, agulha: null };
      return;
    }
    const resumo = resumoSolar(dataISO, local.lat, local.lon);
    const { svg, agulha } = desenharRosa(resumo);

    const faixa = h("input", {
      type: "range", id: "sol-andares", min: 0, max: 30, step: 1, value: estado.andares,
    });
    const saida = h("output", { for: "sol-andares", class: "sol-andares-valor" }, textoAndares(estado.andares));
    faixa.addEventListener("input", () => {
      estado.andares = Number(faixa.value);
      saida.textContent = textoAndares(estado.andares);
      aoMudarAndares();
    });

    const item = (rotulo, valor) => h("div", { class: "ficha-num" }, h("dt", {}, rotulo), h("dd", {}, valor));
    const filhos = [
      h("p", { class: "sol-data" }, `Sol em ${dataBR(dataISO)} (data da barra solar)`),
      h("dl", { class: "ficha-grade sol-resumo" },
        item("Nascer", resumo.nascer ?? "—"),
        item("Pôr do sol", resumo.por ?? "—"),
        item("Duração do dia", `${decimal1.format(resumo.duracaoHoras)} h`),
        item("Elevação máxima", `${Math.round(resumo.elevacaoMaxima)}°`)),
      h("div", { class: "campo sol-andares" },
        h("label", { for: "sol-andares" }, "Andares simulados ", saida),
        faixa,
        h("p", { class: "ficha-suave" },
          "O catálogo não informa a altura do imóvel: o número de andares é uma hipótese sua (3 m por andar).")),
      h("figure", { class: "rosa" },
        svg,
        h("figcaption", {}, "Rosa de insolação: horas de sol direto em cada fachada. ",
          h("span", { class: "rosa-legenda-agulha" }, "Agulha amarela: Sol agora."))),
      h("p", { class: "ficha-suave" },
        "Estimativa a céu aberto, com fachadas alinhadas aos pontos cardeais; não considera prédios vizinhos nem relevo."),
      im.precisao_geo !== "rua"
        ? h("p", { class: "ficha-suave sol-aprox" },
          "Localização aproximada: os horários valem para a região, não para o endereço exato.")
        : null,
    ];
    painel.replaceChildren(...filhos.filter((f) => f != null));
    atual = { id: im.id, dataISO, agulha };
  }

  function girarAgulha(pos) {
    if (!atual?.agulha) return;
    const [cx, cy] = [ROSA.largura / 2, ROSA.altura / 2];
    atual.agulha.setAttribute("transform", `rotate(${pos.azimute.toFixed(1)} ${cx} ${cy})`);
    atual.agulha.classList.toggle("abaixo", pos.elevacao <= 0);
  }

  ouvir("selecao", (im) => {
    atual = null;
    if (!im) return;
    if (im.id !== idDosAndares) {
      estado.andares = ANDARES_PADRAO[im.tipo] ?? 1;
      idDosAndares = im.id;
    }
    desenhar(im, estado.dataISO);
  });

  ouvir("sol", ({ dataISO, pos }) => {
    const im = estado.selecionado;
    if (!im) return;
    if (!atual || atual.id !== im.id || atual.dataISO !== dataISO) desenhar(im, dataISO);
    girarAgulha(pos);
  });
}
