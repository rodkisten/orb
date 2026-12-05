ARG BASE_IMAGE
FROM ${BASE_IMAGE}

USER root

# Git is intentionally available for local repository introspection inside
# Node runner jobs. Runtime networking remains disabled by the executor, and
# no GitHub credential is copied into the prepared image.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git gh ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ARG PNPM_VERSION
RUN test -n "$PNPM_VERSION" && npm install --global "pnpm@$PNPM_VERSION"

RUN mkdir -p /workspace /opt/cargo \
  && chown 10001:10001 /workspace /opt/cargo

USER 10001:10001
