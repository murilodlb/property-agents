// Painel de filtros e ficha do imóvel. Sem acesso a `document`/`window` no escopo de topo,
// para que `filtrar` possa ser testada em Node.
import { definirGaveta, ehEscLivre, h } from "./dom.js";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const inteiro = new Intl.NumberFormat("pt-BR");
const decimal1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

const PASSO_PRECO = 10000;
const BARRAS_HISTOGRAMA = 12;
const SVG_NS = "http://www.w3.org/2000/svg";

const TIPOS = [["", "Todos"], ["casa", "Casa"], ["apartamento", "Apartamento"], ["terreno", "Terreno"]];
const SEGMENTOS = [["", "Todos"], ["caixa", "Caixa"], ["imobiliaria", "Imobiliária"]];
const QUARTOS = [["", "Qualquer"], ["1", "1+"], ["2", "2+"], ["3", "3+"], ["4", "4+"]];
const FINANCIAMENTO = [
  ["", "Todos"],
  ["sim", "Aceita"],
  ["nao", "Não aceita"],
  ["nao_informado", "Não informado"],
];
const NIVEIS_REF = {
  bairro_segmento: "mesmo bairro e segmento",
  cidade_segmento: "mesma cidade e segmento",
  cidade_tipo: "mesma cidade e tipo",
  estado_tipo: "estado inteiro, mesmo tipo",
};
const PRECISAO = {
  rua: "Localização na rua",
  bairro: "Localização aproximada: bairro",
  cidade: "Localização aproximada: cidade",
};

/** "Bairro, Cidade" só com as partes preenchidas (há imóveis sem bairro). */
export const localizacaoTexto = (im) => [im.bairro, im.cidade].filter((p) => !vazio(p)).join(", ");

/** true só para endereços http(s); evita `javascript:` e similares em links vindos dos dados. */
export const urlSegura = (url) => typeof url === "string" && /^https?:\/\//.test(url);

const vazio = (v) => v == null || v === "";

/** Aplica os filtros `f` ({ cidade, tipo, segmento, precoMax, quartosMin, financiamento }); valores vazios ou nulos não filtram. */
export function filtrar(imoveis, f = {}) {
  return imoveis.filter((im) => {
    if (!vazio(f.cidade) && im.cidade !== f.cidade) return false;
    if (!vazio(f.tipo) && im.tipo !== f.tipo) return false;
    if (!vazio(f.segmento) && im.segmento !== f.segmento) return false;
    if (!vazio(f.precoMax) && !(im.preco <= Number(f.precoMax))) return false;
    if (!vazio(f.quartosMin) && !((im.quartos ?? 0) >= Number(f.quartosMin))) return false;
    if (!vazio(f.financiamento)) {
      const a = im.aceita_financiamento;
      if (f.financiamento === "sim" && a !== true) return false;
      if (f.financiamento === "nao" && a !== false) return false;
      if (f.financiamento === "nao_informado" && a != null) return false;
    }
    return true;
  });
}

/** Percentil `p` (0–1) com interpolação linear entre vizinhos, como o `quantile` do pandas. */
export function percentil(valores, p) {
  const v = [...valores].sort((a, b) => a - b);
  const pos = (v.length - 1) * p;
  const i = Math.floor(pos);
  return i + 1 < v.length ? v[i] + (v[i + 1] - v[i]) * (pos - i) : v[i];
}

/**
 * Faixa do eixo do histograma: de p5 a p95 (do catálogo inteiro), limitada aos próprios dados.
 * Devolve { minimo, maximo, cortouAbaixo, cortouAcima, barra(v) }; `barra` leva os valores de
 * fora da faixa para a primeira ou a última barra.
 */
