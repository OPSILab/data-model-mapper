#!/bin/sh
# The configuration of the mapper, mounted in one of two ways:
#  - /app/config.js: used as it is;
#  - /app/config.host.js: copied to /app/config.js, with "localhost" replaced by $CONFIG_LOCALHOST_TO when set
#    (e.g. host.docker.internal, for MongoDB / Orion / Keycloak running on the host). The copy is inside the
#    container: the file of the host is never modified (the old entrypoint rewrote the mounted config.js itself).
set -e

if [ -f /app/config.host.js ]; then
  if [ -n "$CONFIG_LOCALHOST_TO" ]; then
    sed "s/localhost/${CONFIG_LOCALHOST_TO}/g" /app/config.host.js > /app/config.js
    echo "config.js: config.host.js with localhost -> ${CONFIG_LOCALHOST_TO}"
  else
    cp /app/config.host.js /app/config.js
  fi
fi

if [ ! -f /app/config.js ]; then
  echo "config.js missing: mount it as /app/config.js or /app/config.host.js (see config.template.js)" >&2
  exit 1
fi

exec "$@"
