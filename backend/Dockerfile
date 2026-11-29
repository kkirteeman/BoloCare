FROM node:22-bookworm-slim AS build

WORKDIR /app

# better-sqlite3 is a native Node.js module.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY migrations ./migrations

ENV PORT=3001 \
    HOST=0.0.0.0 \
    DATABASE_PATH=./data/bolocare.sqlite \
    FRONTEND_ORIGINS=http://localhost:5173
EXPOSE 3001
CMD ["npm", "start"]
