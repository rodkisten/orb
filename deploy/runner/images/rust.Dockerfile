ARG BASE_IMAGE
FROM ${BASE_IMAGE}
RUN rustup component add rustfmt clippy
RUN mkdir -p /workspace /opt/cargo && chown 10001:10001 /workspace /opt/cargo
USER 10001:10001
