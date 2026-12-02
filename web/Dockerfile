# Собираем статику и кладём её в Caddy: один контейнер отдаёт фронт, держит HTTPS и проксирует /api
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /app/dist /srv
