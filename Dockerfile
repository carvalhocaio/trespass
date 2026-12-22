FROM node:24-alpine AS builder

RUN corepack enable && corepack prepare pnpm@11.5.2 --activate

WORKDIR /app
COPY . .

ARG SKIP_ENV_VALIDATION=1
ENV NUXT_TELEMETRY_DISABLED=1
ENV CI=1

RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm --filter web build

FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV NUXT_TELEMETRY_DISABLED=1

COPY --from=builder --chown=node:node /app/apps/web/.output ./apps/web/.output

USER node
EXPOSE 3000

CMD ["node", "apps/web/.output/server/index.mjs"]
