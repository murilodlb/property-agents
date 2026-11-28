#!/usr/bin/env bash
#SBATCH --job-name=property-agents-bench
#SBATCH --output=logs/%j.out
#SBATCH --error=logs/%j.err
#SBATCH --partition=gpu-4-a100
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=8
#SBATCH --mem=32G
#SBATCH --gres=gpu:1
#SBATCH --time=06:00:00

# =============================================================================
# Property Agents (RN) — Headless SLURM HPC Benchmark Runner
# =============================================================================
# Usage (defaults to local Ollama judge gemma4:31b on HPC GPU):
#   mkdir -p logs
#   sbatch headless.sh
#
# Or override parameters at submission time without editing this file:
#   sbatch --export=ALL,JUDGE_PROVIDER=gemini,GEMINI_API_KEY="AIza...",JUDGE_MIN_DELAY_SECONDS=4.0 headless.sh
#
# Quick smoke test (1 system, 3 questions):
#   sbatch --export=ALL,SISTEMAS="langgraph_unico",PERGUNTAS_IDS="1 8 12" headless.sh
#
# Copy results back to your local machine after completion:
#   scp -r <user>@<hpc-host>:/path/to/property-agents/results ./hpc_results
# =============================================================================

set -euo pipefail

# =============================================================================
# CONFIGURABLE PARAMETERS (EDIT HERE OR PASS VIA --export / .env)
# =============================================================================

# 1. Frontier Judge API Key & Rate-Limit Settings
GEMINI_API_KEY="${GEMINI_API_KEY:-COLOQUE_SUA_CHAVE_GEMINI_AQUI}"
JUDGE_PROVIDER="${JUDGE_PROVIDER:-ollama}"             # ollama | gemini | openai_compatible
JUDGE_MODEL="${JUDGE_MODEL:-gemma4:31b}"               # non-Qwen with native tool calling (e.g. gemma4:31b, gemma4:26b)
JUDGE_BASE_URL="${JUDGE_BASE_URL:-}"                   # e.g. https://api.groq.com/openai/v1
JUDGE_API_KEY="${JUDGE_API_KEY:-}"                     # used when JUDGE_PROVIDER=openai_compatible
JUDGE_MIN_DELAY_SECONDS="${JUDGE_MIN_DELAY_SECONDS:-0.0}"
JUDGE_NUM_CTX="${JUDGE_NUM_CTX:-16384}"
JUDGE_TIMEOUT_SECONDS="${JUDGE_TIMEOUT_SECONDS:-300}"
SKIP_JUDGE="${SKIP_JUDGE:-false}"                      # true = offline auto-check only

# 2. Local Agent Model & Fair-Comparison Parameters (Ollama on HPC GPU)
AGENT_MODEL="${AGENT_MODEL:-qwen3:8b}"
AGENT_TEMPERATURE="${AGENT_TEMPERATURE:-0.0}"
AGENT_SEED="${AGENT_SEED:-42}"
AGENT_NUM_CTX="${AGENT_NUM_CTX:-16384}"
AGENT_NUM_PREDICT="${AGENT_NUM_PREDICT:-3072}"
AGENT_REASONING="${AGENT_REASONING:-false}"
AGENT_MAX_CHAMADAS_AGENTE="${AGENT_MAX_CHAMADAS_AGENTE:-8}"
AGENT_MAX_REVISOES="${AGENT_MAX_REVISOES:-1}"
AGENT_MAX_DELEGACOES="${AGENT_MAX_DELEGACOES:-4}"
AGENT_TIMEOUT_SECONDS="${AGENT_TIMEOUT_SECONDS:-600}"

# 3. Benchmark Scope & Output Paths (relative to repo root or absolute)
SISTEMAS="${SISTEMAS:-langgraph_unico langgraph_verificador langgraph_supervisor}"
PERGUNTAS_IDS="${PERGUNTAS_IDS:-$(seq -s ' ' 1 20)}"
RESUME="${RESUME:-true}"
RESULTS_DIR="${RESULTS_DIR:-results}"

