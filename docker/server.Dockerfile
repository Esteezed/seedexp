# API et worker : même image, commande différente (voir docker-compose.yml).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY api ./api
COPY worker ./worker
COPY shared ./shared
RUN npx tsc -p tsconfig.build.json

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist/server ./dist/server
COPY data ./data
COPY fixtures ./fixtures
# Console de l'opérateur : le dernier rapport de `npm run eval`, les corrigés que le worker
# mesure à chaque analyse, et le dossier de l'instantané et des demandes au worker
COPY eval/resultats ./eval/resultats
COPY eval/attendu ./eval/attendu
RUN mkdir -p /var/lib/releve/ops && chown node:node /var/lib/releve/ops
USER node
