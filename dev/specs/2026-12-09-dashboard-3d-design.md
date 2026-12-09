# Dashboard 3D "Imóveis RN ao Sol" — Design

Data: 2026-12-09 · Branch: `feat/dashboard-3d-github-pages`

## 1. Objetivo

Publicar no GitHub Pages uma página estática, interativa e didática que leva o projeto Property Agents um passo além: um mapa 3D dos 801 imóveis reais do RN com simulador de Sol e sombra, e, como segunda seção, o benchmark das três arquiteturas de agentes com replay das execuções gravadas.

Critérios de sucesso:

- A página abre em `https://murilodlb.github.io/property-agents/` sem servidor, sem chave de API e sem etapa de build.
- O usuário consegue, em menos de um minuto e sem instruções, selecionar um imóvel e ver o Sol e a sombra mudarem ao arrastar a hora.
- Todo número exibido vem do catálogo ou dos resultados gravados; nada é inventado, e a precisão da localização é declarada.
- As novas ferramentas MCP têm testes e não alteram o comportamento das 6 existentes.

## 2. Restrições

- **Estático:** GitHub Pages não executa o servidor MCP nem o Ollama. Dados são pré-computados em JSON; cálculos interativos (Sol, financiamento) rodam em JavaScript no navegador.
- **Sem coordenadas no catálogo:** `data/real_properties.csv` tem `title` (rua), `neighborhood` e `city`. São 252 pares cidade/bairro em 42 cidades.
- **Sem altura de edificação:** não há número de andares. 592 casas, 130 terrenos, 78 apartamentos.
- **Deploy pela branch:** Pages em "Deploy from a branch" → `main` / `/docs`. Ativar exige admin no repositório `murilodlb/property-agents` (ação manual, fora do escopo do código).

## 3. Estrutura de arquivos

```text
docs/                         # raiz publicada pelo GitHub Pages
├── .nojekyll
├── index.html
├── css/styles.css
├── js/
│   ├── main.js               # inicialização e estado compartilhado
│   ├── mapa.js               # MapLibre: camadas, extrusão, seleção, voo guiado
│   ├── sol.js                # posição solar, sombra, rosa de insolação (puro, testável)
│   ├── painel.js             # filtros e ficha do imóvel
│   ├── financiamento.js      # SAC/PRICE (porta de simular_compra_financiamento)
│   └── arena.js              # gráficos do benchmark e replay
└── data/
    ├── imoveis.json          # gerado
    └── benchmark.json        # gerado
data/
├── geocode_properties.py     # geocodificação com cache
└── geocode_cache.csv         # versionado
src/
├── geo.py                    # carga das coordenadas, haversine, posição solar
└── export_site.py            # gera docs/data/*.json
tools/track_usage.py          # rastreio de tokens da sessão de desenvolvimento
dev/
├── specs/                    # este documento
├── plans/                    # plano de implementação
└── cost/usage.md             # relatório de custo
```

Bibliotecas no navegador, via CDN com versão fixa: MapLibre GL JS, SunCalc e Chart.js. Tiles vetoriais do OpenFreeMap (gratuito, sem chave).

## 4. Pipeline de dados

### 4.1 Geocodificação (`data/geocode_properties.py`)

- Para cada imóvel, consulta o Nominatim com `rua, bairro, cidade, RN, Brasil`. Se não houver resultado dentro do RN, consulta `bairro, cidade, RN`; se ainda falhar, `cidade, RN`.
- Grava em `data/geocode_cache.csv`: `prop_id, lat, lon, precisao_geo`, com `precisao_geo ∈ {rua, bairro, cidade}`.
- Respeita a política do Nominatim: 1 requisição por segundo, `User-Agent` genérico do projeto, cache por consulta para não repetir chamadas. Reexecutar o script só consulta o que falta.
- Pontos com precisão `bairro` ou `cidade` recebem um deslocamento determinístico (derivado do hash do `prop_id`, raio de até 250 m para bairro e 800 m para cidade) para não se empilharem.
- Resultados fora da caixa delimitadora do RN são rejeitados.

### 4.2 Exportação (`src/export_site.py`)

