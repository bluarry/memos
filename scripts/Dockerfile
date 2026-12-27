ARG APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine

FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine AS backend
WORKDIR /backend-build

# Allow build environments to point module downloads at a reachable proxy.
ARG GOPROXY=https://proxy.golang.org,direct
ENV GOPROXY=${GOPROXY}

# Install build dependencies
ARG APK_MIRROR
RUN sed "s|^https://dl-cdn.alpinelinux.org/alpine/|${APK_MIRROR%/}/|" /etc/apk/repositories > /tmp/memos-apk-repositories && \
    apk add --no-cache --repositories-file /tmp/memos-apk-repositories git ca-certificates && \
    rm /tmp/memos-apk-repositories

# Copy go mod files and download dependencies (cached layer)
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

# Copy source code (use .dockerignore to exclude unnecessary files)
COPY . .

# Please build frontend first, so that the static files are available.
# Refer to `pnpm release` in package.json for the build command.
ARG TARGETOS TARGETARCH VERSION COMMIT=unknown
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    : "${VERSION:?Pass VERSION from scripts/release_version.sh development-version or a release tag}" && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build \
      -trimpath \
      -ldflags="-s -w -X github.com/usememos/memos/internal/version.Version=${VERSION} -X github.com/usememos/memos/internal/version.Commit=${COMMIT} -extldflags '-static'" \
      -tags netgo,osusergo \
      -o memos \
      ./cmd/memos

# Use minimal Alpine with security updates
FROM alpine:3.21 AS monolithic

# Install runtime dependencies and create non-root user in single layer
ARG APK_MIRROR
RUN sed "s|^https://dl-cdn.alpinelinux.org/alpine/|${APK_MIRROR%/}/|" /etc/apk/repositories > /tmp/memos-apk-repositories && \
    apk add --no-cache --repositories-file /tmp/memos-apk-repositories tzdata ca-certificates su-exec && \
    rm /tmp/memos-apk-repositories && \
    addgroup -g 10001 -S nonroot && \
    adduser -u 10001 -S -G nonroot -h /var/opt/memos nonroot && \
    mkdir -p /var/opt/memos /usr/local/memos && \
    chown -R nonroot:nonroot /var/opt/memos

# Copy binary and entrypoint to /usr/local/memos
COPY --from=backend /backend-build/memos /usr/local/memos/memos
COPY --from=backend --chmod=755 /backend-build/scripts/entrypoint.sh /usr/local/memos/entrypoint.sh

# Run as root to fix permissions, entrypoint will drop to nonroot
USER root

# Set working directory to the writable volume
WORKDIR /var/opt/memos

# Data directory
VOLUME /var/opt/memos

ENV TZ="UTC" \
    MEMOS_PORT="5230"

EXPOSE 5230

ENTRYPOINT ["/usr/local/memos/entrypoint.sh", "/usr/local/memos/memos"]
