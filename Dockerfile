# Tranzactra as ONE service on any Docker host: the Predict.live backend (Bun) also serves the static frontend.
# (Railway uses Dockerfile.backend instead; see railway.json and docs/deployment-plan.md.)
# Build from the repository root:  docker build -t tranzactra .
# One instance only: the backend polls prices, posts the on-chain lock and settle transactions and indexes events.

# ---- Stage 1: build the static frontend (out/) ----
FROM oven/bun:1.3.14 AS web
WORKDIR /web

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json next.config.mjs tailwind.config.js postcss.config.js ./
COPY public ./public
COPY scripts/check-bundle-secrets.ts ./scripts/check-bundle-secrets.ts
COPY src ./src

# Public settings baked into the browser bundle. They are contract addresses and block numbers, not secrets, and can be
# overridden by setting the same names as environment variables on the host (many hosts pass them in as build arguments).
# Never add a secret here. NEXT_PUBLIC_PREDICT_API_URL stays empty on purpose: the frontend then calls the API on its own origin.
ARG NEXT_PUBLIC_PREDICT_API_URL=""
ARG NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS="0xd0309483dec61cf54b6bb05d96625061fbe977e8"
ARG NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK="79231729"
ARG NEXT_PUBLIC_ARC_VAULT_ADDRESS="0x20cddcb361deb5d8564e0b6081f3b30737f1d26b"
ARG NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS="0xd9089a294c47ab2be9f36de6c4c7466b693fa589"
ARG NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK="79221909"
ARG NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS="0x9c167615387935bfa241eb84f2f0b1dd1a44e0fd"
ARG NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS="0x09147a12868718aaf24e4d1070bb50a2efdca9bb"
ARG NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK="79221930"
ARG NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS="0xa729f4767969eca3c594751bb4e1a25443d4e927"
ARG NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK="79221950"
ARG NEXT_PUBLIC_EURC_ARC_TESTNET="0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a"
ARG NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA="0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4"
ARG NEXT_PUBLIC_EURC_BASE_SEPOLIA="0x808456652fdb597867f38412077A9182bf77359F"
ENV NEXT_PUBLIC_PREDICT_API_URL=$NEXT_PUBLIC_PREDICT_API_URL \
    NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS=$NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS \
    NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK=$NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK \
    NEXT_PUBLIC_ARC_VAULT_ADDRESS=$NEXT_PUBLIC_ARC_VAULT_ADDRESS \
    NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS=$NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS \
    NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK=$NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK \
    NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS=$NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS \
    NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS=$NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS \
    NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK=$NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK \
    NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS=$NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS \
    NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK=$NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK \
    NEXT_PUBLIC_EURC_ARC_TESTNET=$NEXT_PUBLIC_EURC_ARC_TESTNET \
    NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA=$NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA \
    NEXT_PUBLIC_EURC_BASE_SEPOLIA=$NEXT_PUBLIC_EURC_BASE_SEPOLIA \
    NEXT_TELEMETRY_DISABLED=1
# The Gemini key is always blank in a public build (build:client blanks it and fails if a server secret is found in the bundle).
RUN bun run build:client

# ---- Stage 2: the server ----
FROM oven/bun:1.3.14-slim

WORKDIR /app

# Only what the server needs: viem is its single dependency, pinned to the same version as the app.
COPY deploy/predict/package.json ./package.json
RUN bun install --production

# The server shares a few files with the browser app (chain config, ABI, lane maths, chain registry).
COPY server/predict ./server/predict
COPY src/predict ./src/predict
COPY src/onchain-facts.ts ./src/onchain-facts.ts
COPY --from=web /web/out ./out

# Hosted settings. Secrets (DATABASE_URL, PREDICT_OPERATOR_PRIVATE_KEY) are NOT baked in: set them as host secrets.
ENV NODE_ENV=production \
    PREDICT_HOST=0.0.0.0 \
    PREDICT_STATIC_DIR=/app/out

USER bun
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PREDICT_PORT || process.env.PORT || 3001) + '/api/predict/health'); process.exit(r.ok ? 0 : 1)"

CMD ["bun", "run", "server/predict/index.ts"]
