# Imagem do sistema para o servidor da empresa.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY scripts ./scripts
# O código precisa ser legível pelo usuário "node", mesmo que a pasta do servidor tenha
# sido criada com permissões fechadas (umask 077).
RUN chmod -R a+rX /app/src /app/public /app/scripts /app/package.json \
  && mkdir -p /app/data/anexos && chown -R node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "src/server.js"]
