ARG BASE_IMAGE
FROM ${BASE_IMAGE}

USER root

# Git is available only for local repository introspection. Runtime networking
# remains disabled and no GitHub credential is copied into prepared images.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git gh ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN rustup component add rustfmt clippy
RUN mkdir -p /workspace /opt/cargo && chown 10001:10001 /workspace /opt/cargo

USER 10001:10001
