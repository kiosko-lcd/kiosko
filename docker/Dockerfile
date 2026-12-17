# Kiosko's Docker image: the npm release of the given version, on Node 24.
# Built and published by .github/workflows/docker.yml for every release
# (ghcr.io/kiosko-lcd/kiosko:<version> and :latest). See docs/docker.md.
#
#   docker build --network host --build-arg KIOSKO_VERSION=0.2.35 -t kiosko docker/
FROM node:24-bookworm-slim

ARG KIOSKO_VERSION
LABEL org.opencontainers.image.source="https://github.com/kiosko-lcd/kiosko" \
      org.opencontainers.image.description="Kiosko: a widget mosaic for small USB LCD panels, ESP32 screens and old phones and tablets" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${KIOSKO_VERSION}"
RUN test -n "$KIOSKO_VERSION" || { echo "--build-arg KIOSKO_VERSION=x.y.z is needed" >&2; exit 1; }

# tini reaps children and passes signals on (plugins start programs);
# Noto CJK for Chinese, Japanese and Korean text on the panels.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g "kiosko@${KIOSKO_VERSION}" --no-audit --no-fund \
 && npm cache clean --force \
 && kiosko --version

# Everything Kiosko keeps (config.json, plugins from the store, their data,
# certificates) is in /data: the one volume to keep. KIOSKO_CONTAINER tells
# the editor that a new version is a new image, never an install in here.
ENV KIOSKO_HOME=/data \
    KIOSKO_CONTAINER=1 \
    NODE_ENV=production
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
WORKDIR /data

# 7420: the editor (on 127.0.0.1 unless --host says otherwise);
# 7429: the server for phones, tablets and TVs as screens, when turned on.
EXPOSE 7420 7429
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.KIOSKO_PORT||7420)+'/api/version').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["tini", "--", "kiosko"]
CMD ["start"]
