FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run prisma:generate && npm run build && npm prune --omit=dev --omit=peer && test ! -d node_modules/prisma

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package*.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

FROM build AS migrate
# Prisma CLI is a dev dependency; reinstall from the same lock only in this
# short-lived migration target. The API runtime never carries the CLI.
USER root
RUN npm ci && npm run prisma:generate
USER node
CMD ["npm", "run", "db:migrate"]
