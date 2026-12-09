// Abaixo do palco: por arquitetura, o registro textual das mensagens (acompanha o relógio), a
// resposta gravada, a justificativa do juiz e os imóveis citados, que levam ao mapa. É também a
// alternativa textual do palco para leitores de tela.
import { corArq, formatarSegundos, nomeDoNo, rotuloDoPasso } from "./arena-calc.js";
import { estadoEm } from "./replay.js";
import { NOMES_VEREDITO } from "./arena-baloes.js";
import { h, reduzMovimento } from "./dom.js";

function criarColuna(sistema, deps) {
  const status = h("p", { class: "coluna-status" });
  const registro = h("ol", { class: "coluna-registro", "aria-label": `Mensagens de ${sistema.nome}` });
  const final = h("div", { class: "coluna-final", hidden: true });
  const el = h("article", { class: `coluna coluna-${sistema.id}`, style: `--cor-arq: var(${corArq(sistema.id)})` },
    h("h4", { class: "coluna-titulo" }, sistema.nome), status, registro, final);

  let execucao = null;
  let itens = [];
  let ultimo = { indice: -1, concluido: null };

  function definir(pergunta) {
    execucao = pergunta.execucoes[sistema.id];
    itens = execucao.passos.map((p) => {
      const cab = h("span", { class: "registro-cab" },
        `${nomeDoNo(p.de)} → ${nomeDoNo(p.para)} · ${rotuloDoPasso(p)}`);
      let corpo = null;
      if (p.detalhe) {
        corpo = h("details", {}, h("summary", {}, "detalhe"), h("p", { class: "registro-detalhe" }, p.detalhe));
      } else if (p.tipo === "retorno_ferramenta") {
        corpo = h("span", { class: "registro-suave" }, "conteúdo do retorno não gravado");
      }
      return h("li", { hidden: true }, cab, corpo);
    });
    registro.replaceChildren(...itens);
    final.replaceChildren();
    final.hidden = true;
    ultimo = { indice: -1, concluido: null };
  }

  function montarFinal() {
    const resposta = h("p", { class: "final-resposta recolhida" }, execucao.resposta);
    const verTudo = h("button", {
      type: "button", class: "btn btn-sec final-ver", "aria-expanded": "false",
      onclick: () => {
        const recolhida = resposta.classList.toggle("recolhida");
        verTudo.textContent = recolhida ? "ver tudo" : "recolher";
        verTudo.setAttribute("aria-expanded", String(!recolhida));
      },
    }, "ver tudo");
    const citados = execucao.imoveis_citados.map((id) => {
      const im = deps.estado.porId.get(id);
      if (!im || im.lat == null || im.lon == null) return h("span", { class: "citado-texto" }, id);
      return h("button", {
        type: "button", class: "citado-btn", title: `Ver ${id} no mapa`,
        onclick: () => {
          if (document.fullscreenElement) document.exitFullscreen?.();
          document.getElementById("mapa-secao")?.scrollIntoView({ behavior: reduzMovimento() ? "auto" : "smooth" });
          deps.emitir("selecao", im);
        },
      }, id);
    });
    final.replaceChildren(
      h("p", { class: `selo-veredito veredito-${execucao.veredito}` },
        "Veredito do juiz: ", h("strong", {}, NOMES_VEREDITO[execucao.veredito] ?? execucao.veredito)),
      h("p", { class: "final-rotulo" }, "Resposta do agente (como registrada)"),
      resposta, verTudo,
      h("p", { class: "final-justificativa" }, h("span", { class: "final-rotulo" }, "Justificativa: "), execucao.justificativa),
      citados.length ? h("div", { class: "final-citados" }, h("span", { class: "final-rotulo" }, "Imóveis citados: "), ...citados) : null,
    );
    final.hidden = false;
    // Só oferece "ver tudo" quando o texto passa das 6 linhas (com o registro aberto).
    verTudo.hidden = resposta.clientHeight > 0 && resposta.scrollHeight <= resposta.clientHeight + 2;
  }

  function desenhar(t) {
    const est = estadoEm(execucao, t);
    if (est.indice === ultimo.indice && est.concluido === ultimo.concluido) return;
    const visiveis = est.concluido ? itens.length : est.indice + 1;
    itens.forEach((li, i) => {
      li.hidden = i >= visiveis;
      li.classList.toggle("atual", i === est.indice && !est.concluido);
    });
    status.textContent = est.concluido
      ? `Concluído em ${formatarSegundos(execucao.latencia)}`
      : `Passo ${est.indice + 1} de ${itens.length}`;
    el.classList.toggle("concluida", est.concluido);
    const atual = itens[est.indice];
    if (atual && !est.concluido && registro.clientHeight) {
      const fim = atual.offsetTop + atual.offsetHeight;
      if (fim > registro.scrollTop + registro.clientHeight) registro.scrollTop = fim - registro.clientHeight;
      if (atual.offsetTop < registro.scrollTop) registro.scrollTop = atual.offsetTop;
    }
    if (est.concluido && !ultimo.concluido) montarFinal();
    if (!est.concluido) {
      final.hidden = true;
      final.replaceChildren();
    }
    ultimo = { indice: est.indice, concluido: est.concluido };
  }

  return { el, registro, definir, desenhar };
}

/**
 * Registro recolhível abaixo do palco, uma coluna por arquitetura. `deps` = { estado, emitir }
 * de main.js (imóvel citado → mapa). Devolve { el, definir(pergunta), desenhar(t), anunciar(sim) }.
 */
export function criarRegistro(sistemas, deps) {
  const colunas = sistemas.map((s) => criarColuna(s, deps));
  const el = h("details", { class: "palco-registro" },
    h("summary", {}, h("span", { class: "registro-titulo" }, "Registro das mensagens, respostas e vereditos do juiz"),
      h("span", { class: "registro-dica" }, "texto completo, imóveis citados no mapa")),
    h("div", { class: "replay-colunas" }, ...colunas.map((c) => c.el)));
  // Ao abrir, recalcula o "ver tudo" (com o registro fechado não há altura para medir).
  el.addEventListener("toggle", () => {
    if (!el.open) return;
    for (const b of el.querySelectorAll(".final-ver")) {
      const resposta = b.previousElementSibling;
      if (!resposta.classList.contains("recolhida")) continue;
      b.hidden = resposta.scrollHeight <= resposta.clientHeight + 2;
    }
  });
  return {
    el,
    definir: (p) => colunas.forEach((c) => c.definir(p)),
    desenhar: (t) => colunas.forEach((c) => c.desenhar(t)),
    /** Liga (passo a passo) ou desliga (reprodução) o anúncio do registro ao leitor de tela. */
    anunciar: (sim) => colunas.forEach((c) => c.registro.setAttribute("aria-live", sim ? "polite" : "off")),
  };
}
