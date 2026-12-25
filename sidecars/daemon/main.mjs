#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgySwitchBridge } from '../../src/agy-switch-bridge.mjs';
import {
  CdpPageSession,
  discoverCdpPort,
  listEligiblePages,
} from '../../src/cdp-client.mjs';
import {
  ensureShortcutsCdpFlag,
  inspectShortcutsCdpFlag,
  restoreShortcutsCdpFlag,
} from '../../src/shortcut-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const PID_FILE = path.join(PLUGIN_ROOT, '.daemon.pid');
const LOG_FILE = path.join(PLUGIN_ROOT, 'daemon.log');
const DRAWER_FILE = path.join(PLUGIN_ROOT, 'src', 'client-drawer.js');
const WIDGET_FILE = path.join(PLUGIN_ROOT, 'src', 'client-widget.js');
const PKG_FILE = path.join(PLUGIN_ROOT, 'package.json');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_FILE, 'utf8'));
    return String(pkg.version || '1.0.0');
  } catch {
    return '1.0.0';
  }
}

const PLUGIN_VERSION = readVersion();

function log(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
  try {
    // 超过 512KB 自动截断旧日志，避免长期运行膨胀
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 512 * 1024) {
      fs.writeFileSync(LOG_FILE, line, 'utf8');
    } else {
      fs.appendFileSync(LOG_FILE, line, 'utf8');
    }
  } catch {}
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function acquirePidLock(replaceExisting = false) {
  try {
    if (fs.existsSync(PID_FILE)) {
      const old = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
      const oldPid = Number(old?.pid);
      if (oldPid && oldPid !== process.pid && isPidAlive(oldPid)) {
        if (!replaceExisting) {
          log('INFO', `Daemon already running (pid=${oldPid}), exiting.`);
          return false;
        }
        try {
          process.kill(oldPid, 'SIGTERM');
          log('INFO', `Replaced existing daemon (pid=${oldPid}).`);
        } catch {}
      }
    }
  } catch {}

  try {
    fs.writeFileSync(
      PID_FILE,
      JSON.stringify({ pid: process.pid, version: PLUGIN_VERSION, startedAt: new Date().toISOString() }),
      'utf8'
    );
  } catch (err) {
    log('WARN', `Failed to write PID file: ${err?.message || err}`);
  }
  return true;
}

function releasePidLock() {
  try {
    if (!fs.existsSync(PID_FILE)) return;
    const cur = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
    if (Number(cur?.pid) === process.pid) {
      fs.unlinkSync(PID_FILE);
    }
  } catch {}
}

