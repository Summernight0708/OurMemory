FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends libheif-examples libheif-plugin-libde265 ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
RUN mkdir /data && chown node:node /data
USER node
ENV BIND_HOST=0.0.0.0 ADMIN_BIND_HOST=0.0.0.0 DATA_DIR=/data NODE_ENV=production
EXPOSE 4173 4174
CMD ["node", "server/index.mjs"]

