FROM oven/bun:1.2.22-slim AS base

WORKDIR /app

FROM base AS deps

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM base AS release

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY src ./src
COPY README.md ./README.md
COPY storage ./storage

RUN mkdir -p /app/storage && chown -R bun:bun /app

USER bun

EXPOSE 3000

CMD ["bun", "run", "start"]
