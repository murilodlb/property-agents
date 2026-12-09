# Property Agents — Benchmark Imobiliário RN com MCP e Multiagentes

Projeto de avaliação comparativa de arquiteturas de agentes (**LangGraph**) atuando sobre um estoque imobiliário real do Rio Grande do Norte (RN) via **Model Context Protocol (MCP)**.

### [Apresentação do Projeto](https://drive.google.com/file/d/1UBhbSjjXD0DpcTKD5xzGkrku1Bqf8yge/view?usp=vids_web)

## 1. Visão Geral e Estrutura do Repositório

```text
property-agents/
├── data/
│   ├── Lista_imoveis_RN.csv          # Catálogo oficial da Caixa Econômica Federal (RN)
│   ├── agencies_snapshot.csv         # Snapshot offline dos anúncios das imobiliárias locais
│   ├── scrape_real_properties.py     # Pipeline reproduzível de coleta, limpeza e deduplicação
│   ├── real_properties.csv           # Base consolidada e limpa (800 imóveis reais únicos)
│   ├── geocode_properties.py         # Geocodificação via Nominatim (1 req/s, cache em disco; usa o endereço completo da Caixa)
│   ├── geocode_queries.json          # Cache das consultas ao Nominatim
│   └── geocode_cache.csv             # Latitude, longitude e precisão (rua/bairro/cidade) por imóvel
├── docs/                             # Dashboard 3D estático publicado no GitHub Pages (seção 7)
│   ├── index.html                    # Página única: mapa 3D, painéis e Arena dos agentes
│   ├── css/styles.css                # Temas claro e escuro e layout responsivo
│   ├── js/                           # Módulos ES sem etapa de build (mapa, sol, financiamento, replay)
│   └── data/                         # imoveis.json e benchmark.json (src/export_site.py); custo.json (tools/track_usage.py)
├── mcp_server/
│   └── server.py                     # Servidor FastMCP ('imoveis-rn') com 9 ferramentas PT-BR
├── notebooks/
│   └── colab_benchmark_gpu.ipynb     # Pipeline completo na GPU do Colab (agentes + juiz + report)
├── src/
│   ├── agents/                       # 3 sistemas LangChain/LangGraph (ver seção 5)
│   │   ├── mcp_tools.py              # Adaptador MCP → LangChain (fastmcp.Client, stdio)
│   │   ├── single.py                 # langgraph_unico: agente ReAct único
│   │   ├── verifier.py               # langgraph_verificador: gerador + verificador
│   │   ├── supervisor.py             # langgraph_supervisor: supervisor + 3 especialistas
│   │   ├── base.py / telemetry.py    # Interface answer(question) + tokens, CPU/RAM/GPU
│   │   └── prompts.py / config.py    # Prompts PT-BR e configuração comum (Ollama)
│   ├── run_agents.py                 # Executa 20 perguntas × 3 sistemas → executions.jsonl
│   ├── catalog.py                    # Fonte única de verdade: carga, limpeza e P/VP mediano
│   ├── questions.py                  # Suíte de 20 perguntas PT-BR + checagem_automatica
│   ├── schema.py                     # Contratos Pydantic v2 (executions.jsonl, juiz e CSV)
│   ├── judge.py                      # Juiz Frontier com acesso read-only ao servidor MCP
│   ├── metrics.py                    # Pipeline das 60 execuções (automático + Juiz MCP)
│   ├── report.py                     # Relatórios consolidados e CSV de auditoria manual
│   ├── geo.py                        # Posição solar, insolação por fachada e distâncias (RN, UTC−3)
│   └── export_site.py                # Gera docs/data/*.json e a referência dos testes JS
├── tests/
│   ├── test_catalog_and_mcp.py       # Testes unitários do catálogo e das 9 ferramentas MCP
│   ├── test_judge_calibration.py     # Suíte de calibração (10 casos controlados + MCP real)
│   ├── test_metrics_pipeline.py      # Testes ponta a ponta de JSONL, métricas, resume e report
│   ├── test_agents.py                # Testes offline dos 3 grafos (LLM falso + MCP real)
│   ├── test_geo*.py / test_geocode.py / test_export_site.py  # Geo, geocodificação e exportação
│   └── js/                           # Testes do dashboard (node --test), sem navegador
├── tools/
│   ├── track_usage.py                # Tokens e custo estimado do desenvolvimento (dev/cost/ e docs/data/custo.json)
│   └── precos_modelos.json           # Preços oficiais por milhão de tokens usados na estimativa (fonte e data)
├── .env.example                      # Modelo de variáveis de ambiente para o Juiz Frontier
├── pyproject.toml                    # Dependências (uv), pytest, ruff e pyright
└── README.md
```

