# syntax=docker/dockerfile:1
# Imagem única com os dois processos do app: web (Next, porta 3200) e servidor (Baileys/API/WebSocket, porta 4120).
# Node 24: o app usa o node:sqlite embutido.

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# O Next "grava" esta URL no JavaScript do navegador na hora do build (WebSocket em tempo real).
# Atrás de proxy HTTPS use wss://SEU_DOMINIO/ws ; vazio = mesmo host, porta 4120.
ARG NEXT_PUBLIC_WS_URL=""
ENV NEXT_PUBLIC_WS_URL=${NEXT_PUBLIC_WS_URL} NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-slim AS run
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
# tsx e concurrently (usados por `npm start`) são devDependencies: mantemos o node_modules completo
# ffmpeg: converte o áudio gravado no navegador para mensagem de voz do WhatsApp (ogg/opus)
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3200 4120
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4120/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
