#!/bin/sh
# Makes the development certificate, certificate.pem and key.pem, in the given folder.
# Keeps the pair already there while it is valid for 30 days or more. Runs in the
# certificate service of docker-compose.yml, before the proxy starts.
#   sh make-dev-certificate.sh <folder>
set -eu
folder=$1
# OpenSSL's place in the OpenResty image.
PATH="$PATH:/usr/local/openresty/openssl3/bin"
certificate=$folder/certificate.pem
key=$folder/key.pem

usable() {
  openssl x509 -in "$certificate" -noout -checkend $((30 * 86400)) || return 1
  [ "$(openssl x509 -in "$certificate" -noout -pubkey)" = "$(openssl pkey -in "$key" -pubout)" ]
}
if usable >/dev/null 2>&1; then
  echo "The development certificate is valid: $(openssl x509 -in "$certificate" -noout -enddate)"
  exit
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/openssl.cnf" <<'END'
[req]
prompt = no
distinguished_name = name
x509_extensions = extensions
[name]
CN = localhost
O = Lunar Resources Insight development
[extensions]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = DNS:localhost
END
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 365 \
  -config "$work/openssl.cnf" -keyout "$work/key.pem" -out "$work/certificate.pem" 2>"$work/errors" \
  || { cat "$work/errors" >&2; exit 1; }
cp "$work/key.pem" "$key"
cp "$work/certificate.pem" "$certificate"
echo "New development certificate for localhost: $(openssl x509 -in "$certificate" -noout -enddate)"
echo "Firefox asks to accept it once. A proxy already running takes it after: docker compose restart proxy"