# 4. HPC User-Space Paths & Port Isolation
OLLAMA_MODELS_DIR="${OLLAMA_MODELS_DIR:-${SCRATCH:-$HOME/.ollama}/ollama_models}"
OLLAMA_PORT="${OLLAMA_PORT:-$((11434 + (${SLURM_JOB_ID:-0} % 1000)))}"
OLLAMA_BIN="${OLLAMA_BIN:-}"                           # optional explicit path to ollama binary

# Optional HPC modules (uncomment if your cluster requires them):
# module purge
# module load cuda
# module load ollama

# =============================================================================
# ENVIRONMENT SETUP & .env FALLBACK
# =============================================================================

REPO_DIR="${SLURM_SUBMIT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
cd "$REPO_DIR"

mkdir -p logs "$RESULTS_DIR" "$OLLAMA_MODELS_DIR"
RESULTS_ABS_DIR="$(cd "$RESULTS_DIR" && pwd)"

_read_dotenv_var() {
    local target_key="$1"
    local env_file="$REPO_DIR/.env"
    [[ -f "$env_file" ]] || return 0
    while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
        local line="${raw_line#"${raw_line%%[![:space:]]*}"}"
        [[ -z "$line" || "$line" == \#* ]] && continue
        [[ "$line" == export\ * ]] && line="${line#export }"
        [[ "$line" != *=* ]] && continue
        local k="${line%%=*}"
        local v="${line#*=}"
        k="${k//[[:space:]]/}"
        v="${v#"${v%%[![:space:]]*}"}"
        v="${v%"${v##*[![:space:]]}"}"
        if [[ "$k" == "$target_key" ]]; then
            if [[ ${#v} -ge 2 && (( "$v" == \"*\" ) || ( "$v" == \'*\' )) ]]; then
                v="${v:1:${#v}-2}"
            else
                v="${v%% #*}"
                v="${v%"${v##*[![:space:]]}"}"
            fi
            printf '%s' "$v"
            return 0
        fi
    done < "$env_file"
}

if [[ -z "$GEMINI_API_KEY" || "$GEMINI_API_KEY" == *COLOQUE_SUA_CHAVE* ]]; then
    _dotenv_gemini="$(_read_dotenv_var GEMINI_API_KEY || true)"
    if [[ -n "$_dotenv_gemini" ]]; then
        GEMINI_API_KEY="$_dotenv_gemini"
    fi
fi
if [[ -z "$JUDGE_API_KEY" ]]; then
    JUDGE_API_KEY="$(_read_dotenv_var JUDGE_API_KEY || true)"
fi
if [[ -z "$JUDGE_BASE_URL" ]]; then
    JUDGE_BASE_URL="$(_read_dotenv_var JUDGE_BASE_URL || true)"
fi

if [[ -n "$GEMINI_API_KEY" && "$GEMINI_API_KEY" != *COLOQUE_SUA_CHAVE* ]]; then
    export GEMINI_API_KEY
fi
export JUDGE_PROVIDER JUDGE_MODEL JUDGE_MIN_DELAY_SECONDS JUDGE_NUM_CTX JUDGE_TIMEOUT_SECONDS
[[ -n "$JUDGE_BASE_URL" ]] && export JUDGE_BASE_URL
[[ -n "$JUDGE_API_KEY" ]] && export JUDGE_API_KEY

export OLLAMA_URL="http://127.0.0.1:${OLLAMA_PORT}"
export OLLAMA_HOST="127.0.0.1:${OLLAMA_PORT}"
export OLLAMA_MODELS="$OLLAMA_MODELS_DIR"
export OLLAMA_FLASH_ATTENTION=1
export MPLBACKEND="Agg"

export AGENT_MODEL AGENT_TEMPERATURE AGENT_SEED AGENT_NUM_CTX AGENT_NUM_PREDICT
export AGENT_REASONING AGENT_MAX_CHAMADAS_AGENTE AGENT_MAX_REVISOES
export AGENT_MAX_DELEGACOES AGENT_TIMEOUT_SECONDS

echo "==================================================================="
echo "Property Agents (RN) — SLURM Headless Benchmark"
echo "Host:         $(hostname)"
echo "SLURM Job ID: ${SLURM_JOB_ID:-local}"
echo "CUDA Devices: ${CUDA_VISIBLE_DEVICES:-unset}"
echo "Repo Dir:     $REPO_DIR"
echo "Results Dir:  $RESULTS_ABS_DIR"
echo "Ollama URL:   $OLLAMA_URL (models: $OLLAMA_MODELS_DIR)"
echo "Agent Model:  $AGENT_MODEL"
echo "Judge:        $JUDGE_PROVIDER / $JUDGE_MODEL (delay=${JUDGE_MIN_DELAY_SECONDS}s, skip=$SKIP_JUDGE)"
echo "==================================================================="

if command -v nvidia-smi >/dev/null 2>&1; then
    nvidia-smi || echo "AVISO: nvidia-smi retornou erro."
else
    echo "AVISO: nvidia-smi não encontrado no PATH."
fi

# =============================================================================
# PYTHON ENVIRONMENT (uv + nvidia-ml-py)
# =============================================================================

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/ollama/bin:$PATH"

if ! command -v uv >/dev/null 2>&1; then
    echo "[setup] Instalando uv em user-space..."
    curl -LsSf https://astral.sh/uv/install.sh | sh
fi

echo "[setup] Sincronizando .venv com uv..."
uv sync --python 3.12
uv pip install --python .venv/bin/python nvidia-ml-py

VENV_PYTHON="$REPO_DIR/.venv/bin/python"
"$VENV_PYTHON" -c "
import sys, matplotlib, pynvml
pynvml.nvmlInit()
print(f'Python {sys.version.split()[0]} | matplotlib {matplotlib.__version__} | GPUs pynvml: {pynvml.nvmlDeviceGetCount()}')
"

# =============================================================================
# USER-SPACE OLLAMA SETUP & LIFECYCLE
# =============================================================================

if [[ -z "$OLLAMA_BIN" ]]; then
    if command -v ollama >/dev/null 2>&1; then
        OLLAMA_BIN="$(command -v ollama)"
    elif [[ -x "$HOME/.local/ollama/bin/ollama" ]]; then
        OLLAMA_BIN="$HOME/.local/ollama/bin/ollama"
    fi
fi

if [[ -z "$OLLAMA_BIN" || ! -x "$OLLAMA_BIN" ]]; then
    echo "[ollama] Binário não encontrado; instalando Ollama em $HOME/.local/ollama (sem sudo)..."
    mkdir -p "$HOME/.local/ollama"
    if command -v zstd >/dev/null 2>&1; then
        curl -fL "https://ollama.com/download/ollama-linux-amd64.tar.zst" \
            | tar -I zstd -xf - -C "$HOME/.local/ollama"
    else
        curl -fL "https://ollama.com/download/ollama-linux-amd64.tgz" \
            | tar -xzf - -C "$HOME/.local/ollama"
    fi
    OLLAMA_BIN="$HOME/.local/ollama/bin/ollama"
fi

if [[ ! -x "$OLLAMA_BIN" ]]; then
    echo "ERRO: Ollama não disponível em '$OLLAMA_BIN'. Carregue via 'module load ollama' ou defina OLLAMA_BIN." >&2
    exit 1
fi

OLLAMA_PID=""
cleanup() {
    if [[ -n "${OLLAMA_PID:-}" ]] && kill -0 "$OLLAMA_PID" 2>/dev/null; then
        echo "[ollama] Encerrando servidor Ollama (PID=$OLLAMA_PID)..."
        kill "$OLLAMA_PID" 2>/dev/null || true
        wait "$OLLAMA_PID" 2>/dev/null || true
    fi
}
trap cleanup EXIT INT TERM

_ollama_alive() {
    curl -sf "${OLLAMA_URL}/api/tags" >/dev/null 2>&1
}

if ! _ollama_alive; then
    OLLAMA_LOG="$RESULTS_ABS_DIR/ollama-${SLURM_JOB_ID:-local}.log"
    echo "[ollama] Iniciando 'ollama serve' na porta $OLLAMA_PORT (log: $OLLAMA_LOG)..."
    "$OLLAMA_BIN" serve >"$OLLAMA_LOG" 2>&1 &
    OLLAMA_PID=$!

    for _ in $(seq 1 60); do
        if _ollama_alive; then
            break
        fi
        sleep 1
    done
    if ! _ollama_alive; then
        echo "ERRO: Servidor Ollama não respondeu em ${OLLAMA_URL}/api/tags. Verifique $OLLAMA_LOG." >&2
        exit 1
    fi
    echo "[ollama] Servidor pronto."
else
    echo "[ollama] Servidor Ollama já ativo em $OLLAMA_URL."
fi

echo "[ollama] Garantindo modelo '$AGENT_MODEL'..."
"$OLLAMA_BIN" pull "$AGENT_MODEL"

"$VENV_PYTHON" -c "
import os, requests
url = os.environ['OLLAMA_URL']
model = os.environ['AGENT_MODEL']
requests.post(
    f'{url}/api/generate',
    json={'model': model, 'prompt': 'ok', 'stream': False, 'options': {'num_predict': 4}},
    timeout=180,
).raise_for_status()
ps = requests.get(f'{url}/api/ps', timeout=10).json()
for m in ps.get('models', []):
    tot = m.get('size', 0) / (1024**2)
    vram = m.get('size_vram', 0) / (1024**2)
    print(f'[ollama] Modelo ativo: {m.get(\"name\")} | Total={tot:.0f} MB | VRAM={vram:.0f} MB')
"

# =============================================================================
# STAGE 1: AGENT EXECUTION (src.run_agents)
# =============================================================================

read -r -a SISTEMAS_ARR <<< "$SISTEMAS"
read -r -a PERGUNTAS_ARR <<< "$PERGUNTAS_IDS"

EXECUTIONS_PATH="$RESULTS_ABS_DIR/executions.jsonl"
TRAJECTORIES_PATH="$RESULTS_ABS_DIR/trajetorias.jsonl"
AMBIENTE_PATH="$RESULTS_ABS_DIR/ambiente.json"
BENCHMARK_CSV_PATH="$RESULTS_ABS_DIR/benchmark_60_execucoes.csv"

RUN_AGENTS_ARGS=(
    -m src.run_agents
    --sistemas "${SISTEMAS_ARR[@]}"
    --perguntas "${PERGUNTAS_ARR[@]}"
    --output "$EXECUTIONS_PATH"
    --trajetorias "$TRAJECTORIES_PATH"
    --ambiente "$AMBIENTE_PATH"
    --model "$AGENT_MODEL"
)
if [[ "$RESUME" == "true" ]]; then
    RUN_AGENTS_ARGS+=(--resume)
fi

echo "[etapa 1/3] Executando agentes (${#SISTEMAS_ARR[@]} sistemas x ${#PERGUNTAS_ARR[@]} perguntas)..."
"$VENV_PYTHON" "${RUN_AGENTS_ARGS[@]}"

# =============================================================================
# STAGE 2: AUTOMATIC + FRONTIER JUDGE EVALUATION (src.metrics)
# =============================================================================

METRICS_ARGS=(
    -m src.metrics
    --input "$EXECUTIONS_PATH"
    --output "$BENCHMARK_CSV_PATH"
)

if [[ "$SKIP_JUDGE" == "true" ]]; then
    echo "[etapa 2/3] Avaliando métricas em modo offline (--skip-judge)..."
    METRICS_ARGS+=(--skip-judge)
else
    if [[ "$JUDGE_PROVIDER" == "gemini" ]]; then
        if [[ -z "${GEMINI_API_KEY:-}" || "$GEMINI_API_KEY" == *COLOQUE_SUA_CHAVE* ]]; then
            echo "ERRO: GEMINI_API_KEY não configurada. Defina no cabeçalho de headless.sh, via --export ou em .env." >&2
            exit 1
        fi
    elif [[ "$JUDGE_PROVIDER" == "openai_compatible" && -z "${JUDGE_API_KEY:-}" ]]; then
        echo "ERRO: JUDGE_API_KEY não configurada para JUDGE_PROVIDER=openai_compatible." >&2
        exit 1
    elif [[ "$JUDGE_PROVIDER" == "ollama" ]]; then
        echo "[ollama] Descarregando '$AGENT_MODEL' da VRAM para liberar memória ao juiz..."
        "$VENV_PYTHON" -c "
import os, requests
url = os.environ['OLLAMA_URL']
requests.post(
    f'{url}/api/generate',
    json={'model': os.environ['AGENT_MODEL'], 'keep_alive': 0},
    timeout=30,
)
" || true
        echo "[ollama] Garantindo modelo juiz '$JUDGE_MODEL'..."
        "$OLLAMA_BIN" pull "$JUDGE_MODEL"
        "$VENV_PYTHON" -c "
import os, sys, requests
url = os.environ['OLLAMA_URL']
model = os.environ['JUDGE_MODEL']
show = requests.post(f'{url}/api/show', json={'model': model}, timeout=30)
show.raise_for_status()
caps = [str(c).lower() for c in (show.json().get('capabilities') or [])]
if 'tools' not in caps:
    print(
        f'ERRO: O modelo Ollama {model!r} não possui suporte nativo a tool calling '
        f'(capabilities={caps}). Modelos como gemma3:27b não suportam tools no Ollama; '
        f'use gemma4:31b ou gemma4:26b.',
        file=sys.stderr,
    )
    sys.exit(1)
requests.post(
    f'{url}/api/generate',
    json={'model': model, 'prompt': 'ok', 'stream': False, 'options': {'num_predict': 4}},
    timeout=300,
).raise_for_status()
ps = requests.get(f'{url}/api/ps', timeout=10).json()
for m in ps.get('models', []):
    tot = m.get('size', 0) / (1024**2)
    vram = m.get('size_vram', 0) / (1024**2)
    print(f'[ollama] Juiz ativo: {m.get(\"name\")} | Total={tot:.0f} MB | VRAM={vram:.0f} MB | caps={caps}')
"
    fi

    METRICS_ARGS+=(
        --provider "$JUDGE_PROVIDER"
        --model "$JUDGE_MODEL"
        --delay "$JUDGE_MIN_DELAY_SECONDS"
    )
    if [[ "$RESUME" == "true" ]]; then
        METRICS_ARGS+=(--resume)
    fi
    echo "[etapa 2/3] Avaliando métricas com Juiz MCP ($JUDGE_PROVIDER / $JUDGE_MODEL, delay=${JUDGE_MIN_DELAY_SECONDS}s)..."
fi

"$VENV_PYTHON" "${METRICS_ARGS[@]}"

# =============================================================================
# STAGE 3: REPORT, PLOTS & ARCHIVE FOR SCP (src.report)
# =============================================================================

echo "[etapa 3/3] Gerando relatório consolidado, CSVs e gráfico acerto_vs_custo.png..."
"$VENV_PYTHON" -m src.report --input "$BENCHMARK_CSV_PATH" --out-dir "$RESULTS_ABS_DIR"

ARCHIVE_PATH="$RESULTS_ABS_DIR/benchmark_results.tar.gz"
ARCHIVE_ITEMS=()
for fname in \
    executions.jsonl \
    trajetorias.jsonl \
    ambiente.json \
    benchmark_60_execucoes.csv \
    benchmark_summary.md \
    divergencias_auditoria_manual.csv \
    erros_por_pergunta.csv \
    acerto_vs_custo.png \
    acerto_vs_custo.csv
do
    if [[ -f "$RESULTS_ABS_DIR/$fname" ]]; then
        ARCHIVE_ITEMS+=("$fname")
    fi
done

if [[ ${#ARCHIVE_ITEMS[@]} -gt 0 ]]; then
    tar -czf "$ARCHIVE_PATH" -C "$RESULTS_ABS_DIR" "${ARCHIVE_ITEMS[@]}"
fi

echo "==================================================================="
echo "Benchmark concluído com sucesso!"
ls -lh "$RESULTS_ABS_DIR"
echo ""
echo "Para copiar os resultados para sua máquina local via scp:"
echo "  scp -r $(whoami)@$(hostname):${RESULTS_ABS_DIR} ./hpc_results"
echo "  # ou apenas o pacote compactado:"
echo "  scp $(whoami)@$(hostname):${ARCHIVE_PATH} ."
echo "==================================================================="
