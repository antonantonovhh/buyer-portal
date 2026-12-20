#!/usr/bin/env bash
# Idempotent production deploy using pure Docker CLI + Caddy (automatic Let's Encrypt HTTPS via HTTP-01 on port 80).
# Usage: PORTAL_DOMAIN=portal.1-2-3-4.sslip.io HTTPS_PORT=8443 bash deploy/deploy.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORTAL_DOMAIN="${PORTAL_DOMAIN:?Set PORTAL_DOMAIN, e.g. PORTAL_DOMAIN=portal.1-2-3-4.sslip.io}"
HTTPS_PORT="${HTTPS_PORT:-8443}"
NET_NAME="buyer-portal-net"

echo "==> Deploying Buyer Portal for https://${PORTAL_DOMAIN}:${HTTPS_PORT} from ${APP_DIR}"

docker network inspect "${NET_NAME}" >/dev/null 2>&1 || docker network create "${NET_NAME}"
docker volume inspect portal_sqlite >/dev/null 2>&1 || docker volume create portal_sqlite >/dev/null
docker volume inspect buyer_caddy_data >/dev/null 2>&1 || docker volume create buyer_caddy_data >/dev/null
docker volume inspect buyer_caddy_config >/dev/null 2>&1 || docker volume create buyer_caddy_config >/dev/null

echo "==> Building buyer-portal image..."
docker build -t buyer-portal:latest "${APP_DIR}"

echo "==> Starting buyer-portal container (internal network only)..."
docker rm -f buyer-portal >/dev/null 2>&1 || true
docker run -d \
  --name buyer-portal \
  --network "${NET_NAME}" \
  --restart unless-stopped \
  -e HOST=0.0.0.0 \
  -e PORT=8080 \
  -e DB_PATH=/app/data_runtime/portal.db \
  -v portal_sqlite:/app/data_runtime \
  buyer-portal:latest

echo "==> Starting Caddy HTTPS reverse proxy (HTTP-01 on :80, HTTPS on :${HTTPS_PORT})..."
docker rm -f buyer-portal-caddy >/dev/null 2>&1 || true
docker run -d \
  --name buyer-portal-caddy \
  --network "${NET_NAME}" \
  --restart unless-stopped \
  -p 80:80 \
  -p "${HTTPS_PORT}:${HTTPS_PORT}" \
  -e PORTAL_DOMAIN="${PORTAL_DOMAIN}" \
  -e HTTPS_PORT="${HTTPS_PORT}" \
  -v "${APP_DIR}/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v buyer_caddy_data:/data \
  -v buyer_caddy_config:/config \
  caddy:2-alpine

echo "==> Waiting for healthcheck..."
sleep 4
docker exec buyer-portal python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8080/api/v1/health', timeout=3).read().decode())"
echo "==> Done! Live URL: https://${PORTAL_DOMAIN}:${HTTPS_PORT}/"
