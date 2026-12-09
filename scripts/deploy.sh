#!/bin/sh
# Builds the web app from the last commit and puts it on the trip planner server.
#
#   npm run deploy
#
# Each deploy goes to /srv/trip-planner/releases/<commit>, and /srv/trip-planner/current is
# switched to it. One-time setup on the server (done for trip-planner):
#
#   tailscale serve --bg /srv/trip-planner/current      # the tailnet, over HTTPS
#   apt install caddy, with deploy/Caddyfile as /etc/caddy/Caddyfile
#                                                       # port 8080, for a reverse proxy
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
COPYFILE_DISABLE=1 tar -C web/dist -czf - . | $ssh "$host" "set -eu
  rm -rf $dir/releases/$release.new
  mkdir -p $dir/releases/$release.new
  tar -xzf - --no-same-owner -C $dir/releases/$release.new
  rm -rf $dir/releases/$release
  mv $dir/releases/$release.new $dir/releases/$release
  ln -sfn releases/$release $dir/current.new
  mv -T $dir/current.new $dir/current"
echo "Deployed $release to $host."
