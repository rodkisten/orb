ARG BASE_IMAGE
FROM ${BASE_IMAGE}

USER root

# Git is intentionally available for local repository introspection inside
# Node runner jobs. Runtime networking remains disabled by the executor, and
# no GitHub credential is copied into the prepared image.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates curl \
  && install -d -m 0755 /etc/apt/keyrings \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && chmod a+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && gh --version \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' gh)" gt 2.23.0 \
  && rm -rf /var/lib/apt/lists/*

ARG PNPM_VERSION
RUN test -n "$PNPM_VERSION" && npm install --global "pnpm@$PNPM_VERSION"

RUN mkdir -p /workspace /opt/cargo \
  && chown 10001:10001 /workspace /opt/cargo

USER 10001:10001