---

## 2. Catálogo Real do RN (`data/real_properties.csv`)

- **Total de registros:** **800 imóveis reais únicos** (`616` da Caixa + `184` de imobiliárias locais de Natal e Região Metropolitana).
- **Cobertura:** `100%` dos imóveis possuem `area_m2 > 0` e `price_per_m2` válido. Terrenos possuem `bedrooms=0`, `bathrooms=0` e `garage_spots=0`; colunas mortas (`condo_fee_brl`, `iptu_brl`) foram removidas e `accepts_financing` preserva `True`, `False` (Caixa) ou `<NA>` (imobiliárias).
- **Metodologia de Valuation (Mediana Hierárquica em 4 Níveis, `MIN_GROUP_SIZE = 5`):**
  1. `bairro_segmento`: `(segmento_mercado, cidade, bairro, tipo_imovel)`
  2. `cidade_segmento`: `(segmento_mercado, cidade, tipo_imovel)`
  3. `cidade_tipo`: `(cidade, tipo_imovel)`
  4. `estado_tipo`: mediana estadual por `tipo_imovel`

Para reconstruir `data/real_properties.csv` de forma determinística e offline:

```bash
uv run python data/scrape_real_properties.py \
  --mode combined \
  --caixa-file data/Lista_imoveis_RN.csv \
  --agencies-csv data/agencies_snapshot.csv \
  --output data/real_properties.csv
```

---

## 3. Ferramentas Read-Only do Servidor MCP (`mcp_server/server.py`)

O servidor `FastMCP("imoveis-rn")` expõe **9 ferramentas 100% em português (PT-BR)**, 2 recursos (`estoque://esquema` e `estoque://esquema-geo`) e 1 prompt (`recomendar_imovel`). As 6 primeiras são as do benchmark; as 3 últimas são geoespaciais, usadas pelo dashboard 3D:

| Ferramenta | Finalidade |
|---|---|
| `buscar_imoveis` | Filtra por preço máximo, tipo, cidade, bairro, fonte, segmento (`caixa` / `imobiliaria`), quartos mínimos, financiamento e **área mínima** (`area_minima`); ordena e retorna o total + 5 imóveis, com paginação via `deslocamento` (padrão 0; o campo só aparece na resposta quando `> 0`). |
| `detalhes_imovel` | Retorna a ficha cadastral completa e os indicadores de valuation de um `imovel_id`. |
| `comparar_imoveis` | Compara de 2 a 4 imóveis lado a lado e já calcula os vencedores em 8 critérios objetivos. |
| `avaliar_investimento` | Calcula P/VP Caixa, P/VP de mercado (mediana hierárquica), economia/deságio, entrada de 20% e ITBI/registro estimado (4,5%). |
| `simular_compra_financiamento` | Simula financiamento **SAC** ou **PRICE** (entrada, parcelas, juros, desembolso inicial, ITBI/registro e comissão de leilão 5%) e bloqueia imóveis com `aceita_financiamento=False`. |
| `estatisticas_mercado` | Agrega estatísticas (`min`, `mediana`, `média`, `máximo` e contagens) sobre **todo** o estoque filtrado (sem corte de 5 linhas). |
| `localizar_imovel` | Retorna latitude, longitude e `precisao_geo` (`rua`, `bairro` ou `cidade`) de um `imovel_id`, com aviso quando o ponto é aproximado. |
| `buscar_proximos` | Lista os 5 imóveis mais próximos (com `distancia_km`) num raio de até 50 km em torno de um imóvel **ou** de um ponto `latitude`/`longitude` dentro do RN; aceita `tipo_imovel` e `preco_maximo`. |
| `insolacao_imovel` | Para um imóvel e uma data (`AAAA-MM-DD`), retorna nascer/pôr do Sol, duração do dia, elevação máxima e horas de sol por fachada (norte/leste/sul/oeste); com `hora` (`HH:MM`, UTC−3) inclui azimute e elevação do Sol. Estimativa geométrica a céu aberto. |

