# Changelog

## 0.1.0

- Initial release.
- Free: workspace scan for `.env` / `.env.*` files, `.gitignore` match check, high-confidence secret patterns, entropy/URL-credential heuristics, duplicate/malformed/empty-value checks, `.env.example` drift checks, Problems panel diagnostics, status bar summary, rescan on save and file changes, free text report viewer.
- Pro (offline Ed25519 key in `envGuard.pro.licenseKey`): Markdown/JSON report export, `.env.example` generation with secret-looking values blanked, custom regex rules, ignored variable names.
- Zero npm dependencies. `scripts/package.mjs` builds and validates `dist/env-guard-0.1.0.vsix` with Node built-ins only.
