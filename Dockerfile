# ---------------------------------------------------------------- Frontend bauen
FROM node:22-alpine AS webbuild
WORKDIR /build/web
COPY web/package.json ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---------------------------------------------------------------- Server-Abhängigkeiten
FROM node:22-alpine AS serverdeps
WORKDIR /build/server
RUN apk add --no-cache python3 make g++
COPY server/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# ---------------------------------------------------------------- Runtime
FROM node:22-alpine
# ffmpeg für MP3-Aufnahmen und den Server-Proxy (Transcode kritischer Streams)
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=8080 \
    WEB_DIR=/app/web/dist
WORKDIR /app
COPY --from=serverdeps /build/server/node_modules ./server/node_modules
COPY server/ ./server/
COPY --from=webbuild /build/web/dist ./web/dist
RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8080/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]