Recursos MCP:

| Recurso | Conteúdo |
|---|---|
| `estoque://esquema` | Esquema dos campos, as 6 ferramentas do benchmark e a metodologia de valuation. É o texto que fundamenta o *system prompt* dos agentes e **não mudou** com o dashboard. |
| `estoque://esquema-geo` | Documentação das 3 ferramentas geoespaciais e dos campos de localização (`latitude`, `longitude`, `precisao_geo`), com o limite declarado: o catálogo não registra a orientação solar do imóvel. |

**Benchmark preservado:** os agentes LangGraph (lista de permissão `BENCHMARK_TOOL_NAMES` em `src/agents/mcp_tools.py`) e o juiz (`READ_ONLY_MCP_TOOLS` em `src/judge.py`) enxergam **somente as 6 ferramentas originais, com os mesmos nomes, descrições e esquemas de argumentos de antes** — os parâmetros novos de `buscar_imoveis` (`area_minima`, `deslocamento`) existem no servidor, mas são ocultados do esquema visto pelos LLMs (`BENCHMARK_HIDDEN_PARAMS`). Isso é verificado por um teste de snapshot (`tests/test_superficie_benchmark.py`, contra fixtures geradas a partir do servidor do commit `e6e9bb1`). O recurso `estoque://esquema` que fundamenta os prompts não foi alterado; a documentação das ferramentas geoespaciais e dos parâmetros extras fica em `estoque://esquema-geo`. O teste cobre a superfície de ferramentas; não garante, por si só, a reprodução bit a bit de respostas de LLMs.

Inspeção via CLI:

```bash
uv run fastmcp list mcp_server/server.py
uv run fastmcp call mcp_server/server.py buscar_imoveis '{"cidade":"Natal","tipo_imovel":"casa","preco_maximo":350000}'
```

---

## 4. Contrato de Integração para os Agentes (`executions.jsonl`)

Todos os notebooks/agentes da equipe (**LangGraph / CrewAI**) devem gravar suas **20 execuções por arquitetura** (ex.: `langgraph_unico`, `langgraph_verificador`, `langgraph_supervisor` $\rightarrow$ `60` linhas no total) em `results/executions.jsonl`, seguindo exatamente o schema `ExecutionRecord` em `src/schema.py`:

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `sistema` | `str` | Sim | Identificador da arquitetura (ex.: `"langgraph_unico"`, `"langgraph_verificador"`, `"langgraph_supervisor"`). |
| `pergunta_id` | `int` (`1..20`) | Sim | ID da pergunta em `PERGUNTAS` (`src/questions.py`). |
| `resposta` | `str` | Sim | Resposta final em PT-BR retornada pelo agente (deve citar `imovel_id`, ex.: `r001`). |
| `ferramentas_usadas` | `list[str]` | Sim (default `[]`) | Lista ordenada dos nomes das ferramentas MCP chamadas durante a execução. |
| `chamadas_modelo` | `int` (`>= 0`) | Sim | Número total de invocações ao LLM realizadas pelo grafo/equipe. |
| `latencia_segundos` | `float` (`>= 0.0`) | Sim | Tempo total de execução fim a fim em segundos. |
| `tokens_entrada` | `int \| None` | Opcional | Total de tokens de entrada consumidos (`None` se indisponível). |
| `tokens_saida` | `int \| None` | Opcional | Total de tokens de saída gerados (`None` se indisponível). |
| `erros_ferramentas` | `int \| None` | Opcional | Quantidade de erros retornados pelas ferramentas MCP na execução (`>= 0`). |
| `num_agentes` | `int \| None` | Opcional | Número de agentes participantes na arquitetura (`>= 1`). |
| `cpu_pct_medio` | `float \| None` | Opcional | Uso médio de CPU (%) durante a execução (`>= 0.0`). |
| `cpu_pct_pico` | `float \| None` | Opcional | Pico de uso de CPU (%) durante a execução (`>= 0.0`). |
| `ram_mb_pico` | `float \| None` | Opcional | Pico de memória RAM utilizada em MB (`>= 0.0`). |
| `gpu_pct_medio` | `float \| None` | Opcional | Uso médio da GPU (%) durante a execução (`>= 0.0`, `None` sem GPU). |
| `gpu_mem_mb_pico` | `float \| None` | Opcional | Pico de memória VRAM da GPU em MB (`>= 0.0`, `None` sem GPU). |
| `modelo_agente` | `str \| None` | Opcional | Nome do modelo usado pelo agente (ex.: `"qwen3:8b"`). |
| `erro_execucao` | `str \| None` | Opcional | Mensagem de erro caso a execução tenha falhado/dado timeout (`None` quando ok). |
| `timestamp_utc` | `str` | Automático | Timestamp ISO-8601 UTC preenchido automaticamente pelo `ExecutionRecord`. |

