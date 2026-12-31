# OpenCryptoPay place API.
#
# Build:
#   docker build -t dfxswiss/opencryptopay-api:beta .
#   docker build -t dfxswiss/opencryptopay-api:latest .

# Bun is pinned by version and by the digest of the multi-arch index. CI runs the same version.
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# The publish workflows build this stage without the layer cache, so `apk upgrade` runs every time.
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS runtime
WORKDIR /app
RUN apk upgrade --no-cache \
  && apk add --no-cache wget \
  && addgroup -S app && adduser -S app -G app \
  && mkdir -p /data && chown app:app /data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
RUN bun build src/index.ts --target=bun --outdir=dist
USER app

ENV PORT=3000
ENV PLACE_DB=/data/places.sqlite
EXPOSE 3000

CMD ["bun", "run", "dist/index.js"]
