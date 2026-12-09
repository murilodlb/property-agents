// Seção "Quanto custou construir este dashboard": destaques, modelos, as duas composições (tokens
// e custo por categoria), nota de método e a tabela completa. Lê data/custo.json, gerado por
// tools/track_usage.py. Cores e texturas por modelo vêm de tokens CSS (--modelo-*), então a troca
// de tema não precisa de JS.
import { h, reduzMovimento } from "./dom.js";
import {
  CATEGORIAS,
  composicao,
  familiaModelo,
  formatarCompacto,
  formatarDia,
  formatarDuracao,
  formatarFracao,
  formatarInstante,
  formatarPeriodo,
  formatarPreco,
  formatarTokens,
  formatarUSD,
  formatarUSD4,
  nomeModelo,
  ordenarModelos,
  resumoModelos,
} from "./custo-calc.js";

const amostra = (familia) => h("span", { class: "custo-amostra", "data-familia": familia, "aria-hidden": "true" });

function criarDestaques(dados) {
  const t = dados.totais;
  const numero = (rotulo, valor, detalhe, titulo) => h("div", { class: "custo-numero" },
    h("dt", {}, rotulo),
    h("dd", { title: titulo }, h("span", { class: "custo-numero-valor" }, valor),
      detalhe ? h("span", { class: "custo-numero-detalhe" }, detalhe) : null));
  return h("div", { class: "custo-destaques" },
    h("div", { class: "custo-total" },
      h("p", { class: "custo-total-rotulo" }, "Custo estimado"),
      h("p", { class: "custo-total-valor" }, formatarUSD(t.custo.total)),
      h("p", { class: "custo-total-nota" },
        `a preço de tabela da API em ${formatarDia(dados.consultado_em)}`)),
    h("dl", { class: "custo-numeros" },
      numero("Tokens", formatarCompacto(t.tokens), formatarTokens(t.tokens), `${formatarTokens(t.tokens)} tokens`),
      numero("Requisições ao modelo", formatarTokens(t.requisicoes)),
      numero("Chamadas a subagentes", formatarTokens(dados.chamadas_subagente)),
      numero("Compactações de contexto", formatarTokens(dados.compactacoes)),
      numero("Período", formatarDuracao(dados.periodo), `${formatarPeriodo(dados.periodo)} (horário do RN)`)));
}

function criarModelos(dados) {
  return h("ul", { class: "custo-modelos", "aria-label": "Uso e custo por modelo" },
    ...resumoModelos(dados).map((m) => h("li", { class: "custo-modelo", "data-familia": m.familia },
      h("p", { class: "custo-modelo-nome" }, amostra(m.familia), m.nome),
      h("p", { class: "custo-modelo-custo" }, m.custo == null ? "sem preço" : formatarUSD(m.custoExibido)),
      h("p", { class: "custo-modelo-detalhe" },
        m.custo == null ? "fora do total" : `${formatarFracao(m.fracaoCusto)} do custo`,
        h("br"),
        `${formatarCompacto(m.tokens)} tokens · ${formatarTokens(m.requisicoes)} requisições`))));
}

function criarComposicao(dados, medida) {
  const linhas = composicao(dados, medida);
  const fmt = medida === "tokens" ? formatarCompacto : formatarUSD;
  const fmtExato = medida === "tokens" ? (v) => `${formatarTokens(v)} tokens` : formatarUSD4;
  const titulo = medida === "tokens" ? "Tokens por categoria" : "Custo por categoria";
  const maior = linhas.reduce((a, b) => (b.total > a.total ? b : a));
  const resumo = `${maior.rotulo}: ${formatarFracao(maior.fracao)} ${medida === "tokens" ? "dos tokens" : "do custo"}`;
  return h("figure", { class: "custo-figura" },
    h("figcaption", {}, h("span", { class: "custo-figura-titulo" }, titulo),
      h("span", { class: "custo-figura-resumo" }, resumo)),
    h("ul", { class: "custo-barras" }, ...linhas.map((l) => h("li", { class: "custo-barra" },
      h("span", { class: "custo-barra-rotulo" }, l.rotulo),
      h("span", { class: "custo-trilho", "aria-hidden": "true" },
        ...l.partes.filter((p) => p.valor > 0).map((p) => h("span", {
          class: "custo-segmento",
          "data-familia": p.familia,
          style: `--largura: ${(p.largura * 100).toFixed(3)}%`,
          title: `${nomeModelo(p.modelo)} · ${l.rotulo}: ${fmtExato(p.valor)}`,
        }))),
      h("span", { class: "custo-barra-valor" }, h("strong", {}, fmt(l.total)), ` ${formatarFracao(l.fracao)}`)))));
}

function criarLegenda(dados) {
  return h("ul", { class: "custo-legenda", "aria-label": "Legenda" },
    ...ordenarModelos(dados.por_modelo).map((id) => h("li", {}, amostra(familiaModelo(id)), nomeModelo(id))));
}