### Exemplo de linha válida em `results/executions.jsonl`

```json
{"sistema":"langgraph_unico","pergunta_id":1,"resposta":"A casa mais barata em Natal até R$ 350 mil é a r471 (R$ 85.466,19).","ferramentas_usadas":["buscar_imoveis"],"chamadas_modelo":2,"latencia_segundos":1.84,"tokens_entrada":420,"tokens_saida":95,"modelo_agente":"qwen3:8b","erro_execucao":null,"timestamp_utc":"2026-11-22T17:00:00+00:00"}
```

### Trecho pronto para uso nos notebooks (LangGraph)

```python
import time
from src.questions import PERGUNTAS, SYSTEM_PROMPT_PTBR
from src.schema import ExecutionRecord, append_execution_jsonl

OUTPUT_JSONL = "results/executions.jsonl"

for item in PERGUNTAS:
    t0 = time.perf_counter()
    try:
        # Chame aqui seu agente passando SYSTEM_PROMPT_PTBR + item["q"]
        resposta, tools_chamadas, n_chamadas, tok_in, tok_out = executar_meu_agente(
            system_prompt=SYSTEM_PROMPT_PTBR,
            pergunta=item["q"],
        )
        erro = None
    except Exception as exc:
        resposta, tools_chamadas, n_chamadas, tok_in, tok_out = "", [], 0, None, None
        erro = f"{type(exc).__name__}: {exc}"

    registro = ExecutionRecord(
        sistema="langgraph_unico",
        pergunta_id=item["id"],
        resposta=resposta,
        ferramentas_usadas=tools_chamadas,
        chamadas_modelo=n_chamadas,
        latencia_segundos=round(time.perf_counter() - t0, 3),
        tokens_entrada=tok_in,
        tokens_saida=tok_out,
        modelo_agente="qwen3:8b",
        erro_execucao=erro,
    )
    append_execution_jsonl(OUTPUT_JSONL, registro)
```

---

## 5. Sistemas de Agentes (LangChain + LangGraph)

Os três sistemas usam **o mesmo modelo local no Ollama** (padrão `qwen3.5:2b`, Q8_0, com suporte a *tool calling*), a mesma temperatura (`0`), `seed`, janela de contexto, as mesmas 6 ferramentas MCP e o mesmo *system prompt* base — fundamentado no recurso MCP `estoque://esquema`. Só muda a orquestração.

| Sistema (`sistema`) | Padrão (Aula 12) | Grafo | Agentes |
|---|---|---|---|
| `langgraph_unico` | Agente único ReAct (baseline) | `model ⇄ tools` (`langchain.agents.create_agent`) | 1 |
| `langgraph_verificador` | Gerador com verificador | `gerar → verificar → (aprovado? fim : preparar_revisao → gerar)` | 2 |
| `langgraph_supervisor` | Supervisor com especialistas | `supervisor → {pesquisador_mercado \| analista_imoveis \| analista_financeiro} → supervisor → … → sintetizar` | 4 |

