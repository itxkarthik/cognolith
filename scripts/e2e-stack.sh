#!/usr/bin/env bash
# Runs the full Cognolith stack (PostgreSQL, Mailpit, backend, frontend, Ollama) for the
# Playwright suite. CI and local runs share it, so a failure reproduces with the same steps.
#
#   scripts/e2e-stack.sh up     build, start, and wait until the app and both models are ready
#   scripts/e2e-stack.sh down   save each service's log to $E2E_LOG_DIR, then stop and remove the containers
#
# Locally this is the same compose project as `docker compose up`: the tests sign up throwaway
# accounts in that stack's database.
#
# CI adds .github/e2e/docker-compose.ci.yml through COMPOSE_FILE (build cache, cached models).
set -euo pipefail

backend_url="${BACKEND_URL:-http://127.0.0.1:3000}"
frontend_url="${E2E_BASE_URL:-http://localhost:8080}"
log_dir="${E2E_LOG_DIR:-.e2e/logs}"
compose=(docker compose --profile ai)

# Every test signs up a fresh account and retries sign up again; the stack's default is 5 an hour.
# Set here rather than in CI only, so local runs behave the same.
export SIGNUP_RATE_LIMIT="${SIGNUP_RATE_LIMIT:-1000/hour}"

# Polls until the command succeeds; gives up after $1 seconds.
wait_for() {
  local seconds=$1 label=$2
  shift 2
  local deadline=$((SECONDS + seconds))
  until "$@"; do
    if ((SECONDS >= deadline)); then
      echo "::error::Timed out after ${seconds}s waiting for ${label}"
      return 1
    fi
    sleep 5
  done
  echo "Ready: ${label}"
}

models_pulled() {
  local state
  state=$(docker inspect --format '{{.State.Status}}:{{.State.ExitCode}}' cognolith-ollama-models 2>/dev/null) || return 1
  if [[ $state == exited:* && $state != exited:0 ]]; then
    # A failed pull will not recover; stop waiting and show why
    "${compose[@]}" logs --no-color ollama-models >&2
    echo "::error::Pulling the Ollama models failed (${state})"
    exit 1
  fi
  [[ $state == exited:0 ]]
}

# Ready with both models installed, not only reachable
backend_ready() {
  curl --fail --silent "${backend_url}/health/ready" | grep -q '"missing_models":\[\]'
}

frontend_ready() {
  curl --fail --silent --output /dev/null "${frontend_url}/auth/login"
}

case "${1:-}" in
  up)
    # Docker Hub sometimes answers a pull with a 5xx; it passes on a later try. Starting again is
    # safe, since compose keeps what is already up. A real build error fails all three tries.
    for attempt in 1 2 3; do
      "${compose[@]}" up --build --detach && break
      if ((attempt == 3)); then
        echo "::error::Starting the stack failed three times"
        exit 1
      fi
      echo "::warning::Starting the stack failed (attempt ${attempt} of 3); retrying in $((attempt * 30))s"
      sleep $((attempt * 30))
    done
    wait_for "${MODEL_TIMEOUT:-1800}" "Ollama models" models_pulled
    wait_for 300 "backend with models" backend_ready
    wait_for 300 "frontend" frontend_ready
    ;;
  down)
    mkdir -p "$log_dir"
    for service in $("${compose[@]}" config --services); do
      "${compose[@]}" logs --no-color --timestamps "$service" >"${log_dir}/${service}.log" 2>&1 || true
    done
    # Volumes stay: locally they hold the developer's own database and models
    "${compose[@]}" down --remove-orphans
    ;;
  *)
    echo "usage: $0 up|down" >&2
    exit 2
    ;;
esac