- `docs/data/imoveis.json`: uma entrada por imóvel, usando `src.catalog.load_catalog` para que valuation e P/VP sejam idênticos aos do servidor MCP. Campos: id, fonte, segmento, tipo, cidade, bairro, título, preço, avaliação, desconto, área, quartos, banheiros, vagas, preço/m², referência de mercado/m², P/VP de mercado, status de valuation, aceita financiamento, modalidade, url, lat, lon, precisao_geo.
- `docs/data/benchmark.json`: resumo por sistema (acerto, alucinação, chamadas, latência, tokens), matriz categoria × sistema, e, por pergunta × sistema, o texto da pergunta, a resposta, o veredito do juiz, as ferramentas usadas e os passos da trajetória. Fontes: `hpc_results/benchmark_60_execucoes.csv`, `hpc_results/executions.jsonl`, `hpc_results/trajetorias.jsonl` e `src/questions.py`.
- Comando: `uv run python -m src.export_site`. Os JSON gerados são versionados.

## 5. Ferramentas MCP

Análise das 6 atuais: cobrem busca, ficha, comparação, valuation, financiamento e estatísticas, todas tabulares. Lacuna: nenhuma responde perguntas espaciais ou de insolação.

Novas (em `mcp_server/server.py`, lógica em `src/geo.py`):

| Ferramenta | Entrada | Saída |
|---|---|---|
| `localizar_imovel` | `imovel_id` | latitude, longitude, `precisao_geo`, aviso quando a precisão não for `rua` |
| `buscar_proximos` | `imovel_id` ou (`latitude`, `longitude`), `raio_km` (padrão 2, máx. 50), filtros opcionais `tipo_imovel` e `preco_maximo` | total e até 5 imóveis ordenados por distância, com `distancia_km` |
| `insolacao_imovel` | `imovel_id`, `data` (AAAA-MM-DD), `hora` opcional (HH:MM, horário de Brasília) | nascer, pôr e duração do dia; azimute e elevação na hora pedida; horas de sol direto por fachada (N, L, S, O); aviso de precisão |

Aprimoramento: `buscar_imoveis` ganha `area_minima` e `deslocamento` (paginação), ambos opcionais com padrão neutro, de modo que chamadas existentes retornam exatamente o mesmo resultado.

Regras:

- Erros seguem o padrão atual: dicionário com mensagem `ERRO ...` e instrução de correção, sem exceção.
- A posição solar em Python é implementada em `src/geo.py` com o mesmo algoritmo do SunCalc, sem nova dependência. Um teste compara Python e valores de referência conhecidos para Natal.
- "Horas de sol por fachada": amostragem a cada 10 minutos entre nascer e pôr; uma fachada recebe sol direto quando o ângulo entre o azimute solar e a normal da fachada é menor que 90°. Não considera obstruções vizinhas; a saída declara isso.
- O recurso `estoque://esquema` é atualizado com os novos campos e ferramentas.
- O benchmark de 60 execuções não é reexecutado; as novas ferramentas não entram na suíte de perguntas.

## 6. Página

Página única com duas seções em rolagem: **Mapa** (tela cheia) e **Arena dos agentes**.

### 6.1 Mapa 3D

- Estilo escuro e dessaturado; edifícios do OpenStreetMap extrudados em cinza onde houver dado.
- Cada imóvel é uma coluna extrudada: altura proporcional ao preço/m² (limitada ao percentil 95), cor pelo P/VP de mercado em escala divergente (abaixo do mercado → verde-azulado, no mercado → neutro, acima → laranja). Imóveis sem P/VP ficam em cinza.
- Colunas com `precisao_geo ≠ rua` têm base mais larga e translúcida, sinalizando localização aproximada; a ficha repete o aviso em texto.
- Câmera inicial enquadra a Grande Natal com inclinação de 55°. Controles de órbita, zoom e botão "ver o RN inteiro".
- Clique seleciona um imóvel: ele ganha destaque, os demais esmaecem, a câmera voa até ele e a ficha abre.

### 6.2 Painéis

