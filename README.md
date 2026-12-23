# Env Guard

A small, offline VS Code extension that catches the mistakes that leak `.env` files: a `.env` that is not matched by `.gitignore`, a real-looking secret left in a dotenv value, duplicate or malformed lines, and drift between `.env` and `.env.example`.

**Free core, no account, no telemetry, no network calls.** Optional **Env Guard Pro** (USD 29 one-time) unlocks report export, `.env.example` generation, and custom rules.

## Free features

- **Scan workspace** — finds `.env` and `.env.*` files (skipping `node_modules`, `.git`, build output, virtualenvs and anything in `envGuard.exclude`).
- **Problems panel diagnostics** sourced from `Env Guard` with line numbers.
- **Status bar item** — error/warning counts; click for the full report.
- **Rules (free):**
  - `env-not-ignored` (error): a non-template `.env*` file is not matched by any `.gitignore` in the workspace.
  - Secret-value checks: high-confidence patterns (AWS access key IDs, GitHub/npm/GitLab tokens, `sk-` API keys, Stripe live keys, Slack tokens, Google API keys, SendGrid keys, private-key blocks), plus a JWT warning, an entropy heuristic for sensitive variable names, and URLs with embedded credentials. Messages name the variable, never the value.
  - `duplicate-key`, `empty-value`, malformed lines, invalid variable names, unterminated quotes, trailing characters.
  - `.env` vs `.env.example` drift (`missing-from-template`, `undocumented-key`) for `.env` in folders that have `.env.example`, `.env.sample`, `.env.template`, `.env.dist`, or `.env.defaults`.
- **Rescan on save** of `.env*` / `.gitignore` files and on file-watcher events (`envGuard.scanOnSave`).
- **Report viewer** — free "Show Last Report" output includes file names, variable names, line numbers, and messages (no values).

## Env Guard Pro (license-gated)

Free features never require or check a license key. Pro commands check `envGuard.pro.licenseKey` before running and show an "Open License Setting" prompt if it is missing or invalid.

1. **Export report** (`Env Guard Pro: Export Report (Markdown or JSON)`) — save the current scan as Markdown or JSON. Reports contain file names and variable names only, never values.
2. **Generate `.env.example`** (`Env Guard Pro: Generate .env.example From a .env File`) — pick a `.env`, write a sibling `.env.example` with secret-looking values blanked, non-secret defaults kept, duplicates collapsed, and values quoted when needed. Existing `.env.example` is only replaced after a confirmation dialog.
3. **Custom rules** — `envGuard.pro.customPatterns` (extra JavaScript regexes with a name and severity, max 50 rules, regex up to 300 chars) and `envGuard.pro.ignoreKeys` (variable names to skip in secret checks, `*` wildcard supported). Ignored entirely when no valid Pro key is active; invalid patterns are skipped and listed as configuration warnings.

### Free vs Pro

| Capability | Free | Pro (USD 29 one-time) |
| --- | --- | --- |
| Scan workspace `.env` / `.env.*` | Yes | Yes |
| Problems panel diagnostics and status bar summary | Yes | Yes |
| `.gitignore` coverage check (`env-not-ignored`) | Yes | Yes |
| Built-in secret patterns, entropy heuristic, URL credentials | Yes | Yes |
| Duplicate/malformed/empty-value checks | Yes | Yes |
| `.env` vs `.env.example` drift checks | Yes | Yes |
| Rescan on save and file-watcher events | Yes | Yes |
| Show Last Report (text, no values) | Yes | Yes |
| Export report as Markdown or JSON | — | Yes |
| Generate `.env.example` from a `.env` | — | Yes |
| Custom regex rules | — | Yes |
| Ignore variable names in secret checks | — | Yes |
| License key needed | Never | `envGuard.pro.licenseKey` (machine scope) |
| Account, telemetry, network calls | None | None |

## Install

Requires VS Code 1.85 or newer. No npm install is needed to install or run.

- **GitHub release:** download `env-guard-0.1.0.vsix` from the release assets at <https://github.com/drrtw2000-coder/env-guard/releases>.
- **From VSIX:** in VS Code, open the Extensions view, click the `...` menu, choose **Install from VSIX...**, and pick `env-guard-0.1.0.vsix`.

  Or from PowerShell:

  ```powershell
  code --install-extension env-guard-0.1.0.vsix
  ```

Then open a folder and run **Env Guard: Scan Workspace for .env Issues** from the Command Palette.

## Env Guard Pro — USD 29 one-time

