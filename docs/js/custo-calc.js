// Custo de desenvolvimento: formatação pt-BR e preparação das séries (funções puras, testadas em
// Node). Nenhum número mora aqui: tudo vem de data/custo.json.

/** Categorias de tokens na ordem de exibição, com o rótulo da interface. */
export const CATEGORIAS = [
  { id: "entrada", rotulo: "Entrada" },
  { id: "cache_escrita_5m", rotulo: "Escrita de cache · 5 min" },
  { id: "cache_escrita_1h", rotulo: "Escrita de cache · 1 h" },
  { id: "cache_leitura", rotulo: "Leitura de cache" },
  { id: "saida", rotulo: "Saída" },
];

// Ordem fixa das famílias (a cor e a textura seguem a família, nunca a posição no ranking).
const FAMILIAS = ["fable", "opus", "sonnet", "haiku"];

const inteiro = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const compacto = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const dolar = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });
const dolar4 = new Intl.NumberFormat("pt-BR", {
  style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4,
});
const porcento = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const precoMTok = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

// O Intl separa "US$" do número com espaço inseparável; aqui ele vira espaço comum, que quebra
// igual a qualquer texto e é o que leitores de tela e testes esperam.
const espacos = (s) => s.replace(/ /g, " ");

/** Tokens com separador de milhar: "192.768.019". */
export const formatarTokens = (n) => inteiro.format(n);

/** Forma compacta para destaques: "192,8 mi", "1,1 mil". */
export const formatarCompacto = (n) => espacos(compacto.format(n));

/** Dólares com duas casas: "US$ 1.234,56". */
export const formatarUSD = (v) => espacos(dolar.format(v));

/** Dólares com quatro casas, para a tabela completa: "US$ 24,7301". */
export const formatarUSD4 = (v) => espacos(dolar4.format(v));

/** Fração (0–1) como porcentagem: "41,5%"; acima de zero e abaixo de 0,1%, "< 0,1%". */
export function formatarFracao(f) {
  if (f > 0 && f < 0.0005) return `< ${espacos(porcento.format(0.001))}`;
  return espacos(porcento.format(f));
}

/** Preço por milhão de tokens: "0,20", "0,125", "40,00". */
export const formatarPreco = (v) => precoMTok.format(v);

/** Família do modelo ("opus", "haiku"…) a partir do id; "outro" quando desconhecida. */
export function familiaModelo(id) {
  const fam = /^claude-([a-z]+)-/.exec(id)?.[1];
  return FAMILIAS.includes(fam) ? fam : "outro";
}

/** Nome legível: "claude-opus-5-5" → "Opus 5.5"; ids fora do padrão voltam como estão. */
export function nomeModelo(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
}

/** Ids de `por_modelo` na ordem fixa das famílias (Fable, Opus, Sonnet, Haiku, outros). */
export function ordenarModelos(porModelo) {
  const pos = (id) => {
    const i = FAMILIAS.indexOf(familiaModelo(id));
    return i < 0 ? FAMILIAS.length : i;
  };
  return Object.keys(porModelo).sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
}

/** Valor de uma categoria de um modelo na medida pedida ("tokens" ou "custo"); custo nulo vale 0. */
function valorDe(m, medida, categoria) {
  if (medida === "tokens") return m[categoria] ?? 0;
  return m.custo?.[categoria] ?? 0;
}

/**
 * Composição por categoria numa medida ("tokens" | "custo"): uma linha por categoria, com o
 * total, a fração do total geral, a largura relativa à maior linha e as partes por modelo.
 */
export function composicao(dados, medida) {
  const ids = ordenarModelos(dados.por_modelo);
  const linhas = CATEGORIAS.map(({ id, rotulo }) => {
    const partes = ids.map((modelo) => ({
      modelo,
      familia: familiaModelo(modelo),
      valor: valorDe(dados.por_modelo[modelo], medida, id),
    }));
    return { categoria: id, rotulo, total: partes.reduce((s, p) => s + p.valor, 0), partes };
  });
  const geral = linhas.reduce((s, l) => s + l.total, 0);
  const maior = Math.max(0, ...linhas.map((l) => l.total));
  for (const l of linhas) {
    l.fracao = geral ? l.total / geral : 0;
    l.largura = maior ? l.total / maior : 0;
    for (const p of l.partes) p.largura = maior ? p.valor / maior : 0;
  }
  return linhas;
}

