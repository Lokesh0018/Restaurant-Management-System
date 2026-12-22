# Restaurant management system: one image with the API, live updates and the built web screens.
# Build:  docker build -t rms-app .      (deploy/docker-compose.yml does this for you)

# ---- 1. build the web screens (customer, kitchen, waiter, admin) ----
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY web web
RUN npm run build

# ---- 2. the server, with only what it needs to run ----
FROM node:24-alpine
ENV NODE_ENV=production TZ=Asia/Kolkata
RUN apk add --no-cache tzdata
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server --no-audit --no-fund && npm cache clean --force
COPY database database
COPY server/src server/src
COPY --from=web /app/web/dist web/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health > /dev/null || exit 1
CMD ["node", "server/src/index.js"]
