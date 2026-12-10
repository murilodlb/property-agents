// Pequenos utilitários de DOM compartilhados. Nada aqui toca `document`/`window` no escopo de
// topo: os módulos que importam este arquivo continuam importáveis em Node (testes).

const CONSULTA_MOVIMENTO = "(prefers-reduced-motion: reduce)";

/** Cria um elemento: `h("button", { class: "x", onclick, texto }, "texto", filho)`. */
export function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "texto") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...filhos.filter((f) => f != null));
  return el;
}

/** true quando o sistema pede menos movimento (`prefers-reduced-motion: reduce`). */
export function reduzMovimento() {
  return window.matchMedia(CONSULTA_MOVIMENTO).matches;
}

/** Chama `fn` sempre que a preferência de movimento do sistema mudar. */
export function aoMudarMovimento(fn) {
  window.matchMedia(CONSULTA_MOVIMENTO).addEventListener("change", fn);
}

/** Esc "livre": não tratado por outro controle nem vindo de um `<select>` (que fecha a lista). */
export function ehEscLivre(e) {
  return e.key === "Escape" && !e.defaultPrevented && e.target?.tagName !== "SELECT";
}

/** Abre ou recolhe uma gaveta: a classe `aberta` e o `aria-expanded` da alça andam juntos. */
export function definirGaveta(gaveta, aberta) {
  gaveta.classList.toggle("aberta", aberta);
  gaveta.querySelector(".alca")?.setAttribute("aria-expanded", String(aberta));
}
