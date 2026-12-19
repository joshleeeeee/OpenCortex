# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Initial open-source monorepo scaffold for OpenCortex.
- Bilingual README (`README.md`, `README.zh-CN.md`), MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`.
- Finalized `docs/PRD.md` and `docs/ARCHITECTURE.md`.
- Go backend skeleton (`server/`) with Gin router, Bearer token middleware, SQLite WAL + FTS5 bootstrap, modular route stubs (`notes`, `mindmap`, `todo`, `assets`), reserved `ai` module folder, and `go:embed` SPA fallback.
- React + TypeScript + Vite + Tailwind + Capacitor frontend skeleton (`web/`) with responsive desktop/mobile layout shell and three independent tab placeholders.
- GitHub Actions CI workflow, Issue/PR templates, `Makefile`, `scripts/build.ps1`, `Dockerfile`, and `docker-compose.yml`.
