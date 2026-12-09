// Placar ao vivo do palco: uma raia por arquitetura na mesma escala de tempo (a mais lenta
// define o comprimento), com chegada marcada, e os contadores de tempo, chamadas ao modelo,
// ferramentas e tokens. Só escreve no DOM o que mudou; a raia anda por transform.
import { ordemDeChegada, placarEm } from "./arena-palco-calc.js";
import { corArq, formatarSegundos } from "./arena-calc.js";
import { NOMES_VEREDITO } from "./arena-baloes.js";
import { h } from "./dom.js";

const inteiro = new Intl.NumberFormat("pt-BR");

/** Cria o placar dos `sistemas`. Devolve { el, definir(pergunta), desenhar(t) }. */
export function criarPlacar(sistemas) {
  const linhas = sistemas.map((s) => {
    const valores = {};
    const numero = (chave, rotulo) => {
      valores[chave] = h("dd", {});
      return h("div", { class: `placar-num num-${chave}` }, h("dt", {}, rotulo), valores[chave]);
    };
    const preenchido = h("span", { class: "placar-preenchido" });
    const cabeca = h("span", { class: "placar-cabeca-trilho" }, h("span", { class: "placar-cabeca" }));
    const meta = h("span", { class: "placar-meta" });
    const chegada = h("span", { class: "placar-chegada", hidden: true });
    const el = h("div", { class: "placar-linha", style: `--cor-arq: var(${corArq(s.id)})` },
      h("span", { class: "placar-nome" }, s.nome),
      h("div", { class: "placar-pista", "aria-hidden": "true" }, h("span", { class: "placar-trilho" }, preenchido, cabeca), meta),
      h("dl", { class: "placar-numeros" },
        numero("tempo", "Tempo"), numero("modelo", "Modelo"), numero("ferramentas", "Ferramentas"), numero("tokens", "Tokens")),
      chegada);
    return { id: s.id, el, valores, preenchido, cabeca, meta, chegada, ultimo: {} };
  });
  const rotulos = h("div", { class: "placar-rotulos", "aria-hidden": "true" },
    h("span", {}), h("span", {}, "Tempo"), h("span", {}, "Mod."), h("span", {}, "Ferr."), h("span", {}, "Tokens"));
  const el = h("div", { class: "placar", role: "group", "aria-label": "Placar ao vivo" }, rotulos, ...linhas.map((l) => l.el));

  let execucoes = null;
  let duracaoMax = 1;
  let ordem = {};

  /** Troca a pergunta: escala comum e marcas de chegada. */
  function definir(pergunta) {
    execucoes = Object.fromEntries(sistemas.map((s) => [s.id, pergunta.execucoes[s.id]]));
    duracaoMax = Math.max(...Object.values(execucoes).map((e) => e.latencia));
    ordem = ordemDeChegada(execucoes);
    for (const l of linhas) {
      const e = execucoes[l.id];
      l.meta.style.left = `${(e.latencia / duracaoMax) * 100}%`;
      l.meta.title = `Chega em ${formatarSegundos(e.latencia)}`;
      l.chegada.className = `placar-chegada veredito-${e.veredito}`;
      l.chegada.textContent = `${ordem[l.id]}º · ${NOMES_VEREDITO[e.veredito] ?? e.veredito}`;
      l.ultimo = {};
    }
  }

  /** Mostra o placar no instante t. */
  function desenhar(t) {
    for (const l of linhas) {
      const p = placarEm(execucoes[l.id], t, duracaoMax);
      const textos = {
        tempo: formatarSegundos(p.tempo),
        modelo: inteiro.format(p.modelo),
        ferramentas: inteiro.format(p.ferramentas),
        tokens: inteiro.format(p.tokens),
      };
      for (const [chave, texto] of Object.entries(textos)) {
        if (l.ultimo[chave] === texto) continue;
        l.valores[chave].textContent = texto;
        l.ultimo[chave] = texto;
      }
      const escala = `scaleX(${p.fracao.toFixed(4)})`;
      if (l.ultimo.escala !== escala) {
        l.preenchido.style.transform = escala;
        l.cabeca.style.transform = `translateX(${(p.fracao * 100).toFixed(2)}%)`;
        l.ultimo.escala = escala;
      }
      if (l.ultimo.chegou !== p.chegou) {
        l.el.classList.toggle("chegou", p.chegou);
        l.chegada.hidden = !p.chegou;
        l.ultimo.chegou = p.chegou;
      }
    }
  }

  return { el, definir, desenhar };
}
