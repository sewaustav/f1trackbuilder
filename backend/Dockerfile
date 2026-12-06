# syntax=docker/dockerfile:1

# Development stage: source is bind-mounted by compose, modules are cached in
# the image layer at /go/pkg/mod.
FROM docker.io/library/golang:1.23-alpine AS dev
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
ENV CGO_ENABLED=0
EXPOSE 8080
CMD ["go", "run", "./cmd/api"]

# Build stage shared by production packaging.
FROM dev AS build
ARG VERSION=dev
RUN go build \
    -trimpath \
    -ldflags="-s -w -X main.version=${VERSION}" \
    -o /out/server ./cmd/api

FROM docker.io/library/alpine:3.20 AS production
RUN addgroup -S app && adduser -S -G app app \
    && apk add --no-cache ca-certificates tzdata

COPY --from=build /out/server /usr/local/bin/server

USER app
WORKDIR /app
EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/server"]
