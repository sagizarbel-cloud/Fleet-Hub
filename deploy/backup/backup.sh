#!/bin/bash
# Fleet Hub backups. Runs in the `backup` container; from deploy/ on the server:
#   docker compose exec backup bash /backup.sh snapshot before-update   take one now
#   docker compose exec backup bash /backup.sh list                     what there is
#   docker compose exec backup bash /backup.sh restore <name>           put one back (then: docker compose restart api)
# In the app: Settings → Backups. A backup is a folder with db.dump, uploads/ and info.json. Uploaded files are never changed after
# they are saved, so each backup hard-links them: it costs almost no space, but it is on the same
# disk. Keep a copy off the server too.
set -euo pipefail
# A failure inside $(…) must stop the script too, or a broken backup would pass for a good one.
shopt -s inherit_errexit
DATA="${DATA:-/data}"
DB="${DB:-fleethub}"
OUT="$DATA/backups"
# Where the api leaves requests (<id>.req) and reads answers (<id>.done) and backups.json.
BRIDGE="$DATA/bridge"
mkdir -p "$OUT" "$BRIDGE"
chmod 700 "$OUT"
# Who asked, as a JSON value; the api passes it on.
BY="${BY:-null}"

log() { echo "$(date '+%F %T') $*" >&2; }
sql() { psql -X -q -At -v ON_ERROR_STOP=1 -d postgres "$@"; }

# Only one backup or restore at a time.
lock() { exec 9>"$OUT/.lock"; flock -w 900 9; }

copy_uploads() { # from to; leaves files that are already there
  mkdir -p "$2"
  cp -aln "$1/." "$2/" 2>/dev/null || cp -an "$1/." "$2/"
}

prune() { # kind keep
  find "$OUT" -mindepth 1 -maxdepth 1 -type d -name "*_$1_*" | sort -r | tail -n "+$(($2 + 1))" |
    while read -r old; do rm -rf -- "$old"; log "removed old backup ${old##*/}"; done
}

list() { find "$OUT" -mindepth 2 -maxdepth 2 -name info.json -not -path '*/.partial/*' | sort -r | xargs -r cat; }

publish() { # the list the Settings page shows
  { printf '['; list | paste -sd, -; printf ']'; } >"$BRIDGE/.backups.tmp"
  mv "$BRIDGE/.backups.tmp" "$BRIDGE/backups.json"
}

snapshot() { # kind reason -> prints the name
  local kind="$1" reason name tmp files sum
  reason="$(printf '%s' "${2:-manual}" | tr -c 'A-Za-z0-9-' '-' | cut -c1-40)"
  name="$(date '+%Y-%m-%d-%H%M%S')_${kind}_${reason}"
  tmp="$OUT/.partial"
  rm -rf "$tmp"
  mkdir -p "$tmp"
  # The database first: any file it names is then already in uploads.
  pg_dump -d "$DB" -Fc -f "$tmp/db.dump"
  pg_restore --list "$tmp/db.dump" >/dev/null
  copy_uploads "$DATA/uploads" "$tmp/uploads"
  files="$(find "$tmp/uploads" -type f | wc -l)"
  sum="$(sha256sum "$tmp/db.dump" | cut -d' ' -f1)"
  printf '{"name":"%s","at":"%s","kind":"%s","reason":"%s","by":%s,"files":%d,"dumpSha256":"%s"}\n' \
    "$name" "$(date -u +%FT%TZ)" "$kind" "$reason" "$BY" "$files" "$sum" >"$tmp/info.json"
  sync -f "$tmp"
  mv "$tmp" "$OUT/$name"
  publish
  log "saved $name"
  echo "$name"
}