function safeJsonForJs(val) {
  return JSON.stringify(val === undefined ? null : val).replace(
    /[<>/\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

export class QuotaPillDaemon {
  constructor({ bridge = null, pluginRoot = PLUGIN_ROOT } = {}) {
    this.pluginRoot = pluginRoot;
    this.bridge = bridge || new AgySwitchBridge({ pluginRoot });
    this.sessions = new Map(); // pageId -> { session, url, injectedAt }
    this.running = false;
    this.tickTimer = null;
    this.tickBusy = false;
    this.widgetSource = '';
    this.widgetMtimeMs = 0;
    this.lastShortcutCheckAt = 0;
    this.shortcutCheckInFlight = false;
  }

  _loadWidgetSource() {
    const statW = fs.statSync(WIDGET_FILE);
    const hasDrawer = fs.existsSync(DRAWER_FILE);
    const statD = hasDrawer ? fs.statSync(DRAWER_FILE) : null;
    const sig = `${statW.mtimeMs}:${statD ? statD.mtimeMs : 0}`;
    if (!this.widgetSource || sig !== this.widgetMtimeMs) {
      const drawerRaw = hasDrawer ? fs.readFileSync(DRAWER_FILE, 'utf8') : '';
      const widgetRaw = fs.readFileSync(WIDGET_FILE, 'utf8');
      this.widgetSource = `${drawerRaw}\n${widgetRaw}`.replace(/__AGY_QUOTA_PILL_VERSION__/g, PLUGIN_VERSION);
      this.widgetMtimeMs = sig;
    }
    return this.widgetSource;
  }

  async _ensureShortcutsGuarded(reason = 'startup') {
    if (this.shortcutCheckInFlight) return null;
    this.shortcutCheckInFlight = true;
    this.lastShortcutCheckAt = Date.now();
    try {
      const res = await ensureShortcutsCdpFlag({ pluginDir: this.pluginRoot });
      if (res.error) {
        log('WARN', `Shortcut guard (${reason}) error: ${res.error}`);
      } else if (res.supported) {
        log(
          'INFO',
          `Shortcut guard (${reason}): matched=${res.matched}, patched=${res.patched.length}, alreadySet=${res.alreadySet.length}`
        );
        if (res.patched.length > 0) {
          log(
            'INFO',
            `已自动为 ${res.patched.length} 个 Antigravity 快捷方式补齐 --remote-debugging-port=0，下次重启 Antigravity 后插件圆环将自动生效。`
          );
        }
      }
      return res;
    } finally {
      this.shortcutCheckInFlight = false;
    }
  }

  async _handleBindingCall(rawPayload, session) {
    let req;
    try {
      req = JSON.parse(String(rawPayload || ''));
    } catch {
      return;
    }
    const id = req?.id;
    const action = String(req?.action || '');
    const params = req?.params && typeof req.params === 'object' ? req.params : {};
    if (id === undefined || id === null) return;

    let response;
    try {
      if (action === 'ping') {
        const k = this.bridge.getKernelInfo();
        response = { ok: true, data: { version: PLUGIN_VERSION, pid: process.pid, kernelSource: k.source, agyCli: k.agyCli || null } };
      } else if (action === 'accounts:list') {
        const data = await this.bridge.listAccountsCached();
        response = { ok: true, data };
      } else if (action === 'accounts:refresh') {
        const accountId = typeof params.accountId === 'string' ? params.accountId : '';
        const data = await this.bridge.refreshAccounts(accountId);
        response = { ok: true, data };
      } else if (action === 'accounts:switch') {
        const accountId = typeof params.accountId === 'string' ? params.accountId : '';
        const liveSnapshot = params.liveSnapshot && typeof params.liveSnapshot === 'object' ? params.liveSnapshot : null;
        const hotReload = Boolean(params.hotReload);
        const confirmMultiWindow = Boolean(params.confirmMultiWindow);
        const forceRenew = Boolean(params.forceRenew);
        const data = await this.bridge.switchAccount(accountId, liveSnapshot, { hotReload, confirmMultiWindow, forceRenew });
        response = { ok: true, data };
      } else if (action === 'accounts:hot-reload-status') {
        const jobId = typeof params.jobId === 'string' ? params.jobId : '';
        const data = this.bridge.getHotReloadStatus(jobId);
        response = { ok: true, data };
      } else if (action === 'accounts:sync-current') {
        const data = await this.bridge.syncCurrentAccountNow({
          email: typeof params.email === 'string' ? params.email : '',
          name: typeof params.name === 'string' ? params.name : '',
          tierId: typeof params.tierId === 'string' ? params.tierId : '',
          tierName: typeof params.tierName === 'string' ? params.tierName : '',
          pools: params.pools && typeof params.pools === 'object' ? params.pools : null,
          validationRequired: typeof params.validationRequired === 'boolean' ? params.validationRequired : undefined,
          validationUrl: typeof params.validationUrl === 'string' ? params.validationUrl : '',
        });
        response = { ok: true, data };
      } else if (action === 'live:sync') {
        const data = await this.bridge.syncLiveTelemetry({
          email: typeof params.email === 'string' ? params.email : '',
          name: typeof params.name === 'string' ? params.name : '',
          tierId: typeof params.tierId === 'string' ? params.tierId : '',
          tierName: typeof params.tierName === 'string' ? params.tierName : '',
          pools: params.pools && typeof params.pools === 'object' ? params.pools : null,
          validationRequired: typeof params.validationRequired === 'boolean' ? params.validationRequired : undefined,
          validationUrl: typeof params.validationUrl === 'string' ? params.validationUrl : '',
          allowKeyringImport: params.allowKeyringImport !== false,
          force: Boolean(params.force),
        });
        response = { ok: true, data };
      } else if (action === 'accounts:manage') {
        const data = await this.bridge.openAccountManager();
        response = { ok: true, data };
      } else if (action === 'accounts:label') {
        const accountId = typeof params.accountId === 'string' ? params.accountId : '';
        const customLabel = typeof params.customLabel === 'string' ? params.customLabel : '';
        const data = await this.bridge.updateAccountLabel(accountId, customLabel);
        response = { ok: true, data };
      } else if (action === 'accounts:delete') {
        const accountId = typeof params.accountId === 'string' ? params.accountId : '';
        const data = await this.bridge.deleteAccount(accountId);
        response = { ok: true, data };
      } else if (action === 'accounts:reorder') {
        const orderedIds = Array.isArray(params.orderedIds) ? params.orderedIds : [];
        const data = await this.bridge.reorderAccounts(orderedIds);
        response = { ok: true, data };
      } else if (action === 'accounts:add:start') {
        const data = await this.bridge.startAddAccountOAuth();
        response = { ok: true, data };
      } else if (action === 'accounts:add:code') {
        const code = typeof params.code === 'string' ? params.code : '';
        const data = await this.bridge.submitAddAccountCode(code);
        response = { ok: true, data };
      } else if (action === 'accounts:add:status') {
        const data = await this.bridge.getAddAccountStatus();
        response = { ok: true, data };
      } else if (action === 'accounts:add:cancel') {
        const data = this.bridge.cancelAddAccount();
        response = { ok: true, data };
      } else if (action === 'accounts:add:token') {
        const refreshToken = typeof params.refreshToken === 'string' ? params.refreshToken : '';
        const data = await this.bridge.submitAddAccountToken(refreshToken);
        response = { ok: true, data };
      } else if (action === 'accounts:add:openUrl') {
        const url = typeof params.url === 'string' ? params.url : '';
        const data = this.bridge.openAddAccountUrl(url);
        response = { ok: true, data };
      } else if (action === 'tier:remember') {
        const data = this.bridge.rememberLiveTier({
          email: typeof params.email === 'string' ? params.email : '',
          tierId: typeof params.tierId === 'string' ? params.tierId : '',
          tierName: typeof params.tierName === 'string' ? params.tierName : '',
        });
        response = { ok: true, data };
      } else {
        response = { ok: false, error: `Unknown action: ${action}` };
      }
    } catch (err) {
      response = { ok: false, error: String(err?.message || err || 'RPC failed') };
    }

    if (session.closed) return;
    try {
      const expr = `window.__agyQuotaPillResolve && window.__agyQuotaPillResolve(${safeJsonForJs(id)}, ${safeJsonForJs(response)})`;
      await session.evaluate(expr, false, 4000);
    } catch {}
  }

  async _ensureInjected(entry) {
    if (!entry || entry.session.closed) return;
    const src = this._loadWidgetSource();
    const srcSig = String(this.widgetMtimeMs || '');
    const state = await entry.session.evaluate(
      `(() => {
        const inst = window.__agyQuotaPill;
        if (!inst) return 'missing';
        if (inst.version !== ${safeJsonForJs(PLUGIN_VERSION)} || inst.__srcSig !== ${safeJsonForJs(srcSig)}) return 'outdated';
        if (typeof inst.ensureMounted === 'function') inst.ensureMounted();
        return 'ok';
      })()`,
      false,
      4000
    );
    if (state === 'ok') return;

    await entry.session.evaluate(`${src}\nif (window.__agyQuotaPill) window.__agyQuotaPill.__srcSig = ${safeJsonForJs(srcSig)};`, false, 8000);
    entry.injectedAt = Date.now();
    log('INFO', `Injected widget v${PLUGIN_VERSION} into page ${entry.pageId}`);
  }

  async tick() {
    if (!this.running || this.tickBusy) return;
    this.tickBusy = true;
    try {
      const port = discoverCdpPort();
      if (!port) {
        // 若未检测到 CDP 调试端口（如全新机器首次启动），每隔 5 分钟后台补检一次快捷方式参数
        if (Date.now() - this.lastShortcutCheckAt >= 5 * 60 * 1000) {
          void this._ensureShortcutsGuarded('no-cdp-port');
        }
        return;
      }

      let pages = [];
      try {
        pages = await listEligiblePages(port);
      } catch {
        return;
      }

      const activeIds = new Set(pages.map((p) => p.id));
      for (const [pageId, entry] of [...this.sessions.entries()]) {
        if (!activeIds.has(pageId) || entry.session.closed) {
          entry.session.close();
          this.sessions.delete(pageId);
        }
      }

      for (const page of pages) {
        let entry = this.sessions.get(page.id);
        if (!entry || entry.session.closed) {
          const session = new CdpPageSession(page.webSocketDebuggerUrl, {
            onClose: () => {
              if (this.sessions.get(page.id)?.session === session) {
                this.sessions.delete(page.id);
              }
            },
            onBindingCall: (payload, sess) => this._handleBindingCall(payload, sess),
          });
          try {
            await session.connect(3500);
            await session.enableRuntimeAndBinding();
            entry = { pageId: page.id, url: page.url, session, injectedAt: 0 };
            this.sessions.set(page.id, entry);
          } catch {
            session.close();
            continue;
          }
        }
        try {
          await this._ensureInjected(entry);
        } catch (err) {
          log('WARN', `Ensure injected failed (${page.id}): ${err?.message || err}`);
        }
      }
    } finally {
      this.tickBusy = false;
    }
  }

  async removeFromAllPages() {
    const port = discoverCdpPort();
    if (!port) return;
    let pages = [];
    try {
      pages = await listEligiblePages(port);
    } catch {
      return;
    }
    for (const page of pages) {
      const session = new CdpPageSession(page.webSocketDebuggerUrl);
      try {
        await session.connect(2500);
        await session.evaluate('try { window.__agyQuotaPill && window.__agyQuotaPill.destroy(); } catch {}', false, 3000);
      } catch {
      } finally {
        session.close();
      }
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    const k = this.bridge.getKernelInfo();
    log('INFO', `Starting AGY Quota Ring daemon v${PLUGIN_VERSION} (pid=${process.pid}, engine=${k.engine || k.source}, vault=${k.vault || 'wincred'})`);
    void this._ensureShortcutsGuarded('startup');
    void this.bridge.ensureVaultMigrated()
      .then((m) => {
        if (m && (m.migrated?.length || m.errors?.length)) {
          log('INFO', `Vault migration complete: migrated=${m.migrated.length}, skipped=${m.skipped.length}, errors=${m.errors.length}`);
        }
      })
      .catch((err) => {
        log('WARN', `Vault migration failed: ${err?.message || err}`);
      });
    void this.tick();
    this.tickTimer = setInterval(() => {
      void this.tick();
    }, 2500);
    this.tickTimer.unref?.();
  }

  async stop() {
    if (!this.running) return;
    this.running = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    try {
      this.bridge?.dispose?.();
    } catch {}
    for (const entry of this.sessions.values()) {
      try {
        if (!entry.session.closed) {
          await entry.session.evaluate('try { window.__agyQuotaPill && window.__agyQuotaPill.destroy(); } catch {}', false, 1500);
        }
      } catch {}
      entry.session.close();
    }
    this.sessions.clear();
    releasePidLock();
    log('INFO', 'Daemon stopped cleanly.');
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--ensure-shortcuts')) {
    const res = await ensureShortcutsCdpFlag({ pluginDir: PLUGIN_ROOT });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.has('--restore-shortcuts')) {
    const res = await restoreShortcutsCdpFlag({ pluginDir: PLUGIN_ROOT, all: args.has('--all') });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.has('--status')) {
    const bridge = new AgySwitchBridge({ pluginRoot: PLUGIN_ROOT });
    const kernel = bridge.getKernelInfo();
    const port = discoverCdpPort();
    const shortcuts = await inspectShortcutsCdpFlag({ pluginDir: PLUGIN_ROOT });
    let pidInfo = null;
    try {
      if (fs.existsSync(PID_FILE)) {
        const raw = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
        pidInfo = { ...raw, alive: isPidAlive(Number(raw?.pid)) };
      }
    } catch {}
    console.log(
      JSON.stringify(
        {
          version: PLUGIN_VERSION,
          pluginRoot: PLUGIN_ROOT,
          daemon: pidInfo,
          cdpPort: port,
          kernel,
          shortcuts,
        },
        null,
        2
      )
    );
    return;
  }
  if (args.has('--remove')) {
    const d = new QuotaPillDaemon();
    await d.removeFromAllPages();
    console.log('Removed AGY Quota Ring from active pages.');
    return;
  }

  const replace = args.has('--replace');
  if (!acquirePidLock(replace)) {
    process.exit(0);
  }

  const daemon = new QuotaPillDaemon();
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await daemon.stop();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => releasePidLock());
  daemon.start();
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntry) {
  void main();
}