- **Filtros (esquerda):** cidade, tipo, segmento (Caixa/imobiliária), faixa de preço, quartos mínimos, aceita financiamento. Contador "N de 801" e mini-histograma de preço/m² do conjunto filtrado.
- **Ficha (direita):** dados cadastrais, indicadores de valuation, link para o anúncio original, abas **Sol** e **Financiamento**.
- **Legenda** fixa de cor e altura.

### 6.3 Simulador solar

- Controles: data (com atalhos para solstícios e equinócios), hora (slider de 0 a 24 h) e botão reproduzir (um dia em cerca de 20 s).
- Efeitos sincronizados: direção e intensidade da luz do mapa, cor do céu, arco da trajetória do Sol desenhado sobre o imóvel selecionado com o Sol como ponto móvel, e polígono de sombra projetado no chão.
- A sombra é a projeção geométrica do volume do imóvel: pegada quadrada com lado `√área` (limitado a 40 m) deslocada por `altura / tan(elevação)` na direção oposta ao azimute. Sem sombra quando o Sol está abaixo do horizonte.
- Altura do volume: `andares × 3 m`. Padrão 1 para casa, 0 para terreno (sem sombra, só o arco) e 8 para apartamento; um controle de 1 a 30 andares permite simular. O texto deixa claro que a altura é uma hipótese do usuário.
- Aba Sol da ficha: nascer, pôr, duração do dia e rosa de insolação (horas de sol direto por fachada N/L/S/O) para a data escolhida.
- Os cálculos ficam em `js/sol.js` como funções puras; os mesmos casos de referência dos testes Python são verificados no navegador.

### 6.4 Voo guiado

Botão "Tour das oportunidades": a câmera percorre os 5 imóveis com menor P/VP de mercado entre os que têm `precisao_geo = rua`, parando alguns segundos em cada um com uma legenda curta. Se houver menos de 5 com precisão `rua`, a lista é completada com os de precisão `bairro`. Pode ser interrompido a qualquer momento.

### 6.5 Simulador de financiamento

Aba da ficha com entrada (%), prazo, taxa de juros e sistema SAC ou PRICE. Mostra primeira e última parcela, total de juros, desembolso inicial (entrada, ITBI/registro de 4,5% e comissão de leilão de 5% quando aplicável) e um gráfico da evolução das parcelas. Imóveis com `aceita_financiamento = False` exibem o bloqueio, como a ferramenta MCP. As fórmulas são portadas de `simular_compra_financiamento`; os valores são conferidos contra a ferramenta para três imóveis.

### 6.6 Arena dos agentes

- Três cartões (um por arquitetura) com acerto, alucinação, latência média e tokens, mais um diagrama pequeno do grafo de cada uma.
- Gráfico acerto × custo (tokens e latência) e matriz categoria × sistema.
- **Replay animado da comunicação:** o usuário escolhe uma das 20 perguntas e as três arquiteturas aparecem lado a lado, cada uma com seu grafo desenhado em SVG: nós para o usuário, cada agente (agente único; gerador e verificador; supervisor e três especialistas) e o servidor MCP com as ferramentas chamadas.
  - Cada mensagem é um pulso que percorre a aresta entre dois nós: pergunta do usuário, delegação do supervisor com a instrução, chamada de ferramenta com os argumentos, retorno da ferramenta, relatório do especialista, veredito do verificador (aprovado ou reprovado, com os problemas apontados), pedido de revisão e resposta final. O nó ativo fica em destaque e os inativos esmaecem.
  - Abaixo dos grafos, uma linha do tempo compartilhada com reproduzir/pausar, avançar passo a passo, controle de velocidade e arraste. As três arquiteturas correm sobre o mesmo relógio, de modo que se vê quem termina primeiro; contadores de chamadas ao modelo, chamadas de ferramenta e tokens sobem durante a animação.
  - Ao lado de cada grafo, um registro em texto do passo atual (quem falou com quem e o quê), para que a animação não seja a única forma de ler a execução.
  - Ao final aparecem a resposta e o veredito do juiz. Os `imovel_id` citados viram links que levam o mapa até o imóvel.
  - **Fidelidade aos dados:** `trajetorias.jsonl` registra a ordem das chamadas de ferramenta (com agente e argumentos), as delegações e relatórios do supervisor, os vereditos do verificador e o número de chamadas por agente; `executions.jsonl` registra latência e tokens totais. Não há horário por passo nem o conteúdo retornado pelas ferramentas. Portanto a ordem e o conteúdo das mensagens são reais, a duração de cada passo é a latência total dividida igualmente entre os passos, e o pulso de retorno da ferramenta não mostra conteúdo. A página declara isso em uma nota. Quando a ordem relativa entre chamadas de agentes diferentes não é determinável pelo registro, segue-se a ordem das delegações.
  - Com `prefers-reduced-motion`, o replay não reproduz sozinho e avança apenas passo a passo, sem pulsos.

