# Predict.live server (Bun). Build from the repository root:
#   docker build -t predict-live-server .
# One instance only: it polls prices, creates rounds, posts the on-chain lock and settle transactions and indexes events.
FROM oven/bun:1.3.14-slim

WORKDIR /app

# Only what the server needs: viem is its single dependency, pinned to the same version as the app.
COPY deploy/predict/package.json ./package.json
RUN bun install --production

# The server shares a few files with the browser app (chain config, ABI, lane maths, chain registry).
COPY server/predict ./server/predict
COPY src/predict ./src/predict
COPY src/onchain-facts.ts ./src/onchain-facts.ts

# Hosted settings. Secrets (DATABASE_URL, PREDICT_OPERATOR_PRIVATE_KEY) are NOT baked in: set them as host secrets.
ENV NODE_ENV=production \
    PREDICT_HOST=0.0.0.0

USER bun
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PREDICT_PORT || process.env.PORT || 3001) + '/api/predict/health'); process.exit(r.ok ? 0 : 1)"

CMD ["bun", "run", "server/predict/index.ts"]
