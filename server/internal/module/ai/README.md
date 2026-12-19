# AI Module (Reserved)

This directory is intentionally reserved for future **optional** AI capabilities in OpenCortex.
Core functionality (`notes`, `mindmap`, `todo`, `assets`) must never depend on this module or require an AI provider.

## Planned Extension Points

- **Provider abstraction**: Local models (e.g., Ollama / llama.cpp) and BYOK cloud APIs.
- **Note assistance**: Summarization, rewriting, and contextual Q&A over selected Markdown files.
- **Semantic search**: Optional vector index stored separately inside `vault/data/` alongside SQLite FTS5.
- **Mind map drafting**: Generate a draft OpenCortex mind map JSON structure from a Markdown note.
- **Quick capture**: Parse natural language input into structured TODO / calendar events.

## Design Guidelines

1. Opt-in by default — disabled when no provider is configured.
2. Privacy first — never send local vault files externally without explicit user action.
3. Keep interfaces clean so contributors can add providers without modifying core modules.
