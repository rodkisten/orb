FROM golang:1.26-bookworm AS build
WORKDIR /src
ENV CGO_ENABLED=0
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY . .
RUN go test -mod=readonly ./... && go build -mod=readonly -trimpath -ldflags="-s -w" -o /out/vinyl-server ./cmd/vinyl-server

FROM scratch
COPY --from=build /out/vinyl-server /vinyl-server
USER 65532:65532
ENV VINYL_ADDR=0.0.0.0:8010
EXPOSE 8010
ENTRYPOINT ["/vinyl-server"]
