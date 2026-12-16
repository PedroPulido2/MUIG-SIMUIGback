# syntax=docker/dockerfile:1
FROM node:22-alpine

WORKDIR /app

# Instalar solo dependencias de producción aprovechando caché de capas
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copiar código fuente del backend
COPY src ./src

# Crear carpeta de uploads (para FILESYSTEM_DISK=local) con permisos para usuario no-root
RUN mkdir -p /app/uploads && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=4000

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
