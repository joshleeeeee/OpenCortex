.PHONY: dev-server dev-web build-web build-server build test clean

BINARY_NAME := opencortex
EMBED_DIR := server/internal/webui/dist

dev-server:
	cd server && go run ./cmd/opencortex --port 8090 --vault ../vault

dev-web:
	cd web && npm run dev

build-web:
	cd web && npm run build
	rm -rf $(EMBED_DIR)/*
	cp -r web/dist/* $(EMBED_DIR)/

build-server:
	cd server && go build -ldflags="-s -w" -o ../$(BINARY_NAME) ./cmd/opencortex

build: build-web build-server

test:
	cd server && go vet ./... && go test ./...
	cd web && npm run typecheck

clean:
	rm -f $(BINARY_NAME) $(BINARY_NAME).exe
	rm -rf web/dist
	find $(EMBED_DIR) -mindepth 1 ! -name 'index.html' -delete
