# The DMM GUI: built with Node 24, served by nginx (no more http-server). The only Dockerfile of this image: the
# composes of the repository root and of this folder all build from here.
#
# Build stage: Debian (glibc), not Alpine - the Angular build (esbuild, lmdb) has prebuilt binaries for glibc only;
# this stage is thrown away anyway.
FROM node:24-slim AS builder
WORKDIR /app

# lockfile first: the install layer stays cached until the dependencies change. The install scripts allowed are the
# "allowScripts" field of package.json (npm 11)
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# the sub-path the GUI is published on (/data-model-mapper-gui/ in all the composes). Keep the trailing slash.
ARG BASE_HREF=/data-model-mapper-gui/
RUN npm run build:prod -- --base-href "${BASE_HREF}" --output-path dist \
 && date > dist/assets/date.txt

# Runtime stage: only nginx and static files
FROM nginx:stable-alpine
ARG BASE_HREF=/data-model-mapper-gui/

# nginx.conf has a placeholder for the base path: the files are served from the root AND under BASE_HREF, so the
# GUI works whether the reverse proxy strips the prefix or not (http-server had a copy of the files for each path)
COPY nginx.conf /tmp/nginx.conf
RUN base="${BASE_HREF%/}" \
 && sed "s#@BASE_PATH@#${base}#g" /tmp/nginx.conf > /etc/nginx/conf.d/default.conf \
 && rm /tmp/nginx.conf

COPY --from=builder /app/dist /usr/share/nginx/html

# assets/config.json is mounted by the composes: /usr/share/nginx/html/assets/config.json
EXPOSE 80
