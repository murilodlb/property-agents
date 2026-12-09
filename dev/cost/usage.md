# Uso de tokens e custo estimado do desenvolvimento do dashboard

Gerado em 2026-12-09T21:42:23Z a partir de 35 transcrição(ões), cobrindo de 2026-12-09T18:11:14Z a 2026-12-09T21:42:21Z.

- Custo total estimado: **US$ 86.98**
- Tokens: 204,565,222 em 1,200 requisições
- Chamadas a subagentes: 34
- Compactações (resets da janela de contexto): 4
- Requisições sem detalhe do cache (tratadas como 5 min): 0
- Requisições na faixa de prompt longo: 0

## Tokens por modelo

| Modelo | Requisições | Entrada | Escrita de cache (5 min) | Escrita de cache (1 h) | Leitura de cache | Saída | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| claude-fable-5-2 | 149 | 394 | 0 | 614,704 | 36,326,452 | 190,618 | 37,132,168 |
| claude-haiku-5-5 | 17 | 34 | 129,367 | 0 | 1,086,637 | 17,021 | 1,233,059 |
| claude-opus-5-5 | 738 | 1,478 | 2,087,614 | 0 | 135,566,138 | 719,859 | 138,375,089 |
| claude-sonnet-5-5 | 296 | 608 | 1,983,140 | 0 | 25,566,082 | 275,076 | 27,824,906 |
| **Total** | 1,200 | 2,514 | 4,200,121 | 614,704 | 198,545,309 | 1,202,574 | 204,565,222 |

## Custo estimado por modelo (US$)

| Modelo | Entrada | Escrita de cache (5 min) | Escrita de cache (1 h) | Leitura de cache | Saída | Total |
|---|---:|---:|---:|---:|---:|---:|
| claude-fable-5-2 | US$ 0.00 | US$ 0.00 | US$ 9.84 | US$ 7.27 | US$ 7.62 | US$ 24.73 |
| claude-haiku-5-5 | US$ 0.00 | US$ 0.02 | US$ 0.00 | US$ 0.01 | US$ 0.01 | US$ 0.04 |
| claude-opus-5-5 | US$ 0.01 | US$ 10.44 | US$ 0.00 | US$ 27.11 | US$ 14.40 | US$ 51.95 |
| claude-sonnet-5-5 | US$ 0.00 | US$ 4.96 | US$ 0.00 | US$ 2.56 | US$ 2.75 | US$ 10.27 |
| **Total** | US$ 0.01 | US$ 15.41 | US$ 9.84 | US$ 36.95 | US$ 24.78 | US$ 86.98 |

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
