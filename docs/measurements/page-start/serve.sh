#!/bin/sh
# Serves a production build of the app as nginx.conf does, for page-start.mjs, with a
# log line per request and a marker address. The planetcantile containers must run.
#
#   sh docs/measurements/page-start/serve.sh build <folder> [source tree]
#   sh docs/measurements/page-start/serve.sh start <folder> <port> [source tree]
#   sh docs/measurements/page-start/serve.sh stop
#
# Run from the repository root. <folder> receives the build, about 300 MB, to delete
# after. The source tree holds src/ and nginx.conf, the repository by default. For an
# earlier version: git archive <commit> src nginx.conf | tar -x -C <source tree>
# DATA_PATH and TERRAIN_PATH come from .env; INDEX_PATH replaces <DATA_PATH>/index.
set -e
export MSYS_NO_PATHCONV=1
command=$1; folder=$2

if [ "$command" = stop ]; then
  docker ps -aq --filter label=page-start | while read -r id; do docker rm -f "$id"; done
  exit
fi

absolute() { (cd "$1" && (pwd -W 2>/dev/null || pwd)); }
mkdir -p "$folder/dist"
repo=$(absolute .); out=$(absolute "$folder")

if [ "$command" = build ]; then
  source=$(absolute "${3:-.}")
  docker run --rm --network none --user node --cap-drop ALL --security-opt no-new-privileges \
    --read-only --tmpfs /tmp --tmpfs /app/node_modules/.vite:uid=1000,gid=1000 \
    --tmpfs /app/node_modules/.vite-temp:uid=1000,gid=1000 -m 4g \
    -e VITE_SERVER_URL= -e VITE_WORKSPACE_PATH=/data -e VITE_TERRAIN_URL=/terrain \
    -v "$source/src:/app/src:ro" -v "$repo/public:/app/public:ro" \
    -v "$repo/index.html:/app/index.html:ro" -v "$repo/vite.config.ts:/app/vite.config.ts:ro" \
    -v "$repo/tsconfig.json:/app/tsconfig.json:ro" -v "$repo/package.json:/app/package.json:ro" \
    -v "$out/dist:/app/dist" lunar-resources-insight-dev:latest ./node_modules/.bin/vite build
  exit
fi

port=$3; source=$(absolute "${4:-.}"); name="page-start-$port"
setting() { sed -n "s/^$1=//p" .env | tr -d '\r'; }
config="$out/nginx-$port.conf"
{
  echo "log_format timing 'TIMING \$msec \$request_time \$status \$request_method \$request_uri';"
  echo 'access_log /dev/stdout timing;'
  sed '0,/listen 80;/s//listen 80; location = \/timing-mark { return 204; }/' "$source/nginx.conf"
} > "$config"
docker create --name "$name" --label page-start --network lunar-resources-insight_proxy-out \
  --read-only --tmpfs /tmp --tmpfs /etc/nginx/conf.d --tmpfs /var/run/openresty --tmpfs /var/cache/nginx \
  --cap-drop ALL --cap-add CHOWN --cap-add SETUID --cap-add SETGID --cap-add NET_BIND_SERVICE \
  --security-opt no-new-privileges -m 512m -p "127.0.0.1:$port:80" \
  -v "$config:/etc/nginx/templates/default.conf.template:ro" \
  -v "$out/dist:/usr/share/nginx/html:ro" \
  -v "${INDEX_PATH:-$(setting DATA_PATH)/index}:/srv/point-index:ro" \
  -v "$(setting TERRAIN_PATH):/srv/static/terrain:ro" lunar-resources-insight-proxy:latest
docker network connect planetcantile_app-net "$name"
docker start "$name"
