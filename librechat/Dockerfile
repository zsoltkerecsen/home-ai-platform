# Home AI: LibreChat v0.8.9 with the family's own changes.
#
# The official image already holds LibreChat's full source. This build applies our changes on top
# (patches/ for edits to LibreChat's own files, overlay/ for our new files), rebuilds only the
# web client, and copies the result and the patched server files into a fresh official image.
# To move to a newer LibreChat: change LIBRECHAT_IMAGE, rebuild, and fix any patch that no longer applies.
ARG LIBRECHAT_IMAGE=docker.io/librechat/librechat:v0.8.9

FROM ${LIBRECHAT_IMAGE} AS build
USER root
WORKDIR /app
# The official image keeps only runtime packages; the client build needs the dev tools too.
RUN npm install --include=dev --no-audit --no-fund --ignore-scripts
COPY overlay/ /app/
COPY patches/ apply-patches.mjs /tmp/patches/
RUN node /tmp/patches/apply-patches.mjs /app /tmp/patches/*.patch
RUN cd client && NODE_ENV=production NODE_OPTIONS=--max-old-space-size=2048 npx vite build

FROM ${LIBRECHAT_IMAGE}
# The version (major.minor.build) is set last, so a new build number does not rebuild the client.
ARG APP_VERSION=dev
ENV HOMEAI_VERSION=${APP_VERSION}
LABEL org.opencontainers.image.version=${APP_VERSION}
COPY --from=build --chown=node:node /app/client/dist /app/client/dist
COPY --from=build --chown=node:node /app/api/server /app/api/server
