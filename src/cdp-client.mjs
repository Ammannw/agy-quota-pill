import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BINDING_NAME = '__agyQuotaPillRpc';

export function resolvePortFileCandidates() {
  const candidates = [];
  const envFile = String(process.env.AGY_QUOTA_PILL_PORT_FILE || '').trim();
  if (envFile) candidates.push(envFile);

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  candidates.push(
    path.join(appData, 'Antigravity', 'DevToolsActivePort'),
    path.join(localAppData, 'Antigravity', 'DevToolsActivePort'),
    path.join(os.homedir(), '.config', 'Antigravity', 'DevToolsActivePort'),
    path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')
  );
  return [...new Set(candidates)];
}

export function discoverCdpPort() {
  const envPort = Number(process.env.AGY_QUOTA_PILL_CDP_PORT || 0);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) {
    return envPort;
  }
  for (const filePath of resolvePortFileCandidates()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8').trim();
      const firstLine = content.split(/\r?\n/)[0]?.trim();
      const port = Number(firstLine);
      if (Number.isInteger(port) && port > 0 && port <= 65535) {
        return port;
      }
    } catch {}
  }
  return null;
}

export function isEligibleAntigravityPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;
  const low = url.toLowerCase();
  if (
    low.startsWith('devtools://') ||
    low.startsWith('data:') ||
    low.startsWith('about:') ||
    low.startsWith('chrome:') ||
    low.startsWith('chrome-extension:') ||
    low.startsWith('edge:') ||
    low.startsWith('blob:') ||
    low.startsWith('plugin:')
  ) {
    return false;
  }
  if (/^(?:untitled|launchpad)$/i.test(title) || /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(low)) {
    return false;
  }
  if (low.startsWith('vscode-file://') || low.startsWith('app://')) {
    return /workbench|antigravity/i.test(low) || /\bantigravity\b/i.test(title);
  }
  if (low.startsWith('file://')) {
    return /workbench|antigravity/i.test(low) || /\bantigravity\b/i.test(title);
  }
  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m) return false;
  const pathname = (m[3] || '/').toLowerCase();
  if (/^\/(?:viewer(?:\/|$)|sandbox(?:\/|$)|stream(?:\/|$)|api(?:\/|$))/.test(pathname)) {
    return false;
  }
  if (/\bantigravity\b/i.test(title)) return true;
  return false;
}

export async function listEligiblePages(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) throw new Error(`CDP /json/list HTTP ${res.status}`);
  const targets = await res.json();
  if (!Array.isArray(targets)) return [];
  return targets.filter(isEligibleAntigravityPage);
}

export class CdpPageSession {
  constructor(wsUrl, { onClose = null, onBindingCall = null } = {}) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.onClose = onClose;
    this.onBindingCall = onBindingCall;
    this.mainFrameId = null;
    this.mainExecutionContextIds = new Set();
  }

  async connect(timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error('CDP WebSocket connect timeout'));
        }
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(this);
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('CDP WebSocket connect error'));
        }
      });

      ws.addEventListener('message', (evt) => this._handleMessage(evt.data));
      ws.addEventListener('close', () => this._markClosed('CDP socket closed'));
    });
  }

  _handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }

    if (msg.method) {
      if (msg.method === 'Runtime.executionContextCreated') {
        const ctx = msg.params?.context;
        const aux = ctx?.auxData;
        if (ctx && aux?.isDefault === true && this.mainFrameId && aux.frameId === this.mainFrameId) {
          this.mainExecutionContextIds.add(ctx.id);
        }
      } else if (msg.method === 'Runtime.executionContextDestroyed') {
        const id = msg.params?.executionContextId;
        if (id !== undefined) this.mainExecutionContextIds.delete(id);
      } else if (msg.method === 'Runtime.executionContextsCleared') {
        this.mainExecutionContextIds.clear();
      } else if (msg.method === 'Runtime.bindingCalled') {
        const { name, payload, executionContextId } = msg.params || {};
        if (name === BINDING_NAME && this.onBindingCall) {
          // 严格 fail-closed：仅在已明确识别出主帧默认上下文时才放行特权绑定
          const trusted =
            Number.isInteger(executionContextId) &&
            this.mainExecutionContextIds.size > 0 &&
            this.mainExecutionContextIds.has(executionContextId);
          if (trusted) {
            Promise.resolve(this.onBindingCall(payload, this)).catch(() => {});
          }
        }
      }
      return;
    }

    const entry = msg.id && this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    } else {
      entry.resolve(msg.result);
    }
  }

  _markClosed(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    if (this.onClose) {
      try { this.onClose(this); } catch {}
    }
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (this.closed || !this.ws || this.ws.readyState !== 1) {
      return Promise.reject(new Error('CDP session not open'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async enableRuntimeAndBinding() {
    await this.send('Page.enable');
    const tree = await this.send('Page.getFrameTree');
    const frameId = tree?.frameTree?.frame?.id || null;
    if (!frameId) {
      throw new Error('未能确认 CDP 主帧身份，已拒绝启用特权绑定');
    }
    this.mainFrameId = frameId;
    await this.send('Runtime.enable');
    await this.send('Runtime.addBinding', { name: BINDING_NAME });
  }

  async evaluate(expression, awaitPromise = false, timeoutMs = 10000) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise, returnByValue: true },
      timeoutMs
    );
    if (res?.exceptionDetails) {
      const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluate error';
      throw new Error(text);
    }
    return res?.result?.value;
  }

  close() {
    if (this.closed) return;
    this._markClosed('Closed by client');
    try { this.ws?.close(); } catch {}
  }
}
