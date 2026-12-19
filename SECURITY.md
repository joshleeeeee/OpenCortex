# Security Policy

## Deployment Model

OpenCortex is designed to run on a **trusted personal host** (localhost, home LAN, or an encrypted private overlay network such as **Tailscale**). It is **not** designed to be exposed directly to the public internet without a reverse proxy, TLS, and strong authentication.

## Recommendations

- **Set a strong token**: Always pass `--token` (or `OPENCORTEX_TOKEN`) when binding beyond `127.0.0.1` or connecting from mobile devices.
- **Prefer Tailscale / VPN**: When accessing your PC host outside your home LAN, use Tailscale (or WireGuard) instead of port-forwarding HTTP directly to the internet.
- **Back up `vault/`**: Your data is stored locally in `vault/`. Use automated local or encrypted cloud backups.
- **Validate file paths**: Any code touching `notes/`, `mindmaps/`, or `assets/` must defend against path traversal attacks.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue. Instead, report it privately via GitHub Security Advisories for this repository (or contact the maintainers directly).

Please include:
- A clear description of the issue and its potential impact
- Steps to reproduce or a minimal proof of concept
- Affected version or commit hash

We will acknowledge receipt and work toward a fix promptly.
