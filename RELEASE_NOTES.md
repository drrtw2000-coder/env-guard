## Env Guard 0.1.0 — first release

Offline VS Code extension for `.env` hygiene: catches unignored `.env` / `.env.*` files, secret-looking dotenv values, duplicate/malformed keys, and drift between `.env` and `.env.example`.

### Highlights
- Problems panel diagnostics + status bar counts; rescan on save and file-watcher events.
- Built-in secret patterns (AWS, GitHub/GitLab/npm, `sk-` keys, Stripe live, Slack, Google, SendGrid, private keys, JWT warning), entropy heuristic, URL credentials. Values never appear in diagnostics or exports.
- `.gitignore` coverage check and template drift checks.
- **Pro (USD 29 one-time, https://buy.polar.sh/polar_cl_9UhTf0DmS7HNOchOfhWAJkcVQmuVO1mhIspDe26aHaQ):** Markdown/JSON export, `.env.example` generation with secret-looking values blanked, custom regex rules and ignored variable names. Verified offline with an Ed25519 `EG1...` key; no network calls, no telemetry.

### Install
- Download `env-guard-0.1.0.vsix` below, then in VS Code: Extensions view → `...` → **Install from VSIX...**
  Or from PowerShell: `code --install-extension env-guard-0.1.0.vsix`
- Free core; optional Pro license key pasted into Settings → `Env Guard › Pro: License Key`. Requires VS Code 1.85 or newer.

### Honest limits
Not a git-history scanner or full secret scanner; pattern/entropy checks can miss or over-flag; workspace `.gitignore` subset only; `.env` / `.env.*` files only; custom regexes run without a timeout. Full list in README.

### Support
Issues: https://github.com/drrtw2000-coder/env-guard/issues · Support: https://github.com/drrtw2000-coder/env-guard/issues · Pro terms: `PRO_TERMS.md`
