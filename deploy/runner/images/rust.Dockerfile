ARG BASE_IMAGE
FROM ${BASE_IMAGE}

USER root

# Git is available only for local repository introspection. Runtime networking
# remains disabled and no GitHub credential is copied into prepared images.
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

RUN rustup component add rustfmt clippy
RUN mkdir -p /workspace /opt/cargo && chown 10001:10001 /workspace /opt/cargo

USER 10001:10001
