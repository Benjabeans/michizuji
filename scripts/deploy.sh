#!/bin/sh
# Builds the web app and the trip server from the last commit and puts them on the trip
# planner server.
#
#   npm run deploy
#
# Each deploy goes to /srv/trip-planner/releases/<commit> (web/ for the page, server/ for the
# server), /srv/trip-planner/current is switched to it and the server restarted. If the server
# doesn't come back healthy, the release before is put back. One-time setup on the server
# (done for trip-planner):
#
#   Node.js in /opt/node; a system user "trip"; /var/lib/trip-planner (the database) and
#   /var/backups/trip-planner, both owned by trip; /etc/trip-planner/env (deploy/env.example)
#   deploy/trip-planner.service, trip-planner-backup.service and .timer in /etc/systemd/system,
#   the service and the timer enabled
#   apt install caddy, with deploy/Caddyfile as /etc/caddy/Caddyfile   # port 8080, for a reverse proxy
#   tailscale serve --bg /srv/trip-planner/current/web                 # the tailnet, over HTTPS:
#                                   the page only, for a trip kept in the browser (signing in
#                                   is on the public address, where Google sends people back)
#
# DEPLOY_HOST names another server (default root@trip-planner); SSH replaces the ssh command.
set -eu
host=${DEPLOY_HOST:-root@trip-planner}
ssh=${SSH:-ssh}
dir=/srv/trip-planner

cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain)" ]; then
  echo "There are uncommitted changes. Commit them first, so the server runs a known commit." >&2
  exit 1
fi
release=$(git rev-parse --short HEAD)

npm run build
npm run build -w server
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/web" "$stage/server"
cp -R web/dist/. "$stage/web/"
cp server/dist/main.mjs "$stage/server/"

COPYFILE_DISABLE=1 tar -C "$stage" -czf - . | $ssh "$host" "set -eu
  rm -rf $dir/releases/$release.new
  mkdir -p $dir/releases/$release.new
  tar -xzf - --no-same-owner -C $dir/releases/$release.new
  chmod -R a+rX $dir/releases/$release.new
  rm -rf $dir/releases/$release
  mv $dir/releases/$release.new $dir/releases/$release
  was=\$(readlink $dir/current || true)
  ln -sfn releases/$release $dir/current.new
  mv -T $dir/current.new $dir/current
  if systemctl is-enabled --quiet trip-planner 2>/dev/null; then
    systemctl restart trip-planner
    ok=
    for i in 1 2 3 4 5 6 7 8 9 10; do
      if curl -fsS -o /dev/null http://127.0.0.1:8787/api/health; then ok=1; break; fi
      sleep 1
    done
    if [ -z \"\$ok\" ]; then
      echo 'The server did not come back healthy. Putting the release before back.' >&2
      journalctl -u trip-planner -n 20 --no-pager >&2 || true
      if [ -n \"\$was\" ]; then
        ln -sfn \"\$was\" $dir/current.new
        mv -T $dir/current.new $dir/current
        systemctl restart trip-planner || true
      fi
      exit 1
    fi
  fi
  # The five newest releases stay, the current one always.
  cd $dir/releases
  keep=\$(readlink $dir/current | sed 's#releases/##')
  ls -1t | grep -v -x \"\$keep\" | tail -n +5 | while read -r old; do rm -rf \"./\$old\"; done"
echo "Deployed $release to $host."
