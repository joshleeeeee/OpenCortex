# Stage 1: Build React frontend
FROM node:20-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY web/ ./
RUN npm run build

# Stage 2: Build Go binary with embedded frontend
FROM golang:1.22-alpine AS server-builder
WORKDIR /src/server
COPY server/go.mod server/go.sum* ./
RUN go mod download || true
COPY server/ ./
COPY --from=web-builder /src/web/dist ./internal/webui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/opencortex ./cmd/opencortex

# Stage 3: Minimal runtime image
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=server-builder /out/opencortex /app/opencortex

VOLUME ["/data/vault"]
EXPOSE 8090

ENTRYPOINT ["/app/opencortex"]
CMD ["--port", "8090", "--vault", "/data/vault"]
