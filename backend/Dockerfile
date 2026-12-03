# The DMM backend. The only Dockerfile of this image: the composes of the repository root and of this folder all
# build from here (it replaces the root "server", Ubuntu + nvm Node 16).
# Node 24 LTS (maintenance until April 2028), Debian bookworm pinned: node:24 alone follows the newest Debian
FROM node:24-bookworm
WORKDIR /app

# mongosh only for manual checks inside the container: the mapper uses the driver (utils.dropOutputCollection)
RUN apt-get update && apt-get install -y --no-install-recommends gnupg \
 && wget -qO - https://www.mongodb.org/static/pgp/server-7.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-7.0.gpg \
 && echo "deb [ arch=amd64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/debian bookworm/mongodb-org/7.0 main" \
      > /etc/apt/sources.list.d/mongodb-org-7.0.list \
 && apt-get update && apt-get install -y --no-install-recommends mongodb-mongosh \
 && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN mkdir -p output input logs cachedData reports \
 && date > /app/date.txt \
 && cp docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh \
 && sed -i "s/\r$//" /usr/local/bin/docker-entrypoint.sh \
 && chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 5500
# config.js is never in the image: mounted as /app/config.js, or as /app/config.host.js (see docker-entrypoint.sh)
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "mapper"]