**Justificativa das arquiteturas.**
- **Gerador com verificador:** os principais modos de falha de um modelo pequeno neste domínio são *alucinação de ids/valores*, *aceitar premissas falsas* (perguntas 16–17) e *inventar dados ausentes* (18–20). O verificador recebe a pergunta, as chamadas de ferramentas do gerador com seus resultados (evidências) e o rascunho, e devolve um veredito estruturado (JSON restrito via `format` do Ollama). Há ainda duas regras determinísticas que o LLM não pode sobrepor: rascunho sem nenhuma consulta é reprovado, e todo `imovel_id` citado precisa aparecer nas evidências. Máximo de `AGENT_MAX_REVISOES=1` reescrita (com o modelo de 2B o verificador reprova com frequência de forma inconsistente; mais rodadas triplicavam o custo sem melhorar a resposta nos testes).
- **Supervisor com especialistas:** as perguntas se dividem em domínios que casam com grupos de ferramentas — busca/estatística (`buscar_imoveis`, `estatisticas_mercado`), ficha/comparação (`detalhes_imovel`, `comparar_imoveis`) e cálculo financeiro (`avaliar_investimento`, `simular_compra_financiamento`). Cada especialista vê só 2–3 ferramentas (espaço de escolha menor para o modelo pequeno), e o supervisor decompõe perguntas de múltiplas etapas (ex.: Q10/Q11 *buscar → comparar*; Q16 *verificar financiamento → simular*). O supervisor decide o roteamento com saída estruturada e escreve a resposta final a partir dos relatórios. Máximo de `AGENT_MAX_DELEGACOES=4` delegações.

**Recuperação de erros.** As ferramentas nunca lançam exceção para o grafo: argumentos inválidos (validação do FastMCP) e ids inexistentes voltam ao LLM como mensagem `ERRO ...` com instrução de correção, e o *loop* continua. Duas proteções contra *loops*, aplicadas igualmente aos três sistemas: (1) cada agente ReAct tem no máximo `AGENT_MAX_CHAMADAS_AGENTE=8` chamadas ao modelo por execução (`ModelCallLimitMiddleware`); ao atingir o limite, o agente recebe uma última chamada sem ferramentas para responder com os resultados já obtidos; (2) o toolkit devolve o resultado anterior com um `AVISO` quando a mesma ferramenta é chamada de novo com os mesmos argumentos.

**Interface comum.** Todo sistema expõe `await sistema.answer(pergunta) -> AgentResult`, com a resposta e os dados de execução: ferramentas chamadas (em ordem), chamadas ao modelo (somadas entre todos os agentes, e por agente), tokens de entrada/saída, latência, erros de ferramenta e CPU/RAM/GPU amostrados a cada 0,5 s (processo Python + servidor MCP + processos do Ollama). `AgentResult.to_record(pergunta_id)` gera o `ExecutionRecord` da seção 4. Uso síncrono (scripts/notebooks):

```python
from src.agents import SyncAgents

with SyncAgents() as agentes:
    r = agentes.answer("langgraph_supervisor", "Qual é o preço do imóvel r001?")
    print(r.resposta, r.ferramentas_usadas, r.chamadas_modelo, r.tokens_entrada, r.latencia_segundos)
```

**Executar as 60 execuções** (requer `ollama pull qwen3.5:2b` e o Ollama rodando):

```bash
uv run python -m src.run_agents                    # 3 sistemas × 20 perguntas
uv run python -m src.run_agents --resume           # retoma pulando pares já gravados
uv run python -m src.run_agents --sistemas langgraph_unico --perguntas 1 2 3
```

