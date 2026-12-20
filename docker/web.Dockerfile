# Interface : Angular construit, puis servi par nginx, qui relaie /api vers l'API.
# Même origine pour les pages et l'API : le cookie de session reste httpOnly et simple.
FROM node:22-alpine AS build
WORKDIR /app
ENV NG_CLI_ANALYTICS=false
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY angular.json ./
COPY web ./web
RUN npx ng build

FROM nginx:1.29-alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/web/browser /usr/share/nginx/html