Purchase at **https://buy.polar.sh/polar_cl_9UhTf0DmS7HNOchOfhWAJkcVQmuVO1mhIspDe26aHaQ** (one-time charge, no subscription, no account). After purchase, your `EG1...` license key is sent to the email address on your order (manual fulfillment; if it does not arrive, open an issue with your order ID).

### Pro license key — how it works

- Format: `EG1.<base64url payload>.<base64url Ed25519 signature>`.
- Payload (JSON): `{ "v": 1, "product": "env-guard", "tier": "pro", "licenseId": "...", "issuedAt": "...", "expiresAt": null | "<ISO date>" }`.
- Verification is **offline** with the Ed25519 public key embedded in the extension. There is **no license server call**, no account, and no data sent anywhere.
- Paste the `EG1...` key you receive by email into VS Code Settings → `Env Guard › Pro: License Key` (`envGuard.pro.licenseKey`, machine scope), then run **Env Guard: Show License Status** (and the Pro commands). Keys are not tied to one machine; you can paste the same key into any machine you use.
- If your key is missing or invalid, free features continue to work exactly the same.
- Honesty: this is an entitlement check, not DRM. The extension is readable JavaScript and the public key ships in it; anyone can edit the source. No private key material ships in the VSIX.
- Offline keys cannot be revoked online. A key stays valid until its optional `expiresAt` date, if one was set on your order. See `PRO_TERMS.md` for the plain-language Pro terms note.

## Settings

| Setting | Scope | Purpose |
| --- | --- | --- |
| `envGuard.scanOnSave` | window | Rescan when a `.env*` or `.gitignore` file is saved (default `true`). |
| `envGuard.exclude` | window | Directory names skipped while walking (default list in `package.json`; `.git` is always skipped). |
| `envGuard.pro.licenseKey` | machine | Pro license key (default `""`). |
| `envGuard.pro.customPatterns` | window | **Pro.** Array of `{name, pattern, severity}`, max 50 rules, regex up to 300 chars. |
| `envGuard.pro.ignoreKeys` | window | **Pro.** Variable names to skip in secret checks. |

## What Env Guard does NOT do

- It is not a full secret scanner or a Git history scanner. It does not run `git`, inspect commits, or tell you whether a file is already tracked or was leaked in the past.
- Gitignore checks use the workspace's `.gitignore` files only (root and nested, with basic negation, anchoring, `*`, `**`, `?`, and character classes). `.git/info/exclude`, global gitignore files, and git's rule that a file cannot be re-included inside an ignored directory are not modelled.
- Secret detection is pattern- and entropy-based. It will miss real secrets that do not match a rule and can flag high-entropy non-secret values under sensitive-looking names. Placeholders such as `changeme`, `your_*`, `<...>`, `${VAR}`, `example`, `xxx` and common defaults are skipped.
- Custom regexes run inside the Extension Host with no timeout; a poorly written pattern can be slow. Patterns that match empty text are rejected.
- It scans `.env` and `.env.*` file names only, not `*.env`, `.envrc`, YAML, or other config formats.
- The workspace walk stops after 20,000 files or 20 directory levels (the report notes when results may be incomplete). It skips symlinked directories and does not follow files changed outside VS Code's watchers.
- No online license activation, no account system, no cloud sync, no telemetry, no automatic secret rotation, no automatic editing of `.gitignore`.
- Diagnostics and exports never include secret values, but an exported report does include workspace-relative file names and variable names.
- No support SLA, guaranteed updates, or fitness-for-purpose guarantee is included with a purchase.

## Other independent tools

Other independent tools by the same author are listed on the [project storefront](https://drrtw2000-coder.github.io/nonpagebench-store/). A free zero-dependency Agent Attack-Graph Prover CLI is at [EnvGuard PCC](https://github.com/drrtw2000-coder/env-guard-pcc). Two public preview pages are also available: [Workflow Vault preview](https://drrtw2000-coder.github.io/workflow-vault-preview/) and [Local Trade Quote preview](https://drrtw2000-coder.github.io/local-trade-quote-preview/). These tools are separate from Env Guard; see those pages for their current features and availability. Some listings may be pending purchase or not yet available for sale.

## Support and license

- **Support:** https://github.com/drrtw2000-coder/env-guard/issues — best-effort replies. Do not send real `.env` values in support requests.
- **Free core code:** MIT License — see `LICENSE`.
- **Pro:** optional paid one-time USD 29 license; see `PRO_TERMS.md` for the plain-language terms note. Pro does not change the MIT license of the free core code.