Saídas em `results/`: `executions.jsonl` (entrada do `src.metrics`), `trajetorias.jsonl` (vereditos do verificador, delegações do supervisor e chamadas por agente, para a análise de erros) e `ambiente.json` (hardware, modelo, quantização e versões das bibliotecas). Variáveis de configuração: `AGENT_MODEL`, `OLLAMA_URL`, `AGENT_TEMPERATURE`, `AGENT_SEED`, `AGENT_NUM_CTX`, `AGENT_NUM_PREDICT` (limite de tokens gerados por chamada, padrão 3072), `AGENT_REASONING` (modo *thinking*, desligado por padrão), `AGENT_RECURSION_LIMIT`, `AGENT_MAX_CHAMADAS_AGENTE`, `AGENT_TIMEOUT_SECONDS`, `AGENT_MAX_REVISOES` e `AGENT_MAX_DELEGACOES`.

---

## 6. Como Executar a Avaliação, Calibração e Relatórios

### 1. Instalar dependências com `uv`

```bash
uv sync
cp .env.example .env
```

### 2. Teste rápido offline (sem gastar cota de API)

Valida o `results/executions.jsonl`, calcula `checagem_automatica`, contagem de chamadas e gera `results/benchmark_60_execucoes.csv`:

```bash
uv run python -m src.metrics --input results/executions.jsonl --output results/benchmark_60_execucoes.csv --skip-judge
```

### 3. Avaliação completa com Juiz Frontier (Gemini + MCP Read-Only)

Por padrão, o juiz usa **Gemini (`gemini-2.5-flash`)** com intervalo mínimo de `4.0s` entre chamadas e suporte a `--resume` (salva cada linha imediatamente no CSV para retomar caso a conexão caia):

```bash
export GEMINI_API_KEY="sua_chave_aqui"
uv run python -m src.metrics --input results/executions.jsonl --output results/benchmark_60_execucoes.csv --resume
```

Fallbacks para outro modelo **não-Qwen** (evitando viés de autopreferência):

```bash
# Groq (OpenAI-compatible)
export JUDGE_PROVIDER=openai_compatible
export JUDGE_BASE_URL=https://api.groq.com/openai/v1
export JUDGE_API_KEY="sua_chave_groq"
uv run python -m src.metrics --provider openai_compatible --model llama-3.3-70b-versatile --delay 2.0 --resume

# Ollama local (Gemma 4 — NÃO usar Qwen; gemma3:27b oficial não suporta tool calling no Ollama)
export JUDGE_NUM_CTX=16384
uv run python -m src.metrics --provider ollama --model gemma4:31b --delay 0.0 --resume
```

> **Nota sobre modelos Ollama:** os modelos oficiais `gemma3:27b` / `gemma3:12b` não oferecem suporte nativo a *tool calling* no Ollama; utilize `gemma4:31b` (ou `gemma4:26b`) para o Juiz MCP.

> **Execução em cluster SLURM (HPC):** o script `headless.sh` já vem configurado com `JUDGE_PROVIDER=ollama` e `JUDGE_MODEL=gemma4:31b` por padrão (com opção de sobrescrever para Gemini via `--export=ALL,JUDGE_PROVIDER=gemini,GEMINI_API_KEY=...`).

> **Política anti-viés:** modelos `qwen*` são bloqueados como juiz por padrão (`allow_qwen_judge=False`).

### 4. Gerar relatório consolidado e planilha de auditoria manual

```bash
uv run python -m src.report --input results/benchmark_60_execucoes.csv --out-dir results/
```

Gera:
- `results/benchmark_summary.md` (Tabela 1 com `Taxa Acerto (%)`, `Taxa Alucinação (%)`, quebra `Chamadas LLM / Tools / Total`, latência **média / mediana / P95** e tokens de **entrada / saída**; Tabela 2 Categoria × Sistema; Tabela 3 distribuição de vereditos + Kappa de Cohen; Tabela 4 estatísticas computacionais de CPU, RAM e GPU; Tabela 5 acerto **por pergunta × sistema**; Tabela 6 **verificação manual** — concordância e Kappa Manual × Juiz e taxa de acerto pós-auditoria)
- `results/divergencias_auditoria_manual.csv` (casos em que automático e juiz divergem ou veredito != `correta`, com colunas `revisao_manual` e `nota_manual`)
- `results/erros_por_pergunta.csv` (uma linha por execução incorreta, com veredito, ferramentas usadas, falhas automáticas e justificativa do juiz — base da análise de erros)
- `results/acerto_vs_custo.png` e `results/acerto_vs_custo.csv` (gráfico de acerto × custo: taxa de acerto contra tokens médios e contra latência média, um ponto por arquitetura)

