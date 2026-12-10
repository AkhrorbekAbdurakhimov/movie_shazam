# syntax=docker/dockerfile:1

# Movie Shazam for a Linux server without a GPU. Run it with docker-compose.yml, which
# sets the server's settings and keeps runtime state in a volume; see "Deploy" in README.md.

# Debian 13 ships Python 3.13; the yt-dlp release file needs Python 3.11 or later.
FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3 \
 && rm -rf /var/lib/apt/lists/*
# YouTube links need a JavaScript runtime. yt-dlp uses Deno without extra flags; the bot
# runs yt-dlp with --ignore-config, so a config file could not enable Node instead.
COPY --from=denoland/deno:bin-2.9.8 /deno /usr/local/bin/deno
# Sites change often, so take the newest yt-dlp release. A rebuild checks for a newer one.
ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp /usr/local/bin/yt-dlp

WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Tracked data (confirmed matches, subtitle catalog) comes from the image and stays
# read-only. Balances, payments and the Vision count go to /app/state, a volume.
COPY data ./data
COPY tools/ocr.mjs ./tools/ocr.mjs
RUN mkdir /app/state && chown node:node /app/state
USER node
CMD ["node", "dist/index.js"]