/**
 * Arredonda `valores` ao centavo de modo que a soma bata com `total` arredondado (maiores
 * restos): os custos por modelo exibidos com duas casas somam exatamente o total exibido.
 */
export function centavosQueSomam(valores, total) {
  const alvo = Math.round(total * 100);
  const base = valores.map((v) => Math.floor(v * 100 + 1e-9));
  let falta = alvo - base.reduce((s, c) => s + c, 0);
  const ordem = valores.map((v, i) => [v * 100 - base[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; falta > 0 && k < ordem.length; k += 1, falta -= 1) base[ordem[k][1]] += 1;
  return base.map((c) => c / 100);
}

/** Resumo por modelo, na ordem fixa: requisições, tokens, custo (null sem preço) e frações. */
export function resumoModelos(dados) {
  const ids = ordenarModelos(dados.por_modelo);
  const comPreco = ids.filter((id) => dados.por_modelo[id].custo);
  const exibidos = centavosQueSomam(
    comPreco.map((id) => dados.por_modelo[id].custo.total), dados.totais.custo.total);
  const custoExibido = new Map(comPreco.map((id, i) => [id, exibidos[i]]));
  return ids.map((id) => {
    const m = dados.por_modelo[id];
    return {
      id,
      nome: nomeModelo(id),
      familia: familiaModelo(id),
      requisicoes: m.requisicoes,
      tokens: m.tokens,
      custo: m.custo ? m.custo.total : null,
      custoExibido: custoExibido.get(id) ?? null,
      fracaoTokens: dados.totais.tokens ? m.tokens / dados.totais.tokens : 0,
      fracaoCusto: m.custo && dados.totais.custo.total ? m.custo.total / dados.totais.custo.total : 0,
    };
  });
}

const DATA_RN = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Etc/GMT+3",
});
const HORA_RN = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit", minute: "2-digit", timeZone: "Etc/GMT+3",
});

const DIA = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Dia de calendário "AAAA-MM-DD" por extenso curto: "9 de dez. de 2026". */
export const formatarDia = (dia) => DIA.format(new Date(`${dia}T00:00:00Z`));

/** Instante ISO no horário do RN (UTC−3): "9 de dez. de 2026, 18:34". */
export function formatarInstante(iso) {
  const d = new Date(iso);
  return `${DATA_RN.format(d)}, ${HORA_RN.format(d)}`;
}

/**
 * Período no horário do RN (UTC−3): "9 de dez. de 2026, 15:11 às 18:34" num mesmo dia;
 * "7 de dez. de 2026, 10:00 a 9 de dez. de 2026, 18:34" em dias diferentes.
 */
export function formatarPeriodo(periodo) {
  if (!periodo) return "—";
  const [ini, fim] = [new Date(periodo.inicio), new Date(periodo.fim)];
  const [dIni, dFim] = [DATA_RN.format(ini), DATA_RN.format(fim)];
  if (dIni === dFim) return `${dIni}, ${HORA_RN.format(ini)} às ${HORA_RN.format(fim)}`;
  return `${dIni}, ${HORA_RN.format(ini)} a ${dFim}, ${HORA_RN.format(fim)}`;
}

/** Duração legível do período: "3 h 23 min", "45 min", "2 dias e 4 h". */
export function formatarDuracao(periodo) {
  if (!periodo) return "";
  const min = Math.round((Date.parse(periodo.fim) - Date.parse(periodo.inicio)) / 60000);
  const dias = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (dias) return `${dias} ${dias === 1 ? "dia" : "dias"}${h ? ` e ${h} h` : ""}`;
  if (h) return `${h} h${m ? ` ${m} min` : ""}`;
  return `${m} min`;
}