**Verificação manual dos vereditos.** Preencha a coluna `revisao_manual` de `results/divergencias_auditoria_manual.csv` com `correta` ou `incorreta` (também aceitos `sim`/`nao`, `parcial`, `alucinacao`, `1`/`0`) e, se quiser, uma justificativa em `nota_manual`. Depois rode `src.report` de novo: as revisões já preenchidas são **preservadas** no novo CSV e entram na Tabela 6. Um rótulo inválido interrompe o relatório com erro, para não contaminar a concordância.

### 5. Calibração do Juiz e Suíte de Testes

```bash
# Testes automatizados offline (incluindo servidor MCP real com juiz mockado)
uv run pytest -m "not live_judge" -v

# Calibração ao vivo nos 10 casos controlados (4 positivos + 6 pegadinhas/alucinações)
GEMINI_API_KEY="sua_chave_aqui" uv run python tests/test_judge_calibration.py --live --provider gemini
```

### 6. Execução completa no Google Colab (GPU)

Para rodar todas as arquiteturas presentes na `main`, o Juiz MCP e o relatório consolidado diretamente na GPU do Google Colab, abra o notebook via GitHub:

`https://colab.research.google.com/github/murilodlb/property-agents/blob/main/notebooks/colab_benchmark_gpu.ipynb`

> **Dica:** defina `GEMINI_API_KEY` (ou configure nos **Secrets** do Colab) na primeira célula de código antes de executar.

---

## 7. Dashboard 3D (GitHub Pages)

A pasta `docs/` é um site estático — **Imóveis RN ao Sol** — que mostra o catálogo e o benchmark sem servidor, sem chave de API e sem etapa de build (HTML + módulos ES, MapLibre GL JS 4.7.1 e Chart.js 4.4.1 por CDN com versão fixa). Todo número exibido vem de `docs/data/*.json`.

**O que a página mostra:**

- **Mapa 3D dos 800 imóveis** sobre o mapa base do OpenStreetMap (OpenFreeMap): cada imóvel é um ponto com uma coluna; a cor é o P/VP de mercado (abaixo / na média / acima da mediana de referência) e a altura é o preço por m². Imóveis com localização aproximada aparecem translúcidos e espalhados em espiral para não se sobreporem.
- **Filtros** (cidade, tipo, segmento, preço máximo, quartos, financiamento) com contador e histograma do preço por m².
- **Ficha do imóvel** com os números do anúncio, a comparação com o mercado e duas abas:
  - **Sol:** nascer e pôr do Sol, duração do dia, andares simulados e rosa de insolação por fachada. No mapa, o volume do imóvel em escala real, a sombra, o arco do Sol no dia e a luz da cena acompanham a **barra solar** (data, atalhos de equinócio e solstícios, horário e reprodução do dia em 20 s).
  - **Financiamento:** simulação SAC ou PRICE (entrada, prazo, juros), custos de aquisição e gráfico das parcelas, com o bloqueio dos imóveis da Caixa que não aceitam financiamento.
- **Tour das oportunidades:** voo guiado pelos 5 imóveis de menor P/VP, preferindo os localizados na rua.
- **Arena dos agentes:** cartões e gráfico de acerto × custo das três arquiteturas, a matriz por categoria e um **replay animado** da comunicação (usuário, agentes, servidor MCP) nas 20 perguntas, com as três arquiteturas no mesmo relógio.

