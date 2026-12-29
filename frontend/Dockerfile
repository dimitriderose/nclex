# ── Stage 1: Build ────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files for caching
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build
COPY . .
# Vite only: CI already type-checks, and tsconfig has noEmit, so tsc produces nothing to bundle.
RUN npx vite build

# ── Stage 2: Runtime ──────────────────────────────────────────────
FROM nginx:1.25-alpine

# Remove default config
RUN rm /etc/nginx/conf.d/default.conf

# Copy custom nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Sets up which proxies may name the client's address
COPY docker-entrypoint.d/40-real-ip.sh /docker-entrypoint.d/
RUN chmod +x /docker-entrypoint.d/40-real-ip.sh

# Copy built assets
COPY --from=builder /app/dist /usr/share/nginx/html

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:80/ || exit 1

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
