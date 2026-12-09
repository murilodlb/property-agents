# Uso de tokens e custo estimado do desenvolvimento do dashboard

Gerado em 2026-12-09T21:47:05Z a partir de 36 transcrição(ões), cobrindo de 2026-12-09T18:11:14Z a 2026-12-09T21:47:04Z.

- Custo total estimado: **US$ 91.56**
- Tokens: 208,831,322 em 1,221 requisições
- Chamadas a subagentes: 35
- Compactações (resets da janela de contexto): 6
- Requisições sem detalhe do cache (tratadas como 5 min): 0
- Requisições na faixa de prompt longo: 0

## Tokens por modelo

| Modelo | Requisições | Entrada | Escrita de cache (5 min) | Escrita de cache (1 h) | Leitura de cache | Saída | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| claude-fable-5-2 | 157 | 410 | 0 | 794,431 | 38,440,319 | 198,492 | 39,433,652 |
| claude-haiku-5-5 | 17 | 34 | 129,367 | 0 | 1,086,637 | 17,021 | 1,233,059 |
| claude-opus-5-5 | 744 | 1,490 | 2,100,422 | 0 | 136,918,801 | 730,565 | 139,751,278 |
| claude-sonnet-5-5 | 303 | 622 | 2,102,803 | 0 | 26,027,892 | 282,016 | 28,413,333 |
| **Total** | 1,221 | 2,556 | 4,332,592 | 794,431 | 202,473,649 | 1,228,094 | 208,831,322 |

## Custo estimado por modelo (US$)

| Modelo | Entrada | Escrita de cache (5 min) | Escrita de cache (1 h) | Leitura de cache | Saída | Total |
|---|---:|---:|---:|---:|---:|---:|
| claude-fable-5-2 | US$ 0.00 | US$ 0.00 | US$ 12.71 | US$ 7.69 | US$ 7.94 | US$ 28.34 |
| claude-haiku-5-5 | US$ 0.00 | US$ 0.02 | US$ 0.00 | US$ 0.01 | US$ 0.01 | US$ 0.04 |
| claude-opus-5-5 | US$ 0.01 | US$ 10.50 | US$ 0.00 | US$ 27.38 | US$ 14.61 | US$ 52.50 |
| claude-sonnet-5-5 | US$ 0.00 | US$ 5.26 | US$ 0.00 | US$ 2.60 | US$ 2.82 | US$ 10.68 |
| **Total** | US$ 0.01 | US$ 15.78 | US$ 12.71 | US$ 37.69 | US$ 25.38 | US$ 91.56 |

## Preços usados (USD por milhão de tokens)

Fonte: https://platform.claude.com/docs/en/about-claude/pricing, consultada em 2026-12-09.

| Modelo | Entrada | Escrita de cache (5 min) | Escrita de cache (1 h) | Leitura de cache | Saída |
|---|---:|---:|---:|---:|---:|
| claude-fable-5-2 | 8 | 10 | 16 | 0.2 | 40 |
| claude-opus-5-5 | 4 | 5 | 8 | 0.2 | 20 |
| claude-sonnet-5-5 | 2 | 2.5 | 4 | 0.1 | 10 |
| claude-haiku-5-5 | 0.1 | 0.125 | 0.2 | 0.01 | 0.5 |
| claude-haiku-5-5 (prompt > 100,000 tokens) | 0.5 | 0.625 | 1 | 0.05 | 2.5 |

## Observações

- Estimativa a preço de tabela da API da Anthropic, na data da consulta dos preços. O desenvolvimento pode ter sido feito sob assinatura, com descontos ou outro contrato, então o valor pago de fato pode ser outro.
- Ferramentas de servidor (por exemplo buscas e leituras na web) não entram na estimativa.
- Requisições sem o detalhamento da escrita de cache foram tratadas como cache de 5 min.
- Retrato do momento em que o relatório foi gerado: sessões posteriores não estão incluídas.