### 6.7 Princípios de Gestalt

| Princípio | Aplicação |
|---|---|
| Figura-fundo | Mapa escuro e dessaturado; apenas os dados têm cor. Seleção esmaece o resto. |
| Similaridade | Uma única escala de cor para P/VP em mapa, histograma, ficha e arena; uma cor fixa por arquitetura. |
| Proximidade | Controles agrupados por tarefa: filtrar, inspecionar, simular. |
| Região comum | Cada grupo em um painel com fundo próprio; abas dentro da ficha. |
| Continuidade | Arco solar e linha do tempo; passos do replay ligados por uma linha. |
| Destino comum | Sol, sombra, luz e céu se movem juntos; colunas filtradas saem juntas. |
| Ponto focal | Imóvel selecionado em destaque com contorno; um único botão de ação primária por painel. |
| Fechamento | Rosa de insolação e arco solar parcial lidos como formas completas. |

### 6.8 Acessibilidade e responsividade

- Contraste AA nos textos; a escala de cor é distinguível para daltonismo e sempre acompanhada de valor numérico.
- Controles operáveis por teclado; `prefers-reduced-motion` desliga animações de câmera e reprodução automática.
- Em telas estreitas, os painéis viram gavetas inferiores e o mapa mantém a tela cheia.

## 7. Tratamento de erros

- Falha ao carregar tiles ou WebGL indisponível: a página mostra uma mensagem e mantém a Arena e uma tabela dos imóveis filtrados.
- Falha ao carregar um JSON: mensagem no painel correspondente, sem quebrar o restante.
- Filtro sem resultado: estado vazio com botão para limpar filtros.
- Imóvel sem coordenada (geocodificação falhou em todos os níveis): fica fora do mapa e é contado em uma nota "N imóveis sem localização".

## 8. Testes

- **pytest:** `src/geo.py` (haversine, posição solar contra valores de referência, horas por fachada), as três novas ferramentas e os novos parâmetros de `buscar_imoveis` (incluindo que chamadas antigas não mudam), `src/export_site.py` (esquema, contagem de 801, coordenadas dentro do RN) e o script de geocodificação com o Nominatim simulado.
- **Navegador:** carregamento sem erros no console, seleção de imóvel, slider solar movendo luz e sombra, filtros, tour, simulador de financiamento conferido contra a ferramenta e replay de uma pergunta. Verificação em largura de desktop e de celular.
- A suíte existente (`uv run pytest -m "not live_judge"`) continua passando.

## 9. Rastreamento de custo do desenvolvimento

`tools/track_usage.py` lê os transcripts JSONL da sessão em `~/.claude/projects/` (incluindo os de subagentes) e agrega, por modelo: tokens de entrada, de saída, de escrita e de leitura de cache; número de requisições; número de chamadas a subagentes; e número de compactações (resets da janela de contexto). Gera `dev/cost/usage.md` com os totais e uma estimativa em dólares a partir de uma tabela de preços editável no próprio script. É executado a cada marco e ao final.

## 10. Fora do escopo

- Reexecutar o benchmark ou adicionar perguntas sobre as novas ferramentas.
- Agente ou LLM rodando no navegador.
- Sombras reais entre edifícios vizinhos e relevo.
- Altura real das edificações.
- Ativar o GitHub Pages nas configurações do repositório.
