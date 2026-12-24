# syntax=docker/dockerfile:1

# Stage 1: build
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS builder
WORKDIR /app

COPY package*.json .npmrc ./
RUN npm ci
RUN npm audit signatures
RUN npm audit --audit-level=high

COPY . .
RUN node scripts/check-dependencies.cjs
RUN --network=none node scripts/check-hardening.cjs
RUN --network=none node --test "scripts/tests/*.test.cjs"
RUN --network=none ./node_modules/.bin/vitest run
RUN --network=none npm run build
RUN --network=none node scripts/check-bundle-hosts.cjs dist

# Point service, an image of its own: docker build --target point-service
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS point-service
WORKDIR /app
COPY --from=builder /app/point-service ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]

# Stage 2: serve
FROM openresty/openresty:1.31.9.1-2-alpine@sha256:604c8c67ac5531f564c4ad282a8c3bb137c5a5ecb6caefb6e4354fae9d96b637 AS server
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

RUN chown -R nobody:nobody /usr/share/nginx/html && \
    chmod -R 755 /usr/share/nginx/html

EXPOSE 80 443
CMD ["openresty", "-g", "daemon off;"]
