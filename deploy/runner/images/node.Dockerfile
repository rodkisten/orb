ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG PNPM_VERSION
RUN test -n "$PNPM_VERSION" && npm install --global "pnpm@$PNPM_VERSION"
RUN mkdir -p /workspace /opt/cargo && chown 10001:10001 /workspace /opt/cargo
USER 10001:10001