restore() { # name
  local name="$1" from="$OUT/$1" next="${DB}_next" old="${DB}_old" want
  case "$name" in '' | */* | .*) log "not a backup name: $name"; exit 2 ;; esac
  [ -f "$from/info.json" ] || { log "no backup called $name"; exit 2; }
  want="$(sed -n 's/.*"dumpSha256":"\([0-9a-f]*\)".*/\1/p' "$from/info.json")"
  [ "$(sha256sum "$from/db.dump" | cut -d' ' -f1)" = "$want" ] || { log "$name is damaged"; exit 1; }
  # What is there now is kept, so a restore can be undone the same way.
  UNDO="$(snapshot snapshot before-restore)"
  # Fill a second database first; the live one is only swapped out once that worked.
  sql -c "DROP DATABASE IF EXISTS $next WITH (FORCE)" -c "CREATE DATABASE $next TEMPLATE template0"
  pg_restore --exit-on-error --no-owner -d "$next" "$from/db.dump"
  copy_uploads "$from/uploads" "$DATA/uploads"
  sql -c "DROP DATABASE IF EXISTS $old WITH (FORCE)" \
    -c "ALTER DATABASE $DB ALLOW_CONNECTIONS false" \
    -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$DB'" >/dev/null
  if ! sql -1 -c "ALTER DATABASE $DB RENAME TO $old" -c "ALTER DATABASE $next RENAME TO $DB"; then
    sql -c "ALTER DATABASE $DB ALLOW_CONNECTIONS true"
    log "the swap failed; nothing was changed"
    exit 1
  fi
  sql -c "DROP DATABASE $old WITH (FORCE)"
  # A copy taken before today's nightly one still counts; prune after the swap, never before.
  prune snapshot "${KEEP_SNAPSHOTS:-30}"
  publish
  log "restored $name"
  echo "$UNDO"
}

serve() { # one request file from the api
  local req="$1" id action arg by name
  id="$(basename "$req" .req)"
  mv "$req" "$BRIDGE/$id.run" 2>/dev/null || return 0
  { IFS= read -r action; IFS= read -r arg; IFS= read -r by; } <"$BRIDGE/$id.run" || true
  case "$action" in
    snapshot | restore) name="$(BY="$by" bash "$0" "$action" "$arg" | tail -n 1)" || name='' ;;
    *) name='' ;;
  esac
  if [ -n "$name" ]; then echo "ok $name"; else echo failed; fi >"$BRIDGE/.$id.tmp"
  mv "$BRIDGE/.$id.tmp" "$BRIDGE/$id.done"
  rm -f "$BRIDGE/$id.run"
}

nightly() {
  snapshot nightly daily >/dev/null
  prune nightly "${KEEP_NIGHTLY:-14}"
  publish
  date -u +%FT%TZ >"$OUT/.last-nightly"
}

loop() {
  local day tried='' req
  # The api runs as user 1000 and writes to both.
  chown 1000:1000 "$DATA/uploads" "$BRIDGE"
  chmod 700 "$BRIDGE"
  rm -f "$BRIDGE"/*.req "$BRIDGE"/*.run "$BRIDGE"/*.done "$BRIDGE"/*.tmp
  publish
  log "nightly backup at ${BACKUP_AT:-02:30}"
  while true; do
    day="$(date +%F)"
    # Also catches up after the server was off at the usual time; a failed one is retried hourly.
    if [[ "$(date +%H:%M)" > "${BACKUP_AT:-02:30}" && "$tried" != "$(date +%F-%H)" ]] &&
      ! compgen -G "$OUT/${day}-*_nightly_*" >/dev/null; then
      tried="$(date +%F-%H)"
      bash "$0" nightly || log "NIGHTLY BACKUP FAILED"
    fi
    for _ in {1..60}; do
      for req in "$BRIDGE"/*.req; do if [ -e "$req" ]; then serve "$req"; fi; done
      sleep 1
    done
  done
}

case "${1:-}" in
  loop) loop ;;
  nightly) lock; nightly ;;
  snapshot) lock; snapshot snapshot "${2:-manual}"; prune snapshot "${KEEP_SNAPSHOTS:-30}" ;;
  restore) lock; restore "${2:-}" ;;
  list) list ;;
  *) echo "Usage: backup.sh snapshot [reason] | list | restore <name> | nightly | loop" >&2; exit 2 ;;
esac
