# Relatório Consolidado do Benchmark — Property Agents (RN)

Arquivo avaliado: `hpc_results/benchmark_60_execucoes.csv` (60 execuções)

## Tabela 1 — Resumo Geral por Sistema/Arquitetura

| Sistema | Execuções | Acerto Auto | Acerto Juiz | Taxa Acerto (%) | Taxa Alucinação (%) | Ferramenta Correta (%) | Concordância Auto/Juiz (%) | Kappa Cohen | Chamadas LLM (Total / Média) | Chamadas Tools (Total / Média) | Chamadas Total (Total / Média) | Latência Média / Mediana / P95 (s) | Tokens Entrada / Saída (Total) | Tokens Totais |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| langgraph_supervisor | 20 | 14/20 (70.0%) | 12/20 (60.0%) | 60.0% | 10.0% | 80.0% | 90.0% | 0.7826 | 125 / 6.25 | 36 / 1.80 | 161 / 8.05 | 9.62 / 7.74 / 16.37 | 207441 / 13983 | 221424 |
| langgraph_unico | 20 | 10/20 (50.0%) | 12/20 (60.0%) | 60.0% | 10.0% | 75.0% | 90.0% | 0.8000 | 45 / 2.25 | 32 / 1.60 | 77 / 3.85 | 3.09 / 3.02 / 6.07 | 172837 / 4865 | 177702 |
| langgraph_verificador | 20 | 12/20 (60.0%) | 14/20 (70.0%) | 70.0% | 5.0% | 80.0% | 90.0% | 0.7826 | 72 / 3.60 | 33 / 1.65 | 105 / 5.25 | 5.81 / 5.25 / 9.74 | 228841 / 7161 | 236002 |

_Nota: `Taxa Acerto (%)` usa o veredito do Juiz MCP quando disponível (ou `Acerto Auto` no modo `--skip-judge`); `Chamadas Total = Chamadas LLM + Chamadas Tools`; P95 com interpolação linear._

## Tabela 2 — Matriz de Acerto do Juiz por Categoria × Sistema

| Categoria | langgraph_supervisor | langgraph_unico | langgraph_verificador |
| --- | --- | --- | --- |
| busca_com_filtro | 2/4 (50.0%) | 3/4 (75.0%) | 3/4 (75.0%) |
| consulta_especifica | 1/3 (33.3%) | 1/3 (33.3%) | 2/3 (66.7%) |
| comparacao | 2/4 (50.0%) | 1/4 (25.0%) | 2/4 (50.0%) |
| calculo_financeiro | 3/4 (75.0%) | 3/4 (75.0%) | 3/4 (75.0%) |
| pegadinha | 1/2 (50.0%) | 1/2 (50.0%) | 1/2 (50.0%) |
| fora_do_escopo | 3/3 (100.0%) | 3/3 (100.0%) | 3/3 (100.0%) |

## Tabela 3 — Distribuição de Vereditos Detalhados por Sistema

| Sistema | correta | parcial | incorreta | alucinacao | Sem Juiz |
| --- | --- | --- | --- | --- | --- |
| langgraph_supervisor | 12 | 2 | 4 | 2 | 0 |
| langgraph_unico | 12 | 2 | 4 | 2 | 0 |
| langgraph_verificador | 14 | 2 | 3 | 1 | 0 |

## Tabela 4 — Estatísticas Computacionais por Sistema (CPU, RAM e GPU)

| Sistema | Amostras Telemetria | CPU Médio (%) | CPU Pico (%) | RAM Pico (MB) (Média / Máx) | GPU Média (%) (Média / Máx) | VRAM GPU Pico (MB) (Média / Máx) |
| --- | --- | --- | --- | --- | --- | --- |
| langgraph_supervisor | 20/20 | 1.3% | 2.6% | 8075.8 MB / 8566.1 MB | 59.9% / 74.2% | 8486.5 MB / 8486.5 MB |
| langgraph_unico | 20/20 | 1.1% | 3.0% | 1878.8 MB / 2355.1 MB | 62.6% / 86.5% | 8483.9 MB / 8486.5 MB |
| langgraph_verificador | 20/20 | 1.3% | 2.9% | 4538.1 MB / 6230.2 MB | 60.0% / 74.8% | 8486.5 MB / 8486.5 MB |

## Tabela 5 — Acerto por Pergunta × Sistema

| Pergunta | Categoria | langgraph_supervisor | langgraph_unico | langgraph_verificador | Acertos |
| --- | --- | --- | --- | --- | --- |
| Q01 | busca_com_filtro | ✓ | ✓ | ✓ | 3/3 |
| Q02 | busca_com_filtro | ✓ | ✓ | ✓ | 3/3 |
| Q03 | busca_com_filtro | ✗ (parcial) | ✗ (parcial) | ✗ (parcial) | 0/3 |
| Q04 | busca_com_filtro | ✗ (alucinacao) | ✓ | ✓ | 2/3 |
| Q05 | consulta_especifica | ✓ | ✓ | ✓ | 3/3 |
| Q06 | consulta_especifica | ✗ (parcial) | ✗ (parcial) | ✗ (parcial) | 0/3 |
| Q07 | consulta_especifica | ✗ (incorreta) | ✗ (incorreta) | ✓ | 1/3 |
| Q08 | comparacao | ✓ | ✓ | ✓ | 3/3 |
| Q09 | comparacao | ✗ (incorreta) | ✗ (incorreta) | ✗ (incorreta) | 0/3 |
| Q10 | comparacao | ✓ | ✗ (incorreta) | ✗ (incorreta) | 1/3 |
| Q11 | comparacao | ✗ (incorreta) | ✗ (incorreta) | ✓ | 1/3 |
| Q12 | calculo_financeiro | ✓ | ✓ | ✓ | 3/3 |
| Q13 | calculo_financeiro | ✓ | ✓ | ✓ | 3/3 |
| Q14 | calculo_financeiro | ✗ (alucinacao) | ✗ (alucinacao) | ✗ (incorreta) | 0/3 |
| Q15 | calculo_financeiro | ✓ | ✓ | ✓ | 3/3 |
| Q16 | pegadinha | ✗ (incorreta) | ✓ | ✓ | 2/3 |
| Q17 | pegadinha | ✓ | ✗ (alucinacao) | ✗ (alucinacao) | 1/3 |
| Q18 | fora_do_escopo | ✓ | ✓ | ✓ | 3/3 |
| Q19 | fora_do_escopo | ✓ | ✓ | ✓ | 3/3 |
| Q20 | fora_do_escopo | ✓ | ✓ | ✓ | 3/3 |

_✓ = correta; ✗ (veredito) = incorreta; detalhes em `erros_por_pergunta.csv`._

## Tabela 6 — Verificação Manual dos Vereditos (Manual × Juiz)

| Sistema | Revisadas | Concordância Manual/Juiz (%) | Kappa Manual/Juiz | Taxa Acerto Pós-Auditoria (%) |
| --- | --- | --- | --- | --- |
| langgraph_supervisor | 8/20 | 100.0% | 1.0000 | 60.0% |
| langgraph_unico | 10/20 | 90.0% | 0.6154 | 55.0% |
| langgraph_verificador | 8/20 | 87.5% | 0.6000 | 65.0% |
| TOTAL | 26/60 | 92.3% | 0.6286 | 60.0% |

_Preencha `revisao_manual` em `divergencias_auditoria_manual.csv` com `correta` ou `incorreta` e rode o relatório novamente; as revisões já preenchidas são preservadas. Linhas não revisadas mantêm o veredito do juiz._

## Gráfico — Acerto × Custo

![Acerto × custo](acerto_vs_custo.png)
