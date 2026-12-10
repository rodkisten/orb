# The upstream image is deliberately pinned at release time using an immutable digest.
# Supply IMAGOR_BASE_IMAGE=shumc/imagor@sha256:<verified digest> from a reviewed build.
ARG IMAGOR_BASE_IMAGE
ARG IMAGOR_DEV_IMAGE=ghcr.io/cshum/imagor-base:vips8.18.8-r23-dev
FROM golang:1.27.4-bookworm AS go-toolchain
FROM ${IMAGOR_DEV_IMAGE} AS builder
COPY --from=go-toolchain /usr/local/go /usr/local/go
ENV PATH=/usr/local/go/bin:$PATH CGO_ENABLED=1 \
    PKG_CONFIG_PATH=/opt/imagor/lib/pkgconfig \
    CGO_CFLAGS=-I/opt/imagor/include \
    CGO_LDFLAGS="-L/opt/imagor/lib -Wl,-rpath,/opt/imagor/lib" \
    CGO_CFLAGS_ALLOW=-Xpreprocessor
WORKDIR /src
COPY imagor/ .
RUN go get github.com/cshum/imagor@26606e5d910586febd08bd1a08c4aa898a50ad0b github.com/vibrantgio/theme@9f848b96e864dfbad770e06c538cb383373ef2fb && go mod tidy
RUN go test ./... && go build -trimpath -ldflags="-s -w" -o /out/imagor .

FROM ${IMAGOR_BASE_IMAGE}
COPY --from=builder /out/imagor /opt/imagor/bin/imagor

# Conservative single-user / scale-to-zero baseline. Override after measured load tests.
# Never bake IMAGOR_SECRET, R2 credentials, or issuer tokens into the image.
ENV VIPS_CONCURRENCY=1 \
    IMAGOR_PROCESS_CONCURRENCY=2 \
    VIPS_MAX_WIDTH=5000 \
    VIPS_MAX_HEIGHT=5000 \
    VIPS_MAX_RESOLUTION=16000000 \
    VIPS_MAX_ANIMATION_FRAMES=1 \
    VIPS_MAX_FILTER_OPS=12 \
    VIPS_STRIP_METADATA=1 \
    VIPS_AVIF_SPEED=8 \
    VIPS_MAX_CACHE_MEM=0 \
    VIPS_MAX_CACHE_SIZE=0 \
    VIPS_MAX_CACHE_FILES=0 \
    IMAGOR_REQUEST_TIMEOUT=30s \
    IMAGOR_LOAD_TIMEOUT=10s \
    HTTP_LOADER_HTTPS_ONLY=1 \
    IMAGOR_SIGNER_TYPE=sha256

# Runtime requirements: signed requests, private authenticated source loader,
# private VPS ingress, tenant authorization at the independent Media API.
