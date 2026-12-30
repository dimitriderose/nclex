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

# ── Stage 2: Textbooks ────────────────────────────────────────────
# Copies only the manifest and script, so app changes don't download the books again:
# every download counts against the repository owner's Git LFS bandwidth.
FROM nginx:1.25-alpine AS books

ARG BOOKS_BASE_URL=https://media.githubusercontent.com/media/dimitriderose/nclex/main/docs/books
ARG SKIP_BOOKS=0

COPY books.sha256 download-books.sh /tmp/
RUN sh /tmp/download-books.sh /tmp/books.sha256 /books "$BOOKS_BASE_URL"

# One file per section, so a phone need not open a whole book to read one. A separate step,
# so that changing it doesn't download the books again.
COPY unpack-books.sh /tmp/
RUN sh /tmp/unpack-books.sh /books/epubs /books/chapters

# ── Stage 3: Runtime ──────────────────────────────────────────────
FROM nginx:1.25-alpine

# Remove default config
RUN rm /etc/nginx/conf.d/default.conf

# Copy custom nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Sets up which proxies may name the client's address
COPY docker-entrypoint.d/40-real-ip.sh /docker-entrypoint.d/
# Unpacks textbooks that are mounted rather than built in
COPY docker-entrypoint.d/50-unpack-books.sh /docker-entrypoint.d/
COPY unpack-books.sh /usr/local/bin/
RUN chmod +x /docker-entrypoint.d/*.sh

# Textbooks before the app, so their layer is reused when only the app changes
COPY --from=books /books /usr/share/nginx/html/books

# Copy built assets
COPY --from=builder /app/dist /usr/share/nginx/html

# Health check. Not localhost: that is ::1 first here, and nginx listens on IPv4 only.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/ || exit 1

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
