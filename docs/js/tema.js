// Tema claro/escuro: funções puras (testadas em Node) e a ligação com o DOM. Nada aqui toca
// `document`/`window` no escopo de topo.
//
// O script inline do <head> de index.html repete a regra de `temaInicial` (precisa rodar antes
// do CSS pintar, sem esperar módulos); se ela mudar aqui, mude lá também.

/** Chave do localStorage com a escolha manual do usuário ("claro" | "escuro"). */
export const CHAVE_TEMA = "imoveis-rn-tema";
const TEMAS = ["claro", "escuro"];
const CONSULTA_ESCURO = "(prefers-color-scheme: dark)";
const ROTULO = { claro: "Mudar para o tema escuro", escuro: "Mudar para o tema claro" };

/** Tema da primeira pintura: a escolha salva, se válida; senão, o do sistema. */
export function temaInicial(salvo, sistemaEscuro) {
  if (TEMAS.includes(salvo)) return salvo;
  return sistemaEscuro ? "escuro" : "claro";
}

/** O outro tema. */
export function proximoTema(atual) {
  return atual === "claro" ? "escuro" : "claro";
}

/** "#rgb", "#rrggbb", "rgb(r, g, b)" ou "rgba(r, g, b, a)" → [r, g, b, a]. */
export function paraRgba(cor) {
  const c = cor.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const d = hex[1].length === 3 ? [...hex[1]].map((x) => x + x) : hex[1].match(/../g);
    return [...d.map((x) => parseInt(x, 16)), 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (fn) {
    const [r, g, b, a = 1] = fn[1].split(",").map(Number);
    if ([r, g, b, a].every(Number.isFinite)) return [r, g, b, a];
  }
  throw new Error(`Cor não reconhecida: ${cor}`);
}

/** [r, g, b] de `cor` composta (alfa) sobre `fundo` opaco. */
export function sobrepor(cor, fundo) {
  const [r, g, b, a] = paraRgba(cor);
  const base = paraRgba(fundo);
  return [r, g, b].map((x, i) => x * a + base[i] * (1 - a));
}

/** Luminância relativa da WCAG 2 para [r, g, b] em 0–255. */
function luminancia(rgb) {
  const [r, g, b] = rgb.map((x) => {
    const s = x / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Razão de contraste WCAG (1 a 21) entre duas cores. Cores translúcidas são antes compostas
 * sobre `fundo` (opaco; padrão branco).
 */
export function contraste(a, b, fundo = "#ffffff") {
  const [la, lb] = [a, b].map((c) => luminancia(sobrepor(c, fundo)));
  const razao = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  return Math.round(razao * 1000) / 1000;
}

/** Tema aplicado na página agora ("claro" | "escuro"). */
export function temaAtual() {
  return document.documentElement.dataset.theme === "claro" ? "claro" : "escuro";
}

/** Valor atual de um token CSS (custom property) do tema ativo. */
export function token(nome) {
  return getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
}

function lerSalvo() {
  try {
    return localStorage.getItem(CHAVE_TEMA);
  } catch {
    return null;
  }
}

function salvar(t) {
  try {
    localStorage.setItem(CHAVE_TEMA, t);
  } catch {
    // Navegação privada ou armazenamento bloqueado: o tema vale só até recarregar.
  }
}

/**
 * Liga o botão de tema (`botaoEl`) e o acompanhamento do sistema. Cada troca aplica
 * `data-theme` em <html> e emite "tema" ("claro" | "escuro") no barramento de main.js.
 */
export function criarTema({ botaoEl, emitir }) {
  const sistema = window.matchMedia(CONSULTA_ESCURO);
  let manual = TEMAS.includes(lerSalvo());

  function aplicar(t) {
    const raiz = document.documentElement;
    raiz.dataset.theme = t;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", t === "claro" ? "light" : "dark");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", token("--fundo"));
    if (botaoEl) {
      botaoEl.setAttribute("aria-label", ROTULO[t]);
      botaoEl.title = ROTULO[t];
    }
  }

  function trocar(t) {
    if (t === temaAtual()) return;
    aplicar(t);
    emitir("tema", t);
  }

  aplicar(temaInicial(lerSalvo(), sistema.matches));
  sistema.addEventListener("change", (e) => {
    if (!manual) trocar(e.matches ? "escuro" : "claro");
  });
  botaoEl?.addEventListener("click", () => {
    const novo = proximoTema(temaAtual());
    manual = true;
    salvar(novo);
    trocar(novo);
  });

  return { atual: temaAtual };
}
