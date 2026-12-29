#!/bin/sh
# Writes deploy/.env with the domain and fresh random secrets. Never overwrites an existing one.
# Usage: deploy/init-env.sh fleet.example.com
#        deploy/init-env.sh fleet.example.com --tunnel /srv/data/fleet-hub
# --tunnel: visitors come in through a Cloudflare Tunnel and all data goes in the folder named.
set -eu
cd "$(dirname "$0")"
usage() { echo "Usage: deploy/init-env.sh <domain> [--tunnel <data folder>]" >&2; exit 2; }
domain="${1:-}"
data=""
[ -n "$domain" ] || usage
if [ $# -gt 1 ]; then
  [ "$2" = --tunnel ] && [ $# -eq 3 ] || usage
  data="$3"
  case "$data" in /*) ;; *) echo "The data folder must be a full path." >&2; exit 2;; esac
  case "$data" in *[\|\&\\\ ]*) echo "The data folder can't contain spaces, |, & or \\." >&2; exit 2;; esac
fi
if [ -e .env ]; then echo "deploy/.env already exists, leaving it alone." >&2; exit 1; fi
umask 077
if [ -n "$data" ]; then
  mkdir -p "$data/pgdata" "$data/uploads" "$data/backups"
  # The api container writes uploads as user 1000.
  if [ "$(stat -c %u "$data/uploads")" != 1000 ]; then
    echo "Run this once: sudo chown 1000:1000 $data/uploads" >&2
  fi
fi
sed -e "s|^DOMAIN=\$|DOMAIN=$domain|" \
    -e "s|^POSTGRES_PASSWORD=\$|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
    -e "s|^SESSION_SECRET=\$|SESSION_SECRET=$(openssl rand -base64 32)|" \
    -e "s|^FLEET_CODE_KEY=\$|FLEET_CODE_KEY=$(openssl rand -base64 32)|" \
    .env.example > .env
if [ -n "$data" ]; then
  sed -i -e "s|^DATA_DIR=\$|DATA_DIR=$data|" \
    -e "s|^COMPOSE_FILE=.*|COMPOSE_FILE=docker-compose.prod.yml:docker-compose.tunnel.yml|" .env
fi
echo "Wrote deploy/.env for $domain (readable by you only)."
