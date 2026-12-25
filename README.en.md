<div align="center">

# AGY Quota Ring (`agy-quota-pill`)

**Minimalist dual-arc quota ring & self-contained multi-account manager plugin for Antigravity Desktop**

[![Version](https://img.shields.io/badge/version-1.0.0-2563eb.svg)](./package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0ea5e9.svg)](#requirements)
[![Node](https://img.shields.io/badge/node-%3E%3D22.0.0-16a34a.svg)](#requirements)
[![Dependencies](https://img.shields.io/badge/npm%20dependencies-0-10b981.svg)](#project-structure)
[![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b.svg)](./LICENSE)

[简体中文](./README.md) · **English**

</div>

---

`AGY Quota Ring` embeds a compact dual-arc quota ring directly into the Antigravity chat composer toolbar to monitor your **5-hour rolling window** and **7-day weekly quota** at a glance. Click the ring to inspect live fine-grained context usage, model throughput, and dual-pool quotas, or switch accounts with an experimental windowless hot-reload—**zero external npm dependencies and no third-party account switchers required**.

## Preview

> Screenshots below are rendered from the actual plugin UI using synthetic demo data. The in-app UI is currently in Simplified Chinese.

<p align="center">
  <img src="./docs/preview-popover.png" alt="AGY Quota Ring popover and dual-arc composer indicator" width="440" />
</p>

<p align="center">
  <em>Dual-arc composer ring · 10-category context bar · Click-to-toggle Gemini/Claude card · Quick switch & hot-reload toggle</em>
</p>

<p align="center">
  <img src="./docs/preview-drawer.png" alt="AGY Account Manager side drawer" width="680" />
</p>

<p align="center">
  <em>Side account drawer · Plan tier badges (U20x / U5x / PRO / TEAM) · Dual-pool comparison · Graphical OAuth login</em>
</p>

---

## Features

- **Minimalist Dual-Arc Ring**: Top arc tracks the 5-hour quota (blue) and bottom arc tracks the weekly quota (green), automatically shifting to orange/red on low remaining balance. Mounts across the main chat, new chat, sidebar chat, and subagent composers.
- **Live Context & Telemetry**: Connects directly to the local in-page LanguageServer to show context window usage, a 10-category segmented breakdown bar (System Prompt, Rules, Skills, MCP/Extensions, Tool Definitions, Compaction Summary, User Input, AI Replies, Tool Output, Other), active model, TTFT, throughput (tok/s), and cache hit rate. Active account quota auto-refreshes every 5 minutes and refreshes immediately when opening the ring popover.
- **Dual-Pool Card & Tier Detection**: Click the quota card to toggle between `Gemini` and `Claude / GPT` pools; automatically resolves `FREE`, `PRO`, `U5x`, `U20x`, `TEAM`, and `TEAM+` tiers.
- **Isolated Official `agy` CLI Engine**: Quota refreshes, token renewals, and in-drawer OAuth logins (`agy login --no-browser`) run in an isolated data directory via the official `agy` CLI without disturbing the active desktop session.
- **Fast Switching & Windowless Hot-Reload**: Switch accounts directly from the ring popover or side drawer. Enabling the experimental **Hot-Reload** mode restarts only the main window's direct `language_server.exe` child process and reports old/new PID receipts (~3–5s). Standard restart switching prompts for confirmation if multiple Antigravity windows are open.
- **Windows Credential Manager Vault**: OAuth tokens (`access_token`, `refresh_token`, `id_token`) are stored encrypted in Windows Credential Manager (`agy-quota-pill:account:<id>`). `~/.antigravity_tools/accounts/*.json` retains only display metadata and cached quota snapshots, with automatic readback-verified migration on startup.
- **Non-Destructive Shortcut Guard**: Automatically checks Desktop and Start Menu shortcuts for `Antigravity.exe` and appends `--remote-debugging-port=0` only when missing, without overriding existing custom debug ports. Fully reversible on uninstall.

---

## How It Works

```text
Antigravity Desktop UI (Shadow DOM Ring + Side Drawer)
        │  ▲  Localhost CDP (main-frame & execution-context verified)
        ▼  │
sidecars/daemon/main.mjs  (Zero-dependency Node.js daemon)
  ├── Live Telemetry ──► Local LanguageServer / CloudCodeService
  ├── Refresh / Auth ──► Isolated official `agy` CLI subprocesses
  ├── Token Storage  ──► Windows Credential Manager (`agy-quota-pill:account:<id>`)
  └── Atomic Switch  ──► Dual-channel routed cred write ──► Hot-reload LS / Detached restart
```

---

## Requirements

| Requirement | Minimum Version | Notes |
| --- | --- | --- |
| **OS** | Windows 10 / 11 | Uses Windows Credential Manager and PowerShell |
| **Node.js** | `>= 22.0.0` | Zero external npm packages required |
| **Antigravity Desktop** | Desktop client | Requires `--remote-debugging-port` (auto-patched on shortcuts) |
| **Official `agy` CLI** | `>= 1.5.22` (`>= 1.5.28` for OAuth login) | Auto-discovered from `%LOCALAPPDATA%\agy\bin\agy.exe` or `PATH` |

---

## Quick Start

### 1. Clone and Deploy

```bash
git clone https://github.com/Ammannw/agy-quota-pill.git
cd agy-quota-pill
npm run deploy
```

`npm run deploy` will:
1. Copy runtime files into `%USERPROFILE%\.gemini\config\plugins\agy-quota-pill`;
2. Remove any obsolete files from earlier releases;
3. Start (or reload) the background daemon and non-destructively add `--remote-debugging-port=0` to `Antigravity.exe` shortcuts if absent.

> To copy files without starting the daemon, run `node scripts/deploy-plugin.mjs --no-start`.

### 2. Restart Antigravity (First Time Only)

Fully quit Antigravity and reopen it via your Desktop or Start Menu shortcut. You will see:
- The **dual-arc quota ring** at the bottom of the chat composer;
- The **Account Manager drawer button** next to the top-left search bar.

---

## Security & Privacy

- **Zero Third-Party Backends**: All calls stay strictly between localhost Antigravity DevTools, local LanguageServer, Windows Credential Manager, and the official `agy` CLI.
- **No Plaintext Tokens on Disk**: Sensitive OAuth tokens are stored exclusively in Windows Credential Manager under isolated `agy-quota-pill:account:` targets, verified via readback before stripping legacy plaintext fields.
- **Automatic Log Redaction**: `access_token`, `refresh_token`, JWTs, and sensitive key/value pairs are redacted before writing to `switch.log` or error messages.
- **Fail-Closed CDP Bridge**: Attaches only to verified Antigravity desktop pages, enforces main-frame and trusted execution-context checks before dispatching RPC calls, and uses zero `innerHTML` / `outerHTML` in injected UI code.
- **Transactional Account Deletion**: Stages rename → atomic index update → unlinks staged file → removes vault entry, rolling back on failure and persisting deleted emails in `~/.antigravity_tools/.suppressed-emails.json` so they are not auto-reimported after restart.

---

## Maintenance Commands

```bash
# Inspect daemon, injected pages, and shortcut status
npm run status

# Run built-in automated test suite (includes real Windows vault & shortcut tests)
npm test

# Manually ensure shortcut CDP flags
node sidecars/daemon/main.mjs --ensure-shortcuts

# Remove injected UI from active Antigravity pages without uninstalling
node sidecars/daemon/main.mjs --remove
```

---

## Uninstall & Restore

1. Restore only the shortcuts patched by this plugin (leaves custom flags and other tools untouched):

```bash
node sidecars/daemon/main.mjs --restore-shortcuts
```

2. Remove active UI injection and stop the daemon:

```bash
node sidecars/daemon/main.mjs --remove
```

3. Delete `%USERPROFILE%\.gemini\config\plugins\agy-quota-pill`.
4. *(Optional)* Remove `%USERPROFILE%\.antigravity_tools` and any `agy-quota-pill:account:*` entries in **Windows Credential Manager → Windows Credentials**.

---

## FAQ

<details>
<summary><strong>Why does it add <code>--remote-debugging-port=0</code> to shortcuts?</strong></summary>

Antigravity Desktop does not expose a native composer-toolbar UI extension API. Opening an ephemeral localhost-only debugging port (`=0`) lets the daemon inject a clean Shadow DOM overlay without modifying Antigravity binaries. Running `--restore-shortcuts` cleanly reverts the shortcut change.
</details>

<details>
<summary><strong>Hot-Reload vs. Standard Restart Switch?</strong></summary>

- **Hot-Reload (Experimental)**: Writes the target account credentials and restarts only the main window's direct `language_server.exe` child process—keeping your open window intact (~3–5s). Automatically aborts if multiple main windows own hub language servers.
- **Standard Restart**: Writes credentials and relaunches Antigravity outside its Job Object for maximum reliability, prompting for confirmation if multiple windows are open.
</details>

<details>
<summary><strong>Does it support macOS or Linux?</strong></summary>

Currently Windows 10/11 only (relies on Windows Credential Manager and PowerShell). Issues and PRs for macOS Keychain / Linux Secret Service support are welcome.
</details>

---

## Project Structure

```text
agy-quota-pill/
├── docs/                      # Synthetic demo screenshots for README
├── scripts/
│   └── deploy-plugin.mjs      # Deploy, clean obsolete files, reload daemon
├── sidecars/daemon/
│   ├── main.mjs               # Background daemon & CDP RPC router
│   └── sidecar.json           # Antigravity sidecar manifest
├── src/
│   ├── account-store.mjs      # Local index, ordering, transactional delete & suppression
│   ├── agy-cli.mjs            # Isolated official `agy` CLI refresh, renew & OAuth login
│   ├── agy-switch-bridge.mjs  # Multi-account orchestration, fast-switch & live sync
│   ├── cdp-client.mjs         # Hardened local CDP session with frame/context checks
│   ├── client-drawer.js       # Side drawer UI for managing & adding accounts
│   ├── client-widget.js       # Dual-arc composer ring, popover & context breakdown bar
│   ├── detached-switch.mjs    # Detached restart & experimental hot-reload worker
│   ├── live-sync.mjs          # Dual-channel routed credential switch & desktop sync
│   ├── shortcut-guard.mjs     # Non-destructive shortcut CDP patching & restore
│   ├── tier-resolver.mjs      # Plan tier classification & local cache
│   └── token-vault.mjs        # Windows Credential Manager vault & batched I/O
├── test/
│   └── run-tests.mjs          # Zero-dependency automated test suite
├── LICENSE
├── package.json
└── plugin.json
```

---

## License

Licensed under the [MIT License](./LICENSE) © 2026 [Ammannw](https://github.com/Ammannw).