export function faixaDoHistograma(valores, p5, p95, nBarras) {
  const menor = Math.min(...valores);
  const maior = Math.max(...valores);
  const minimo = p5 != null ? Math.min(Math.max(menor, p5), maior) : menor;
  let maximo = p95 != null ? Math.max(Math.min(maior, p95), minimo) : maior;
  if (maximo <= minimo) maximo = minimo + 1;
  const largura = (maximo - minimo) / nBarras;
  const barra = (v) => Math.min(nBarras - 1, Math.max(0, Math.floor((v - minimo) / largura)));
  return { minimo, maximo, cortouAbaixo: menor < minimo, cortouAcima: maior > maximo, barra };
}

function mediana(valores) {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function opcoes(lista, valor) {
  return lista.map(([v, rotulo]) => h("option", { value: v, selected: v === valor }, rotulo));
}

/**
 * Monta os painéis de filtros e de ficha.
 * `estado`, `emitir`, `ouvir`, `obterMapa` e `corPvp` vêm de main.js/mapa.js (injetados para
 * que este módulo continue importável em Node).
 */
export function criarPainel({ filtrosEl, fichaEl, estado, emitir, ouvir, obterMapa, corPvp }) {
  const corpoFiltros = filtrosEl.querySelector("#filtros-corpo");
  const corpoFicha = fichaEl.querySelector("#ficha-corpo");
  const total = estado.imoveis.length;
  const semLocalizacao = estado.meta?.sem_localizacao ?? 0;
  const precos = estado.imoveis.map((im) => im.preco);
  const precoMin = Math.floor(Math.min(...precos) / PASSO_PRECO) * PASSO_PRECO;
  const precoTeto = Math.ceil(Math.max(...precos) / PASSO_PRECO) * PASSO_PRECO;
  const p95 = estado.meta?.estatisticas?.preco_m2_p95;
  // O p5 não vem no JSON: calculado aqui, sobre o catálogo inteiro, como o p95 do export.
  const precosM2 = estado.imoveis.map((im) => im.preco_m2).filter((v) => v != null);
  const p5 = precosM2.length ? percentil(precosM2, 0.05) : null;
  const padrao = () => ({
    cidade: "", tipo: "", segmento: "", precoMax: null, quartosMin: "", financiamento: "",
  });
  let f = padrao();

  // ---------- Filtros ----------

  const contagemCidades = new Map();
  for (const im of estado.imoveis) contagemCidades.set(im.cidade, (contagemCidades.get(im.cidade) ?? 0) + 1);
  const cidades = [...contagemCidades.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"));

  const selCidade = h("select", { id: "f-cidade" },
    h("option", { value: "" }, `Todas as cidades (${inteiro.format(total)})`),
    ...cidades.map((c) => h("option", { value: c }, `${c} (${contagemCidades.get(c)})`)));
  const selQuartos = h("select", { id: "f-quartos" }, ...opcoes(QUARTOS, ""));
  const selFin = h("select", { id: "f-fin" }, ...opcoes(FINANCIAMENTO, ""));
  const rotuloPreco = h("output", { id: "f-preco-valor", for: "f-preco" });
  const faixaPreco = h("input", {
    id: "f-preco", type: "range", min: precoMin, max: precoTeto, step: PASSO_PRECO, value: precoTeto,
  });
  const contador = h("p", { class: "filtro-contador", "aria-live": "polite" });
  const aviso = h("p", { class: "filtro-vazio", role: "status" });
  const histograma = h("div", { class: "histograma" });
  const btnLimpar = h("button", { type: "button", class: "btn btn-sec", id: "btn-limpar" }, "Limpar filtros");
  const btnRN = h("button", { type: "button", class: "btn btn-sec", id: "btn-rn" }, "Ver o RN inteiro");
  const btnTour = h("button", { type: "button", class: "btn btn-prim", id: "btn-tour" }, "Tour das oportunidades");

  function segmentado(nome, lista, chave) {
    const grupo = h("div", { class: "segmentado", role: "group", "aria-label": nome });
    for (const [valor, rotulo] of lista) {
      grupo.append(h("button", {
        type: "button", "data-valor": valor, "aria-pressed": String(valor === f[chave]),
        onclick: () => { f[chave] = valor; aplicar(); },
      }, rotulo));
    }
    return grupo;
  }
  const grupoTipo = segmentado("Tipo", TIPOS, "tipo");
  const grupoSeg = segmentado("Segmento", SEGMENTOS, "segmento");

  const campo = (rotulo, controle, para) =>
    h("div", { class: "campo" }, para ? h("label", { for: para }, rotulo) : h("span", { class: "campo-rotulo" }, rotulo), controle);

  corpoFiltros.replaceChildren(
    h("h3", { class: "filtro-titulo" }, "Filtrar imóveis"),
    campo("Cidade", selCidade, "f-cidade"),
    campo("Tipo", grupoTipo),
    campo("Segmento", grupoSeg),
    h("div", { class: "campo" },
      h("label", { for: "f-preco" }, "Preço máximo ", rotuloPreco), faixaPreco),
    campo("Quartos (mínimo)", selQuartos, "f-quartos"),
    campo("Financiamento", selFin, "f-fin"),
    h("div", { class: "filtro-resultado" }, contador, aviso, histograma),
    semLocalizacao > 0
      ? h("p", { class: "filtro-nota" }, `${inteiro.format(semLocalizacao)} imóveis sem localização não aparecem no mapa.`)
      : null,
    h("div", { class: "filtro-acoes" }, btnLimpar, btnRN),
    btnTour,
  );

  function desenharHistograma(lista) {
    const dados = lista.filter((im) => im.preco_m2 != null);
    if (dados.length < 2) { histograma.replaceChildren(); return; }
    const faixa = faixaDoHistograma(dados.map((im) => im.preco_m2), p5, p95, BARRAS_HISTOGRAMA);
    const { minimo, maximo } = faixa;
    const largura = (maximo - minimo) / BARRAS_HISTOGRAMA;
    const grupos = Array.from({ length: BARRAS_HISTOGRAMA }, () => []);
    for (const im of dados) grupos[faixa.barra(im.preco_m2)].push(im);
    const maior = Math.max(...grupos.map((g) => g.length));
    const W = 240, H = 52, passo = W / BARRAS_HISTOGRAMA;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Distribuição do preço por metro quadrado entre ${moeda.format(minimo)} e ${moeda.format(maximo)}; cor pelo P/VP mediano`);
    grupos.forEach((g, i) => {
      if (!g.length) return;
      const alt = Math.max(2, (g.length / maior) * (H - 2));
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", i * passo + 1);
      r.setAttribute("y", H - alt);
      r.setAttribute("width", passo - 2);
      r.setAttribute("height", alt);
      r.setAttribute("rx", 1.5);
      r.setAttribute("fill", corPvp(mediana(g.map((im) => im.p_vp_mercado).filter((v) => v != null))));
      const t = document.createElementNS(SVG_NS, "title");
      const inicio = moeda.format(minimo + i * largura);
      const fim = moeda.format(minimo + (i + 1) * largura);
      let intervalo = `${inicio} a ${fim}`;
      if (i === 0 && faixa.cortouAbaixo) intervalo = `até ${fim}`;
      if (i === BARRAS_HISTOGRAMA - 1 && faixa.cortouAcima) intervalo = `${inicio} ou mais`;
      t.textContent = `${g.length} imóveis · ${intervalo} por m²`;
      r.append(t);
      svg.append(r);
    });
    histograma.replaceChildren(
      h("p", { class: "histograma-titulo" }, "Preço por m² dos imóveis filtrados"),
      svg,
      h("p", { class: "histograma-eixo" },
        h("span", {}, `${faixa.cortouAbaixo ? "≤ " : ""}${moeda.format(minimo)}`),
        h("span", {}, `${moeda.format(maximo)}${faixa.cortouAcima ? "+" : ""}`)),
    );
  }

  function aplicar() {
    f.cidade = selCidade.value;
    f.quartosMin = selQuartos.value;
    f.financiamento = selFin.value;
    const teto = Number(faixaPreco.value);
    f.precoMax = teto >= precoTeto ? null : teto;
    rotuloPreco.textContent = f.precoMax == null ? "sem limite" : `até ${moeda.format(f.precoMax)}`;
    for (const [grupo, chave] of [[grupoTipo, "tipo"], [grupoSeg, "segmento"]]) {
      for (const b of grupo.children) b.setAttribute("aria-pressed", String(b.dataset.valor === f[chave]));
    }
    estado.filtrados = filtrar(estado.imoveis, f);
    const n = estado.filtrados.length;
    contador.textContent = `${inteiro.format(n)} de ${inteiro.format(total)} imóveis`;
    aviso.textContent = n === 0 ? "Nenhum imóvel com esses filtros." : "";
    btnLimpar.classList.toggle("destaque", n === 0);
    desenharHistograma(estado.filtrados);
    emitir("filtro", estado.filtrados);
  }

  function limpar() {
    f = padrao();
    selCidade.value = "";
    selQuartos.value = "";
    selFin.value = "";
    faixaPreco.value = precoTeto;
    aplicar();
  }

  for (const el of [selCidade, selQuartos, selFin]) el.addEventListener("change", aplicar);
  faixaPreco.addEventListener("input", aplicar);
  btnLimpar.addEventListener("click", limpar);
  btnRN.addEventListener("click", () => obterMapa()?.enquadrar("rn"));
  aplicar();

  // ---------- Ficha ----------

  const btnFechar = h("button", {
    type: "button", class: "ficha-fechar", "aria-label": "Fechar a ficha (Esc)",
    onclick: () => emitir("selecao", null),
  }, "×");
  fichaEl.querySelector(".painel-cabeca").append(btnFechar);

  function numero(rotulo, valor) {
    return h("div", { class: "ficha-num" }, h("dt", {}, rotulo), h("dd", {}, valor));
  }

  function blocoValuation(im) {
    const bloco = h("section", { class: "ficha-valuation", "aria-label": "Comparação com o mercado" });
    const pvp = im.p_vp_mercado;
    if (pvp == null) {
      bloco.append(h("p", { class: "ficha-suave" }, "Sem mediana de referência para comparar este imóvel."));
    } else {
      const pos = (Math.min(1.6, Math.max(0.6, pvp)) - 0.6) * 100;
      const pct = Math.round(Math.abs(1 - pvp) * 100);
      const sentido = pvp < 1 ? "abaixo" : "acima";
      const nivel = NIVEIS_REF[im.nivel_ref] ?? im.nivel_ref;
      bloco.append(
        h("div", { class: "pvp-barra", role: "img", "aria-label": `P/VP de mercado ${decimal1.format(pvp)}` },
          h("span", { class: "pvp-marca", style: `left:${pos}%;background:${corPvp(pvp)}` })),
        h("div", { class: "pvp-rotulos", "aria-hidden": "true" },
          h("span", {}, "abaixo"), h("span", {}, "na média"), h("span", {}, "acima")),
        h("p", { class: "ficha-frase" },
          pct === 0 ? "Na mediana de referência" : `${pct}% ${sentido} da mediana de referência`,
          ` (${nivel}; ${moeda.format(im.ref_m2)}/m²).`),
      );
    }
    if (im.segmento === "caixa") {
      const linhas = h("dl", { class: "ficha-grade ficha-grade-pequena" });
      if (im.avaliacao != null) linhas.append(numero("Avaliação", moeda.format(im.avaliacao)));
      if (im.desconto_pct != null) linhas.append(numero("Desconto", `${decimal1.format(im.desconto_pct)}%`));
      if (im.modalidade) linhas.append(numero("Modalidade", im.modalidade));
      bloco.append(linhas);
    }
    return bloco;
  }

  function abas() {
    const defs = [["sol", "Sol", "aba-sol", "A simulação de sol deste imóvel aparece aqui."],
      ["fin", "Financiamento", "aba-fin", "A simulação de financiamento aparece aqui."]];
    const lista = h("div", { class: "abas", role: "tablist", "aria-label": "Análises do imóvel" });
    const paineis = [];
    const botoes = defs.map(([chave, rotulo, idPainel, texto], i) => {
      const b = h("button", {
        type: "button", role: "tab", id: `tab-${chave}`, "aria-controls": idPainel,
        "aria-selected": String(i === 0), tabindex: i === 0 ? "0" : "-1",
      }, rotulo);
      paineis.push(h("div", {
        id: idPainel, class: "aba-painel", role: "tabpanel", "aria-labelledby": `tab-${chave}`, hidden: i !== 0,
      }, h("p", { class: "ficha-suave" }, texto)));
      return b;
    });
    const ativar = (i, foco) => {
      botoes.forEach((b, k) => {
        b.setAttribute("aria-selected", String(k === i));
        b.tabIndex = k === i ? 0 : -1;
        paineis[k].hidden = k !== i;
      });
      if (foco) botoes[i].focus();
    };
    botoes.forEach((b, i) => {
      b.addEventListener("click", () => ativar(i, false));
      b.addEventListener("keydown", (e) => {
        const n = botoes.length;
        const alvo = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
        if (alvo == null) return;
        e.preventDefault();
        ativar(alvo, true);
      });
    });
    lista.append(...botoes);
    return [lista, ...paineis];
  }

  function desenharFicha(im) {
    const fonte = im.segmento === "caixa" ? "Caixa" : im.fonte;
    corpoFicha.replaceChildren(
      h("h3", { class: "ficha-titulo" }, im.titulo),
      h("p", { class: "ficha-sub" }, `${im.tipo[0].toUpperCase()}${im.tipo.slice(1)} · ${localizacaoTexto(im)}`),
      h("p", { class: "ficha-selos" },
        h("span", { class: "selo" }, fonte),
        h("span", { class: `selo${im.precisao_geo === "rua" ? "" : " selo-aprox"}` }, PRECISAO[im.precisao_geo] ?? "")),
      h("dl", { class: "ficha-grade" },
        numero("Preço", moeda.format(im.preco)),
        numero("Área", im.area_m2 != null ? `${decimal1.format(im.area_m2)} m²` : "—"),
        numero("Preço/m²", im.preco_m2 != null ? moeda.format(im.preco_m2) : "—"),
        numero("Quartos", im.quartos ?? "—"),
        numero("Banheiros", im.banheiros ?? "—"),
        numero("Vagas", im.vagas ?? "—")),
      blocoValuation(im),
      urlSegura(im.url)
        ? h("a", { class: "ficha-link", href: im.url, target: "_blank", rel: "noopener" }, "Ver anúncio original ↗")
        : null,
      ...abas(),
    );
    corpoFicha.scrollTop = 0;
  }

  function mostrar(im) {
    if (!im) {
      fichaEl.hidden = true;
      definirGaveta(fichaEl, false);
      return;
    }
    desenharFicha(im);
    fichaEl.hidden = false;
    definirGaveta(fichaEl, true);
    obterMapa()?.voarPara(im);
  }

  ouvir("selecao", mostrar);
  // A escala de P/VP muda com o tema: histograma e marca da ficha são repintados.
  ouvir("tema", () => {
    desenharHistograma(estado.filtrados);
    const marca = corpoFicha.querySelector(".pvp-marca");
    if (marca && estado.selecionado) marca.style.background = corPvp(estado.selecionado.p_vp_mercado);
  });
  document.addEventListener("keydown", (e) => {
    if (ehEscLivre(e) && !fichaEl.hidden) emitir("selecao", null);
  });

  return { limpar, mostrar };
}
