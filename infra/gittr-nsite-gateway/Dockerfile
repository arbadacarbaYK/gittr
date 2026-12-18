# gittr Pages gateway — built from arbadacarbaYK/nsite-gateway `master` (production fork).
#
# Sources are in `gateway-src/` (gitignored). deploy-nsite-gateway.sh copies your local
# clone (default: ../nsite-gateway-pr on branch gittr-pages) before `docker build`.
# After pushing that branch to GitHub, you can switch this Dockerfile to `git clone` only.

# 2.9.9 bundles V8 15.8.62.23 (fixes the JSON.parse() use-after-free, CVE-2026-143945)
# and retains the eMudhra intermediate distrust from 2.9.8.
FROM denoland/deno:2.9.9 AS main
WORKDIR /app

COPY gateway-src/ ./

RUN test -f main.ts || (echo "Missing gateway-src/ — run deploy-nsite-gateway.sh" && exit 1) \
  && deno cache --frozen --unstable-kv main.ts

EXPOSE 3000
ENV NSITE_PORT="3000"

CMD ["run", "--frozen", "--cached-only", "--unstable-kv", "--allow-env", "--allow-net", "--allow-read", "--allow-write", "main.ts"]