function criarMetodo(dados) {
  return h("div", { class: "custo-metodo" },
    h("p", {},
      h("strong", {}, "Como ler. "),
      "O valor é uma estimativa a preço de tabela da API, com os preços consultados em ",
      formatarDia(dados.consultado_em), " na ",
      h("a", { href: dados.fonte, rel: "noopener" }, "página oficial de preços da Anthropic"),
      ". Não considera assinatura, descontos ou outro contrato sob o qual o trabalho possa ter sido feito, "
        + "nem ferramentas de servidor, como buscas na web. Cada requisição paga a sua faixa de preço; "
        + "a escrita de cache de 5 min e a de 1 h têm preços próprios. "
        + "Os valores por modelo são arredondados de modo que os centavos somem o total."),
    h("p", {},
      `Retrato de ${formatarInstante(dados.gerado_em)}`
        + ` (horário do RN), a partir de ${formatarTokens(dados.transcricoes)} transcrições do Claude Code; `
        + "o trabalho feito depois disso não está incluído. Para atualizar: ",
      h("code", {}, "uv run python tools/track_usage.py"), "."),
    dados.modelos_sem_preco.length
      ? h("p", {}, `Sem preço na tabela (fora do total): ${dados.modelos_sem_preco.map(nomeModelo).join(", ")}.`)
      : null);
}

function tabela(legenda, colunas, linhas, rodape) {
  const cabeca = h("tr", {}, ...colunas.map((c, i) => h("th", { scope: "col", class: i ? "num" : null }, c)));
  const linha = ([rotulo, ...valores]) => h("tr", {},
    h("th", { scope: "row" }, rotulo), ...valores.map((v) => h("td", { class: "num" }, v)));
  return h("div", { class: "custo-tabela-caixa", tabindex: "0", role: "region", "aria-label": legenda },
    h("table", { class: "custo-tabela" },
      h("caption", {}, legenda),
      h("thead", {}, cabeca),
      h("tbody", {}, ...linhas.map(linha)),
      rodape ? h("tfoot", {}, linha(rodape)) : null));
}

function criarTabelas(dados) {
  const ids = ordenarModelos(dados.por_modelo);
  const rotulos = CATEGORIAS.map((c) => c.rotulo);
  const t = dados.totais;
  const chavesCusto = [...CATEGORIAS.map((c) => c.id), "total"];
  const tokens = tabela("Tokens por modelo e categoria",
    ["Modelo", "Requisições", ...rotulos, "Total"],
    ids.map((id) => {
      const m = dados.por_modelo[id];
      return [nomeModelo(id), formatarTokens(m.requisicoes), ...CATEGORIAS.map((c) => formatarTokens(m[c.id])),
        formatarTokens(m.tokens)];
    }),
    ["Total", formatarTokens(t.requisicoes), ...CATEGORIAS.map((c) => formatarTokens(t[c.id])), formatarTokens(t.tokens)]);
  const custos = tabela("Custo estimado por modelo e categoria (US$, quatro casas)",
    ["Modelo", ...rotulos, "Total"],
    ids.map((id) => {
      const c = dados.por_modelo[id].custo;
      return [nomeModelo(id), ...chavesCusto.map((k) => (c ? formatarUSD4(c[k]) : "sem preço"))];
    }),
    ["Total", ...chavesCusto.map((k) => formatarUSD4(t.custo[k]))]);
  const linhasPreco = [];
  for (const [id, p] of Object.entries(dados.precos)) {
    linhasPreco.push([nomeModelo(id), ...CATEGORIAS.map((c) => formatarPreco(p[c.id]))]);
    if (p.faixa_longa) {
      linhasPreco.push([`${nomeModelo(id)} (prompt acima de ${formatarTokens(p.faixa_longa.prompt_acima_de)} tokens)`,
        ...CATEGORIAS.map((c) => formatarPreco(p.faixa_longa[c.id]))]);
    }
  }
  const precos = tabela(`Preços usados (US$ por milhão de tokens, consultados em ${formatarDia(dados.consultado_em)})`,
    ["Modelo", ...rotulos], linhasPreco);
  return h("details", { class: "custo-detalhes" },
    h("summary", {}, "Todos os números: tokens, custo e preços usados"),
    tokens, custos, precos,
    h("p", { class: "custo-tabela-nota" },
      "Requisições sem o detalhe da escrita de cache (contadas como 5 min): "
        + `${formatarTokens(t.requisicoes_cache_sem_detalhe)}. `
        + `Requisições na faixa de prompt longo: ${formatarTokens(t.requisicoes_faixa_longa)}. `
        + "Nos destaques, os custos por modelo foram arredondados ao centavo de modo a somar o total."));
}

/**
 * Monta a seção em `container` (#custo-corpo) a partir de data/custo.json. Não precisa de
 * dependências de main.js: cores e texturas são tokens CSS e acompanham o tema sozinhas.
 */
export function criarCusto(container, dados) {
  container.replaceChildren(
    criarDestaques(dados),
    criarModelos(dados),
    criarLegenda(dados),
    h("div", { class: "custo-composicoes" },
      criarComposicao(dados, "tokens"),
      criarComposicao(dados, "custo")),
    criarMetodo(dados),
    criarTabelas(dados),
  );
  animarBarras(container);
}

/** As barras crescem uma vez quando a seção entra na tela (nunca com movimento reduzido). */
function animarBarras(container) {
  if (reduzMovimento() || typeof IntersectionObserver !== "function") return;
  container.classList.add("custo-animar");
  const observador = new IntersectionObserver((entradas) => {
    if (!entradas.some((e) => e.isIntersecting)) return;
    container.classList.add("custo-visivel");
    observador.disconnect();
  }, { threshold: 0.2 });
  observador.observe(container.querySelector(".custo-composicoes"));
}

/** Mensagem discreta no lugar da seção quando custo.json não carrega. */
export function mostrarErroCusto(container) {
  container.replaceChildren(h("p", { class: "custo-erro", role: "status" },
    "Não foi possível carregar os números de custo do desenvolvimento."));
}
