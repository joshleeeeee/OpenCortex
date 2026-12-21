# OpenCortex

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.22+-00ADD8?logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](./web/package.json)
[![Capacitor](https://img.shields.io/badge/Capacitor-6-119EFF?logo=capacitor&logoColor=white)](./web/capacitor.config.ts)

**OpenCortex** is a local-first personal productivity hub built for clarity, speed, and full data ownership. It combines three decoupled modules in a single lightweight shell:

1. **Markdown Notes** — Obsidian-like live preview (CodeMirror 6), Mermaid diagram rendering, folder tree, instant full-text search (SQLite FTS5), and lossless local image/video embedding.
2. **Mind Maps** — Custom canvas engine with `.mm.json` primary format, XMind-compatible `.xmind` import/export, sheet themes, boundaries & markers, KaTeX equation editing, in-place code blocks (Lezer highlighting with 5 switchable themes), and tiered lossless image viewing (800px thumbnails on the canvas, 100% original image in the lightbox).
3. **Calendar & TODO** — Lists & Inbox, priorities, subtasks, RRULE recurrence, macOS-style Day/Week/Month calendar views (24h timeline, 15-min drag/resize, inline edit, keyboard shortcuts), incremental `/api/todos/sync`, plus planned Android offline caching, exact reminders, and a native Home Screen Widget.

> **Workspace & UX**: Bilingual EN/ZH interface, Light / Dark / Pure Black OLED themes, custom global context menus, unified dropdown components, and session state persistence across reloads. Everything—notes, mind maps, lossless images, and videos—lives locally on your PC inside a single plain directory (`vault/`). Your Android phone connects over LAN or Tailscale.

## Architecture

```text
PC Host (Single Go Binary + go:embed)
  ├── Local vault/ (notes/*.md, mindmaps/*.mm.json, assets/originals/, assets/thumbs/, data/vault.db)
  ├── HTTP/REST API + HTTP Range video streaming + FTS5 full-text search
  └── Embedded React/TS Web UI (accessible from PC browser)

Android App (Capacitor 6 APK)
  ├── Shared React/TS responsive UI (95% code reuse with PC Web)
  ├── Local offline TODO/schedule cache (Last-Write-Wins sync)
  ├── Exact offline alarms (@capacitor/local-notifications)
  └── Native Home Screen Widget (Kotlin / Jetpack Glance)
```

See [docs/PRD.md](./docs/PRD.md) and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full design.

## Data & Asset Storage

All user data stays inside the single plain `vault/` directory:

```text
vault/
├── notes/                              # Plain .md files (folder hierarchy preserved)
├── mindmaps/                           # Plain .mm.json files (folder hierarchy preserved)
├── assets/
│   ├── originals/<hash[:2]>/<sha256><ext>  # Lossless originals (SHA-256 deduplicated)
│   └── thumbs/                         # Auto-generated 800px max-edge raster thumbnails
└── data/
    └── vault.db                        # SQLite (WAL): FTS5 index, assets_meta, TODO/Calendar
```

- **Markdown Notes (`vault/notes/*.md`)** — Saved as plain `.md` files preserving the real folder structure so external editors (e.g., Obsidian, VS Code) can read and back them up directly. Full-text search is backed by the SQLite FTS5 `notes_index` virtual table (`unicode61`).
- **Mind Maps (`vault/mindmaps/*.mm.json`)** — Stored as plain JSON referencing media strictly by `assetHash` (no Base64 bloat). Importing `.xmind` extracts embedded media into the asset store; exporting `.xmind` reads lossless originals back by `assetHash` and repacks them.
- **Media Assets (`vault/assets/`)** — Uploaded files are streamed through SHA-256 for content-addressed deduplication under `assets/originals/<hash[:2]>/<sha256><ext>`. Raster images automatically get an 800px max-edge thumbnail in `assets/thumbs/` for smooth canvas rendering while the lightbox loads the 100% original. Videos stream via HTTP Range requests. Metadata lives in `assets_meta`, and `POST /api/assets/gc` scans `.md` and `.mm.json` references to remove orphan files.
- **Calendar & TODO (`vault/data/vault.db`)** — Stored in SQLite (WAL mode with foreign keys) across `todo_lists`, `todos`, and `todo_subtasks`, with `updated_at` and `deleted_at` soft-delete tombstones enabling Last-Write-Wins incremental sync via `/api/todos/sync`.

## Repository Layout

```text
opencortex/
├── .github/                  # CI workflows, Issue & PR templates
├── docs/                     # PRD, architecture, and design docs
├── scripts/                  # Cross-platform build helper scripts
├── server/                   # Go backend (Gin + pure-Go SQLite + go:embed)
│   ├── cmd/opencortex/       # Application entrypoint
│   └── internal/
│       ├── api/              # Router and middleware (CORS, Bearer token)
│       ├── config/           # Flags / env configuration
│       ├── module/           # Decoupled domains: notes, mindmap, todo, assets, ai (reserved)
│       ├── storage/          # SQLite WAL + FTS5 schema initialization
│       └── webui/            # go:embed target for built frontend assets
├── web/                      # React + TypeScript + Vite + Tailwind + Capacitor
│   └── src/
│       ├── components/       # Shared shell, custom context menus, unified Select dropdown
│       ├── features/         # Independent tabs: notes, mindmap, todo
│       ├── i18n/             # Bilingual EN/ZH message catalogs
│       ├── services/         # API client (supports LAN/Tailscale host + token)
│       └── stores/           # Zustand app state
├── Dockerfile                # Multi-stage container build
├── docker-compose.yml        # Optional NAS / home-server deployment
└── Makefile                  # Dev, build, test, and clean targets
```

## Quick Start

### Prerequisites
- **Go 1.22+** (no CGO required—uses `modernc.org/sqlite`)
- **Node.js 20+** and `npm`
- Optional: **Android Studio** (for building the Capacitor APK)

### Development Mode

Run backend and frontend in two terminals with hot reload:

```bash
# Terminal 1: Go backend (listens on :8090)
cd server
go mod tidy
go run ./cmd/opencortex

# Terminal 2: React frontend (proxies /api -> http://localhost:8090)
cd web
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### Single-Binary Release Build

Build the frontend, copy it into `server/internal/webui/dist`, and compile one self-contained executable:

```bash
# Linux / macOS
make build

# Windows (PowerShell)
./scripts/build.ps1
```

Run the resulting binary:

```bash
./opencortex --port 8090 --vault ./vault --token your-secret-token
```

### Docker (Optional)

```bash
docker compose up -d --build
```

Data is persisted in `./vault` mounted to `/data/vault`.

## Roadmap

- [x] **Phase 0**: Open-source monorepo scaffold, PRD, architecture, CI, and Docker setup
- [x] **Phase 1**: Go vault API + Markdown live preview (CodeMirror 6 + Mermaid), FTS5 search, lossless image & Range video playback, EN/ZH i18n, and Light/Dark/OLED themes
- [x] **Phase 2**: Custom mind map canvas engine (`.mm.json`), `.xmind` import/export, sheet themes, boundaries & markers, KaTeX equations, in-place code blocks (Lezer), and thumbnail/original lightbox pipeline
- [x] **Phase 3**: Calendar & TODO lists, RRULE recurrence, macOS-style Day/Week/Month timeline with drag/resize/inline edit/shortcuts, global custom context menus, unified Select, and incremental `/api/todos/sync` API
- [ ] **Phase 4**: Android Capacitor packaging, offline cache, exact `AlarmManager` notifications, Jetpack Glance widget
- [ ] **Future (`module/ai`)**: Optional local / BYOK AI features (summarization, semantic search, note-to-mindmap)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening a PR.

## Security

OpenCortex is designed for local, LAN, or Tailscale use. Please read [SECURITY.md](./SECURITY.md) before exposing the service on any network.

## License

Released under the [MIT License](./LICENSE).
