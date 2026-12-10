// Lê docs/css/styles.css e confere os dois temas: contraste WCAG dos pares texto/fundo e
// gráfico/fundo, legenda de P/VP igual à escala do mapa e nenhuma cor literal fora dos tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contraste } from "../../docs/js/tema.js";
import { COR_SEM_DADO, ESCALAS_PVP } from "../../docs/js/mapa-tema.js";

const css = readFileSync(new URL("../../docs/css/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const SELETOR_CLARO = '[data-theme="claro"]';

/** Regras de nível mais interno: [{ seletor, corpo }]. */
const regras = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, s, corpo]) => ({ seletor: s.trim(), corpo }));

function tokensDe(seletor) {
  const tokens = {};
  // Só as regras de topo (as de dentro de @media começam indentadas no arquivo original).
  for (const m of css.matchAll(/^(\S[^{}\n]*)\{([^{}]*)\}/gm)) {
    if (m[1].trim() !== seletor) continue;
    for (const [, nome, valor] of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens[nome] = valor.trim();
  }
  return tokens;
}

const escuro = tokensDe(":root");
const temas = { escuro, claro: { ...escuro, ...tokensDe(SELETOR_CLARO) } };
const ehCor = (v) => /^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(v);

const TEXTO = 4.5;
const GRAFICO = 3;
// [primeiro plano, fundo, mínimo]
const PARES = [
  ["--texto", "--fundo", TEXTO],
  ["--texto", "--painel", TEXTO],
  ["--texto", "--campo", TEXTO],
  ["--texto", "--selecionado-fundo", TEXTO],
  ["--texto-suave", "--fundo", TEXTO],
  ["--texto-suave", "--painel", TEXTO],
  ["--texto-suave", "--campo", TEXTO],
  ["--destaque-texto", "--painel", TEXTO],
  ["--destaque-texto", "--fundo", TEXTO],
  ["--texto-sobre-destaque", "--destaque-fundo", TEXTO],
  ["--noite-texto", "--painel", TEXTO],
  ["--arq-unico", "--painel", TEXTO],
  ["--arq-verificador", "--painel", TEXTO],
  ["--arq-supervisor", "--painel", TEXTO],
  ["--veredito-ok", "--painel", TEXTO],
  ["--veredito-erro", "--painel", TEXTO],
  ["--veredito-parcial", "--painel", TEXTO],
  ["--pvp-muito-acima", "--painel", TEXTO],
  ["--borda-controle", "--painel", GRAFICO],
  ["--borda-controle", "--campo", GRAFICO],
  ["--destaque", "--painel", GRAFICO],
  ["--destaque", "--fundo", GRAFICO],
  ["--arq-unico", "--fundo", GRAFICO],
  ["--arq-verificador", "--fundo", GRAFICO],
  ["--arq-supervisor", "--fundo", GRAFICO],
  ["--pvp-muito-abaixo", "--fundo", GRAFICO],
  ["--pvp-abaixo", "--fundo", GRAFICO],
  ["--pvp-media", "--fundo", GRAFICO],
  ["--pvp-acima", "--fundo", GRAFICO],
  ["--pvp-muito-acima", "--fundo", GRAFICO],
  // Palco da Arena: rótulos, abas e balões.
  ["--texto", "--palco-fundo", TEXTO],
  ["--texto-suave", "--palco-fundo", TEXTO],
  ["--texto", "--balao-fundo", TEXTO],
  ["--texto-suave", "--balao-fundo", TEXTO],
  ["--destaque-texto", "--balao-fundo", TEXTO],
  ["--arq-unico", "--palco-fundo", TEXTO],
  ["--arq-verificador", "--palco-fundo", TEXTO],
  ["--arq-supervisor", "--palco-fundo", TEXTO],
  ["--arq-unico", "--balao-fundo", TEXTO],
  ["--arq-verificador", "--balao-fundo", TEXTO],
  ["--arq-supervisor", "--balao-fundo", TEXTO],
  ["--veredito-ok", "--balao-fundo", TEXTO],
  ["--veredito-erro", "--balao-fundo", TEXTO],
  ["--veredito-parcial", "--balao-fundo", TEXTO],
  ["--destaque", "--palco-fundo", GRAFICO],
  ["--veredito-ok", "--palco-fundo", GRAFICO],
  ["--veredito-erro", "--palco-fundo", GRAFICO],
  ["--texto", "--palco-fundo", GRAFICO],
  // Custo do desenvolvimento: barras, amostras e faixas dos cartões por família de modelo.
  ["--modelo-fable", "--painel", GRAFICO],
  ["--modelo-opus", "--painel", GRAFICO],
  ["--modelo-sonnet", "--painel", GRAFICO],
  ["--modelo-haiku", "--painel", GRAFICO],
  ["--modelo-outro", "--painel", GRAFICO],
  ["--modelo-fable", "--fundo", GRAFICO],
  ["--modelo-opus", "--fundo", GRAFICO],
  ["--modelo-sonnet", "--fundo", GRAFICO],
  ["--modelo-haiku", "--fundo", GRAFICO],
  ["--modelo-outro", "--fundo", GRAFICO],
];

for (const [nomeTema, t] of Object.entries(temas)) {
  test(`contraste WCAG no tema ${nomeTema}`, () => {
    const falhas = [];
    for (const [frente, fundo, minimo] of PARES) {
      assert.ok(t[frente] && t[fundo], `${nomeTema}: token ausente (${frente} ou ${fundo})`);
      // Fundos translúcidos (o painel) são compostos sobre o fundo da página.
      const r = contraste(t[frente], t[fundo], t["--fundo"]);
      if (r < minimo) falhas.push(`${frente} sobre ${fundo}: ${r} < ${minimo}`);
    }
    assert.deepEqual(falhas, []);
  });

  test(`legenda de P/VP igual à escala do mapa no tema ${nomeTema}`, () => {
    const nomes = ["--pvp-muito-abaixo", "--pvp-abaixo", "--pvp-media", "--pvp-acima", "--pvp-muito-acima"];
    assert.deepEqual(nomes.map((n) => t[n].toLowerCase()), ESCALAS_PVP[nomeTema].map(([, c]) => c));
    assert.equal(t["--pvp-sem-dado"].toLowerCase(), COR_SEM_DADO[nomeTema]);
  });
}

test("todo token de cor do escuro tem valor próprio no claro", () => {
  const claro = tokensDe(SELETOR_CLARO);
  const faltam = Object.entries(escuro).filter(([n, v]) => ehCor(v) && !(n in claro)).map(([n]) => n);
  assert.deepEqual(faltam, []);
});

test("nenhuma cor literal fora dos blocos de tokens", () => {
  const literais = [];
  for (const { seletor, corpo } of regras) {
    if (seletor === ":root" || seletor === SELETOR_CLARO) continue;
    for (const m of corpo.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(/gi)) literais.push(`${seletor} → ${m[0]}`);
  }
  assert.deepEqual(literais, []);
});
