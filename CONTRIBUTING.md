# Contributing to OpenCortex

Thank you for your interest in contributing to OpenCortex!

## Development Setup

### Prerequisites
- Go 1.22+
- Node.js 20+ and npm
- Git
- Android Studio (optional, for Capacitor Android work)

### Running Locally

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/opencortex-dev/opencortex.git
   cd opencortex
   ```
2. Start the Go backend:
   ```bash
   cd server
   go mod tidy
   go run ./cmd/opencortex --port 8090 --vault ../vault
   ```
3. In a separate terminal, start the React frontend:
   ```bash
   cd web
   npm install
   npm run dev
   ```

## Project Conventions

- **Keep modules decoupled**: `notes`, `mindmap`, and `todo` are intentionally independent tabs and backend modules. Shared media lives under `assets`.
- **Preserve local-first guarantees**: Never silently compress original user images or lock Markdown content inside binary blobs.
- **Formatting**:
  - Go: run `gofmt` and `go vet ./...`
  - TypeScript/React: run `npm run typecheck` and `npm run build`
  - Follow `.editorconfig` settings.

## Branch & Pull Request Workflow

1. Create a descriptive branch from `main` (e.g., `feat/notes-search`, `fix/asset-range-header`).
2. Keep PRs focused and small. Include screenshots or recordings for UI changes.
3. Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages and PR titles:
   - `feat:` new feature
   - `fix:` bug fix
   - `docs:` documentation only
   - `refactor:` code change that neither fixes a bug nor adds a feature
   - `chore:` build, CI, or dependency maintenance
4. Ensure CI checks pass before requesting review.

## Issues

Use the Issue templates in `.github/ISSUE_TEMPLATE/` to report bugs or propose features.
