// Camada de luz do palco (canvas 2D): pistas possíveis, pistas já usadas (mais acesas quanto
// mais usadas), a mensagem do passo atual como partícula com rastro, ondas de chegada e o halo
// dos momentos. Sem estado de tempo: cada quadro é desenhado a partir de t.
//
// Escuro: mistura aditiva ("lighter") e brilho por sprite radial. Claro: o aditivo some no
// papel, então cores sólidas e saturadas, rastro por opacidade e sombra suave na cabeça.
import { curvaDaAresta, pontoNaCurva } from "./arena-palco-geo.js";
import {
  DURACAO_IMPACTO, estiloDaMensagem, impactosEm, usosDasArestas, viagem,
} from "./arena-palco-calc.js";
import { corArq } from "./arena-calc.js";
import { caminhoDaForma, formaVazada } from "./arena-glifos.js";
import { paraRgba, temaAtual, token } from "./tema.js";

const SEGMENTOS_RASTRO = 16;
const COMPRIMENTO_RASTRO = 0.34;
const TAMANHO_SPRITE = 64;
const COR_DO_MOMENTO = { reprovacao: "reprovado", revisao: "reprovado", aprovacao: "aprovado", resposta: "neutro" };

const suave = (x) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/** Cria a camada de luz sobre `canvas`. Devolve { redimensionar, desenhar, atualizarTema }. */
export function criarLuz(canvas) {
  const ctx = canvas.getContext("2d");
  const formas = new Map();
  const sprites = new Map();
  let cores = null;
  let medida = { dpr: 1, escala: 1, dx: 0, dy: 0 };

  function atualizarTema() {
    cores = {
      escuro: temaAtual() === "escuro",
      neutro: token("--texto"),
      ferramenta: token("--destaque"),
      aprovado: token("--veredito-ok"),
      reprovado: token("--veredito-erro"),
      borda: token("--borda-controle"),
      rotulo: token("--texto-suave"),
      campo: token("--campo"),
      arq: new Map(),
    };
    sprites.clear();
  }

  function corDe(categoria, id) {
    if (categoria !== "arquitetura") return cores[categoria];
    if (!cores.arq.has(id)) cores.arq.set(id, token(corArq(id)));
    return cores.arq.get(id);
  }

  const forma = (nome) => {
    if (!formas.has(nome)) formas.set(nome, new Path2D(caminhoDaForma(nome)));
    return formas.get(nome);
  };

  // Brilho radial pré-desenhado por cor: um drawImage por quadro em vez de shadowBlur.
  function sprite(cor) {
    if (sprites.has(cor)) return sprites.get(cor);
    const s = document.createElement("canvas");
    s.width = s.height = TAMANHO_SPRITE;
    const c = s.getContext("2d");
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    const [r, gr, b] = paraRgba(cor);
    g.addColorStop(0, `rgba(${r}, ${gr}, ${b}, 1)`);
    g.addColorStop(0.35, `rgba(${r}, ${gr}, ${b}, 0.45)`);
    g.addColorStop(1, `rgba(${r}, ${gr}, ${b}, 0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, TAMANHO_SPRITE, TAMANHO_SPRITE);
    sprites.set(cor, s);
    return s;
  }

  function brilho(x, y, raio, cor, alfa) {
    const antes = ctx.globalAlpha;
    ctx.globalAlpha = antes * alfa;
    ctx.drawImage(sprite(cor), x - raio, y - raio, raio * 2, raio * 2);
    ctx.globalAlpha = antes;
  }

  /** Ajusta o canvas ao tamanho CSS (px) e ao encaixe do viewBox. */
  function redimensionar(larguraCss, alturaCss, encaixe) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(larguraCss * dpr);
    canvas.height = Math.round(alturaCss * dpr);
    medida = { dpr, ...encaixe };
  }

  function tracarCurva(curva) {
    ctx.beginPath();
    ctx.moveTo(curva.p0.x, curva.p0.y);
    ctx.quadraticCurveTo(curva.c.x, curva.c.y, curva.p2.x, curva.p2.y);
  }

  function desenharForma(nome, x, y, angulo, escala, cor) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(nome === "seta" ? angulo : 0);
    ctx.scale(escala, escala);
    if (formaVazada(nome)) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = cor;
      ctx.stroke(forma(nome));
    } else {
      ctx.fillStyle = cor;
      ctx.fill(forma(nome));
      if (!cores.escuro) {
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = cores.campo;
        ctx.stroke(forma(nome));
      }
    }
    ctx.restore();
  }

  function pistasPossiveis(nos, pares) {
    ctx.setLineDash([2, 6]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = cores.borda;
    ctx.globalAlpha *= 0.55;
    for (const [de, para] of pares) {
      if (!nos[de] || !nos[para]) continue;
      tracarCurva(curvaDaAresta(nos[de], nos[para]));
      ctx.stroke();
    }
    ctx.globalAlpha /= 0.55;
    ctx.setLineDash([]);
  }

  function pistasUsadas(nos, usos, cor) {
    const base = ctx.globalAlpha;
    for (const [chave, n] of usos) {
      const [de, para] = chave.split(">");
      if (!nos[de] || !nos[para]) continue;
      const curva = curvaDaAresta(nos[de], nos[para]);
      const forca = Math.min(n, 5);
      ctx.strokeStyle = cor;
      if (cores.escuro) {
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = base * 0.07 * forca;
        ctx.lineWidth = 7;
        tracarCurva(curva);
        ctx.stroke();
        ctx.globalCompositeOperation = "source-over";
      }
      ctx.globalAlpha = base * (0.3 + 0.13 * forca);
      ctx.lineWidth = 1.3 + 0.55 * forca;
      tracarCurva(curva);
      ctx.stroke();
      if (n >= 2) {
        // Contagem no ápice da curva, do lado de fora da lente.
        const meio = pontoNaCurva(curva, 0.5);
        const nx = curva.c.x - (curva.p0.x + curva.p2.x) / 2;
        const ny = curva.c.y - (curva.p0.y + curva.p2.y) / 2;
        const d = Math.hypot(nx, ny) || 1;
        const x = meio.x + (nx / d) * 11;
        const y = meio.y + (ny / d) * 11;
        ctx.globalAlpha = base;
        ctx.font = "600 11px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = cores.campo;
        ctx.strokeText(`×${n}`, x, y);
        ctx.fillStyle = cor;
        ctx.fillText(`×${n}`, x, y);
      }
    }
    ctx.globalAlpha = base;
  }

  function mensagem(nos, passo, progresso, cor, semMovimento, parado) {
    const { forma: nome } = estiloDaMensagem(passo);
    const curva = curvaDaAresta(nos[passo.de], nos[passo.para]);
    const base = ctx.globalAlpha;
    // A pista da mensagem em curso, sempre visível (é ela que a seta ou a partícula percorrem).
    ctx.globalAlpha = base * 0.5;
    ctx.strokeStyle = cor;
    ctx.lineWidth = 1.8;
    tracarCurva(curva);
    ctx.stroke();
    ctx.globalAlpha = base;
    // Parado (ou sem movimento), a seta na chegada diz de quem para quem.
    if (semMovimento || parado) {
      const fim = pontoNaCurva(curva, 1);
      desenharForma("seta", fim.x, fim.y, fim.angulo, 1.35, cor);
    }
    if (semMovimento) {
      const meio = pontoNaCurva(curva, 0.5);
      desenharForma(nome, meio.x, meio.y, meio.angulo, 1.3, cor);
      return;
    }
    const s = viagem(progresso);
    const s0 = Math.max(0, s - COMPRIMENTO_RASTRO);
    if (cores.escuro) ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.strokeStyle = cor;
    let anterior = pontoNaCurva(curva, s0);
    for (let i = 1; i <= SEGMENTOS_RASTRO; i++) {
      const f = i / SEGMENTOS_RASTRO;
      const p = pontoNaCurva(curva, s0 + (s - s0) * f);
      ctx.globalAlpha = base * f * f * (cores.escuro ? 0.9 : 0.75);
      ctx.lineWidth = 0.8 + 4.2 * f;
      ctx.beginPath();
      ctx.moveTo(anterior.x, anterior.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      anterior = p;
    }
    ctx.lineCap = "butt";
    ctx.globalAlpha = base;
    const cabeca = pontoNaCurva(curva, s);
    if (cores.escuro) {
      brilho(cabeca.x, cabeca.y, 26, cor, 0.85);
      ctx.globalCompositeOperation = "source-over";
    } else {
      brilho(cabeca.x, cabeca.y, 18, cor, 0.3);
      ctx.shadowColor = cor;
      ctx.shadowBlur = 6 * medida.escala * medida.dpr;
    }
    desenharForma(nome, cabeca.x, cabeca.y, cabeca.angulo, 1.4, cor);
    ctx.shadowBlur = 0;
  }

  function impactos(nos, execucao, t, id) {
    const base = ctx.globalAlpha;
    for (const imp of impactosEm(execucao, t)) {
      const n = nos[imp.no];
      if (!n) continue;
      const f = imp.idade / DURACAO_IMPACTO;
      const cor = corDe(estiloDaMensagem(execucao.passos[imp.indice]).cor, id);
      ctx.globalAlpha = base * (1 - f) * 0.85;
      ctx.strokeStyle = cor;
      ctx.lineWidth = 0.6 + 2.6 * (1 - f);
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + 3 + 24 * suave(f), 0, Math.PI * 2);
      ctx.stroke();
      if (cores.escuro) {
        ctx.globalCompositeOperation = "lighter";
        brilho(n.x, n.y, n.r * 2.2, cor, 0.5 * (1 - f));
        ctx.globalCompositeOperation = "source-over";
      }
    }
    ctx.globalAlpha = base;
  }

  /**
   * Desenha um quadro. `quadro` = { layout, t, animar, semMovimento, constelacoes: [{ id,
   * execucao, estado, brilho, pares, momento }] }, com `momento` = momentoEm(...) ou null.
   */
  function desenhar(quadro) {
    if (!cores) atualizarTema();
    const { dpr, escala, dx, dy } = medida;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * escala, 0, 0, dpr * escala, dpr * dx, dpr * dy);
    for (const k of quadro.constelacoes) {
      const nos = quadro.layout.constelacoes[k.id].nos;
      const corArquitetura = corDe("arquitetura", k.id);
      ctx.globalAlpha = k.brilho;
      pistasPossiveis(nos, k.pares);
      pistasUsadas(nos, usosDasArestas(k.execucao, quadro.t), corArquitetura);
      if (k.momento) {
        const { momento, idade } = k.momento;
        const n = nos[momento.no];
        const cor = corDe(COR_DO_MOMENTO[momento.tipo] ?? "arquitetura", k.id);
        const envelope = quadro.animar ? Math.min(suave(idade / 0.3), suave((momento.duracao - idade) / 0.5)) : 1;
        if (n) {
          if (cores.escuro) ctx.globalCompositeOperation = "lighter";
          brilho(n.x, n.y, 96, cor, (cores.escuro ? 0.32 : 0.22) * envelope);
          ctx.globalCompositeOperation = "source-over";
        }
      }
      const { indice, progresso, concluido } = k.estado;
      const passo = k.execucao.passos[indice];
      if (!concluido && passo.de !== passo.para && nos[passo.de] && nos[passo.para]) {
        mensagem(nos, passo, progresso, corDe(estiloDaMensagem(passo).cor, k.id), quadro.semMovimento, !quadro.animar);
      }
      if (quadro.animar) impactos(nos, k.execucao, quadro.t, k.id);
    }
    ctx.globalAlpha = 1;
  }

  return { redimensionar, desenhar, atualizarTema };
}
