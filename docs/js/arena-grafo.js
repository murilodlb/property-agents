// Grafo SVG de uma arquitetura: nós, arestas, pulso da mensagem e nós ativos.
// Não tem relógio próprio: `desenhar` recebe o estado do replay a cada quadro.
import {
  VIEWBOX, ancoraDoRotulo, arestasDoSistema, arestasPercorridas, categoriaDoPasso, chaveAresta, linhasDoNo,
  nomeDoNo, pontaDaSeta, pontoNaAresta, posicoesNos, trechoVisivel,
} from "./arena-calc.js";

const NS = "http://www.w3.org/2000/svg";
const CATEGORIAS = ["neutro", "arquitetura", "ferramenta", "aprovado", "reprovado"];
const MAX_ROTULO = 24;
const TAMANHO_SETA = 9;

function s(tag, attrs = {}, ...filhos) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...filhos);
  return el;
}

const suavizar = (p) => p * p * (3 - 2 * p);
const encurtar = (texto) => (texto.length > MAX_ROTULO ? `${texto.slice(0, MAX_ROTULO - 1)}…` : texto);

function trocarCategoria(el, categoria) {
  for (const c of CATEGORIAS) el.classList.toggle(`cat-${c}`, c === categoria);
}

/**
 * Cria o grafo de `sistema` com as arestas de todas as `execucoes` dele.
 * Devolve `{ svg, desenhar(execucao, estado, semMovimento) }`.
 */
export function criarGrafo(sistema, execucoes) {
  const pos = posicoesNos(sistema.nos);
  const { largura: W, altura: H } = VIEWBOX;
  const svg = s("svg", {
    viewBox: `0 0 ${W} ${H}`, class: "grafo", role: "img",
    "aria-label": `Grafo de ${sistema.nome}: ${sistema.nos.map(nomeDoNo).join(", ")}`,
  });

  const linhas = new Map();
  const grupoArestas = s("g", { class: "grafo-arestas" });
  for (const [a, b] of arestasDoSistema(execucoes)) {
    if (!pos[a] || !pos[b]) continue;
    const linha = s("line", { x1: pos[a].x, y1: pos[a].y, x2: pos[b].x, y2: pos[b].y, class: "aresta" });
    linhas.set(chaveAresta(a, b), linha);
    grupoArestas.append(linha);
  }
  const atual = s("line", { class: "aresta-atual" });

  const nos = new Map();
  const grupoNos = s("g", { class: "grafo-nos" });
  for (const no of sistema.nos) {
    const c = pos[no];
    const tipo = no === "usuario" || no === "mcp" ? "no-externo" : "no-agente";
    const textos = linhasDoNo(no);
    const g = s("g", { class: `no ${tipo}`, "data-no": no },
      s("rect", { x: c.x - c.largura / 2, y: c.y - c.altura / 2, width: c.largura, height: c.altura, rx: 8 }),
      ...textos.map((t, i) => s("text", {
        x: c.x, y: c.y + (i - (textos.length - 1) / 2) * 12 + 4, "text-anchor": "middle",
      }, t)));
    nos.set(no, g);
    grupoNos.append(g);
  }

  const pulso = s("circle", { r: 6, class: "pulso" });
  // Sem animação o pulso não anda: a ponta de seta na aresta atual diz de quem para quem.
  const seta = s("polygon", { class: "seta" });
  const rotulo = s("text", { class: "pulso-rotulo" });
  svg.append(grupoArestas, atual, grupoNos, seta, pulso, rotulo);

  let ultimo = { execucao: null, indice: -1, concluido: null };

  /** Atualiza o grafo para `estado` ({indice, progresso, concluido}) de `execucao`. */
  function desenhar(execucao, estado, semMovimento) {
    const { indice, progresso, concluido } = estado;
    const passo = execucao.passos[indice];
    const de = pos[passo.de];
    const para = pos[passo.para];
    const categoria = categoriaDoPasso(passo);
    const temAresta = de && para && passo.de !== passo.para;

    const mudouPasso = ultimo.execucao !== execucao || ultimo.indice !== indice || ultimo.concluido !== concluido;
    if (mudouPasso) {
      const percorridas = arestasPercorridas(execucao.passos, concluido ? execucao.passos.length : indice);
      for (const [chave, linha] of linhas) linha.classList.toggle("percorrida", percorridas.has(chave));
      for (const [no, g] of nos) g.classList.toggle("ativo", no === passo.de || no === passo.para);
      atual.style.display = temAresta && !concluido ? "" : "none";
      if (temAresta) {
        atual.setAttribute("x1", de.x);
        atual.setAttribute("y1", de.y);
        atual.setAttribute("x2", para.x);
        atual.setAttribute("y2", para.y);
        seta.setAttribute("points", pontaDaSeta(de, para, TAMANHO_SETA).map((p) => p.join(",")).join(" "));
      }
      trocarCategoria(atual, categoria);
      trocarCategoria(pulso, categoria);
      trocarCategoria(seta, categoria);
      ultimo = { execucao, indice, concluido };
    }

    const mostrarPulso = !semMovimento && !concluido && de && para;
    pulso.style.display = mostrarPulso ? "" : "none";
    seta.style.display = semMovimento && temAresta && !concluido ? "" : "none";
    rotulo.style.display = concluido || !de ? "none" : "";
    if (!de || !para) return;
    if (passo.de === passo.para) {
      // Laço: o pulso fica sobre a borda superior do próprio nó.
      pulso.setAttribute("cx", de.x);
      pulso.setAttribute("cy", de.y - de.altura / 2);
      rotulo.setAttribute("x", de.x + de.largura / 2 + 4);
      rotulo.setAttribute("y", de.y - de.altura / 2);
      rotulo.setAttribute("text-anchor", "start");
    } else {
      // O pulso percorre só o trecho visível, da borda de uma caixa à borda da outra.
      const { inicio, fim } = trechoVisivel(de, para);
      const p = pontoNaAresta(de, para, inicio + (fim - inicio) * suavizar(progresso));
      pulso.setAttribute("cx", p.x);
      pulso.setAttribute("cy", p.y);
      const r = ancoraDoRotulo(de, para, semMovimento ? 0.5 : suavizar(progresso));
      rotulo.setAttribute("x", r.x);
      rotulo.setAttribute("y", r.y);
      rotulo.setAttribute("text-anchor", r.ancora);
    }
    if (mudouPasso) rotulo.textContent = encurtar(passo.rotulo);
  }

  return { svg, desenhar };
}
