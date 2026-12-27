# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in `infra-lab` (such as XSS/SVG sanitization bypasses, local companion server authorization bypasses, command injection in CLI scripts, or credential leakage), please **do not** open a public issue with exploit details.

Instead:
1. Use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" under the repository's **Security** tab), or
2. Contact the maintainer (`BailanCaptain`) with a clear reproduction, affected files/versions, and impact assessment.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Architecture & Trust Boundaries

`infra-lab` operates in two distinct modes with different security boundaries:

### 1. Static Web Application (GitHub Pages / `dist/`)
- Runs **100% client-side** in the browser with no backend API, no analytics/telemetry, and no required credentials.
- All wiki SVGs are sanitized through a strict positive allowlist (`src/content/wiki/diagram-sanitize.ts`) and validated as strict XML 1.0 during build/CI.
- Paste/import helpers (e.g., startup commands, configs, logs) run locally in the browser and automatically redact common credential flags (`--api-key`, tokens, etc.) when sharing or handing off context. **Still, never paste sensitive production secrets or private keys into public issues or shared screenshots.**

### 2. Optional Local Companion Server (`pnpm dev:all` / `server/`)
- **Strictly local-only (`127.0.0.1`)**: `server/` is designed solely for local developer workflows (local AI Q&A, editorial Drop/Review, and status inspection). It binds exclusively to `127.0.0.1`, enforces loopback + same-origin checks + `x-wiki-review: 1` header guards + strict CSP, and never exposes configured API keys or `claudeEnv` values through `/api/wiki/status`.
- **Unsupported deployment**: Do **not** expose `server/` directly to a LAN, reverse proxy without authentication, or the public internet. It is not a multi-tenant production web server.
- **External CLI / API providers**: When opting into local AI Q&A or editorial automation, keep API keys in environment variables or in the optional gitignored local override file `wiki/sync.config.local.json` (read by `scripts/wiki/sync-config.ts`) and never commit credentials to the repository.
