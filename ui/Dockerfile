# Static client + Node SSR server (server.mjs). VITE_* are baked at build
# time via --build-arg; server-only secrets arrive as Fly secrets at runtime.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . ./
ARG VITE_SOLANA_RPC_URL
ARG VITE_SESSION_PUBKEY
ENV VITE_SOLANA_RPC_URL=$VITE_SOLANA_RPC_URL \
    VITE_SESSION_PUBKEY=$VITE_SESSION_PUBKEY
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server.mjs ./server.mjs
EXPOSE 3000
CMD ["node", "server.mjs"]
