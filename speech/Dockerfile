# ── Stage 1: Model ────────────────────────────────────────────────
# Copies only the manifest and script, so app changes don't download the model again.
FROM node:20-slim AS model

ARG MODEL_BASE_URL=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*
COPY model.sha256 download-model.sh /tmp/
RUN sh /tmp/download-model.sh /tmp/model.sha256 /model "$MODEL_BASE_URL" \
    && unzip -q /model/voices-v1.0.bin af_heart.npy af_bella.npy bf_emma.npy am_michael.npy -d /model \
    && rm /model/voices-v1.0.bin && chmod 644 /model/*

# ── Stage 2: Runtime ──────────────────────────────────────────────
FROM node:20-slim

# MP3 encoder, run as its own process
RUN apt-get update && apt-get install -y --no-install-recommends lame \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# The CPU build is enough; only the Linux binaries are kept
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN npm ci --omit=dev \
    && rm -rf node_modules/onnxruntime-node/bin/*/darwin node_modules/onnxruntime-node/bin/*/win32 \
    && npm cache clean --force

COPY --from=model /model ./model
COPY src ./src
COPY THIRD_PARTY_NOTICES.md ./

USER node
EXPOSE 8090

# The model takes a few seconds to load
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||8090)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "src/main.mjs"]