- **Tema claro e escuro:** segue o tema do sistema; o botão no cabeçalho alterna, e a escolha fica salva no navegador.
- **Quanto custou construir este dashboard:** no fim da página, os tokens que o Claude Code usou para construir o site (por modelo e por categoria: entrada, escrita de cache de 5 min e de 1 h, leitura de cache e saída), as chamadas a subagentes, as compactações e o custo estimado em US$ a preço de tabela da API, com a tabela completa e a nota de método.
- **Palco da Arena:** o replay é um palco com as três arquiteturas lado a lado (constelações de agentes, mensagens, balões dos momentos, selo do juiz e placar ao vivo), com linha do tempo arrastável, velocidades e **tela cheia**. Atalhos com o palco em foco: espaço reproduz ou pausa, setas mudam de passo, F alterna a tela cheia.

A página respeita `prefers-reduced-motion` (sem voos, sem animação do dia e replay passo a passo) e, no celular, os painéis viram gavetas.

**Regenerar os dados** (a geocodificação tenta, em cascata e parando no primeiro acerto válido: número da rua (só imóveis da Caixa com número em `Lista_imoveis_RN.csv`), rua + bairro, rua, bairro e cidade; acertos de rua só valem se forem via ou edificação, com nome devolvido não vazio, do mesmo tipo (Rua, Avenida...) e com as mesmas palavras do nome pedido desde a primeira (no máximo duas a mais no fim), com a cidade no nome devolvido, dentro do RN e a até 15 km do centro da cidade (5 km para nomes muito comuns, como São/Santa/Nossa Senhora, consultados sem o bairro); consulta o Nominatim a 1 requisição por segundo e reaproveita o cache em `data/geocode_queries.json`):

```bash
uv run python data/geocode_properties.py   # data/geocode_cache.csv
uv run python -m src.export_site           # docs/data/imoveis.json, docs/data/benchmark.json e tests/js/referencia.json
uv run python tools/track_usage.py         # dev/cost/usage.md e docs/data/custo.json (retrato do uso até o momento)
```

**Ver localmente:**

```bash
python3 -m http.server 8765 --directory docs
# abra http://localhost:8765/
```

Todos os caminhos são relativos: servindo a raiz do repositório (`python3 -m http.server 8766`) a página também abre em `http://localhost:8766/docs/`, como no subcaminho do GitHub Pages.

**Testes do dashboard** (Node 21 ou mais recente, pelo *glob* no `--test`; sem dependências):

```bash
node --test 'tests/js/*.test.mjs'
```

**Publicar:** ativar o GitHub Pages é uma configuração manual do repositório — *Settings → Pages → Deploy from a branch → `main` / `/docs`*. A página fica em `https://murilodlb.github.io/property-agents/`.

**Limitações declaradas:**

- **Precisão da geocodificação:** dos 800 imóveis, **294** estão localizados na rua, **386** no centro do bairro e **120** no centro da cidade. Os dois últimos grupos aparecem translúcidos e espalhados em espiral; a posição exibida não é o endereço.
- **Altura hipotética:** o catálogo não informa a altura nem o número de andares. Na aba Sol o número de andares é uma hipótese do usuário (3 m por andar; padrão: 1 para casa, 8 para apartamento, 0 para terreno), e a pegada do volume é um quadrado com lado igual à raiz da área (entre 4 e 40 m).
- **Sombra sem vizinhos nem relevo:** o Sol e a sombra são calculados a céu aberto, com fachadas alinhadas aos pontos cardeais; prédios vizinhos e o terreno não são considerados.
- **Tempo por passo estimado no replay:** a ordem e o conteúdo das mensagens vêm dos registros do benchmark, mas a duração de cada passo é a latência total da execução dividida igualmente entre os passos, e o retorno das ferramentas não foi gravado.
- **Placar parcial proporcional ao tempo:** durante o replay, chamadas ao modelo e tokens crescem em proporção ao tempo decorrido; só os totais finais foram gravados.
- **Custo estimado, não pago:** o custo do desenvolvimento usa os preços de tabela da API em `tools/precos_modelos.json` (consultados em 9/12/2026); não considera assinatura, descontos nem ferramentas de servidor, e vale para o momento em que o script rodou.
- **Contraste da cor "sem dado" no tema claro:** 2,61:1, abaixo da meta de 3:1; foi mantida para não se confundir com o cinza de "na média".
