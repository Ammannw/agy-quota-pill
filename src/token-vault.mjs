import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SAFE_ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
export const CRED_MAX_CREDENTIAL_BLOB_SIZE = 2560;
export const LEGACY_CREDENTIAL_TARGET = 'gemini:antigravity';
export const UNIFIED_CREDENTIAL_TARGET = 'gemini:antigravity-unified';
export const SELFTEST_TARGET_PREFIX = 'agy-quota-pill:selftest-';
export const ACCOUNT_VAULT_TARGET_PREFIX = 'agy-quota-pill:account:';
export const ACCOUNT_VAULT_USER = 'account';

const ERROR_NOT_FOUND = 1168;

export function resolvePowerShellExe() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

function encodePs(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function redactSecrets(text) {
  return String(text || '').replace(/(ya29\.|1\/\/|4\/)[\w\-./]+/g, '$1<redacted>');
}

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function assertValidAccountId(accountId) {
  const clean = String(accountId || '').trim();
  if (!SAFE_ACCOUNT_ID_RE.test(clean)) {
    throw new Error('无效的账号 ID');
  }
  return clean;
}

export function resolveAccountFilePath(dataDir, accountId) {
  const cleanId = assertValidAccountId(accountId);
  const accountsDir = path.resolve(dataDir, 'accounts');
  const filePath = path.resolve(accountsDir, `${cleanId}.json`);
  if (!filePath.startsWith(accountsDir + path.sep)) {
    throw new Error('账号文件路径越界，已拒绝操作');
  }
  return filePath;
}

export function buildAccountVaultTarget(accountId) {
  const cleanId = assertValidAccountId(accountId);
  return `${ACCOUNT_VAULT_TARGET_PREFIX}${cleanId}`;
}

export function isAccountVaultTarget(target) {
  const s = String(target || '');
  if (!s.startsWith(ACCOUNT_VAULT_TARGET_PREFIX)) return false;
  return SAFE_ACCOUNT_ID_RE.test(s.slice(ACCOUNT_VAULT_TARGET_PREFIX.length));
}

export function isAllowedWriteTarget(target) {
  const s = String(target || '');
  return (
    s === UNIFIED_CREDENTIAL_TARGET ||
    s === LEGACY_CREDENTIAL_TARGET ||
    s.startsWith(SELFTEST_TARGET_PREFIX) ||
    isAccountVaultTarget(s)
  );
}

export function isAllowedDeleteTarget(target) {
  const s = String(target || '');
  return s.startsWith(SELFTEST_TARGET_PREFIX) || isAccountVaultTarget(s);
}

const PS_CRED_TYPES = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class AgyWinCred {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredRead(string target, uint type, int reservedFlag, out IntPtr credentialPtr);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredWrite(ref CREDENTIAL credential, uint flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredDelete(string target, uint type, int flags);
  [DllImport("advapi32.dll", SetLastError=true)]
  public static extern void CredFree(IntPtr buffer);
  public static string ReadTarget(string target) {
    IntPtr p;
    if (!CredRead(target, 1, 0, out p)) return "";
    try {
      var c = Marshal.PtrToStructure<CREDENTIAL>(p);
      long ft = (((long)c.LastWritten.dwHighDateTime) << 32) | ((uint)c.LastWritten.dwLowDateTime);
      string iso = DateTime.FromFileTimeUtc(ft).ToString("o");
      byte[] bytes = new byte[c.CredentialBlobSize];
      if (c.CredentialBlobSize > 0) Marshal.Copy(c.CredentialBlob, bytes, 0, (int)c.CredentialBlobSize);
      return iso + "|" + Convert.ToBase64String(bytes);
    } finally { CredFree(p); }
  }
  public static void WriteTarget(string target, string user, byte[] blob) {
    var c = new CREDENTIAL();
    c.Type = 1;
    c.TargetName = target;
    c.UserName = user;
    c.Persist = 2;
    c.CredentialBlobSize = (uint)blob.Length;
    c.CredentialBlob = Marshal.AllocHGlobal(blob.Length);
    try {
      Marshal.Copy(blob, 0, c.CredentialBlob, blob.Length);
      if (!CredWrite(ref c, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally { Marshal.FreeHGlobal(c.CredentialBlob); }
  }
}
"@
`;

function buildReadCredScript(targets) {
  const list = targets.map((t) => `'${String(t).replace(/'/g, "''")}'`).join(',');
  return `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
${PS_CRED_TYPES}
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
foreach ($t in @(${list})) { [Console]::Out.WriteLine($t + "|" + [AgyWinCred]::ReadTarget($t)) }
`;
}

// 令牌经 stdin 传入（不进命令行参数，避免被进程列表看到）
const PS_WRITE_CRED_SCRIPT = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
${PS_CRED_TYPES}
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($req.op -eq 'delete') {
  if (-not [AgyWinCred]::CredDelete([string]$req.target, 1, 0)) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    if ($req.ignoreNotFound -and $err -eq ${ERROR_NOT_FOUND}) {
      [Console]::Out.Write('OK')
      exit 0
    }
    throw "CredDelete failed: $err"
  }
  [Console]::Out.Write('OK')
} elseif ($req.op -eq 'write_verify') {
  [AgyWinCred]::WriteTarget([string]$req.target, [string]$req.user, [Convert]::FromBase64String([string]$req.blob))
  [Console]::Out.WriteLine('OK|' + [AgyWinCred]::ReadTarget([string]$req.target))
} else {
  [AgyWinCred]::WriteTarget([string]$req.target, [string]$req.user, [Convert]::FromBase64String([string]$req.blob))
  [Console]::Out.Write('OK')
}
`;

function buildReadBatchScript(targets, includeWindowCount = false) {
  const list = targets.map((t) => `'${String(t).replace(/'/g, "''")}'`).join(',');
  const winBlock = includeWindowCount
    ? `
$procs = @(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $c = [string]$_.CommandLine
  $c -and ($c -notmatch '--type=') -and ($c -notmatch 'sidecar_sdk')
})
$winPids = @($procs | ForEach-Object { [int]$_.ProcessId } | Sort-Object -Unique)
[Console]::Out.WriteLine('WINPIDS|' + ($winPids -join ','))
`
    : '';
  return `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
${PS_CRED_TYPES}
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
${winBlock}
foreach ($t in @(${list})) { [Console]::Out.WriteLine('CRED|' + $t + '|' + [AgyWinCred]::ReadTarget($t)) }
`;
}

function decodeCredBlob(b64) {
  if (!b64) return null;
  const bytes = Buffer.from(b64, 'base64');
  for (const enc of ['utf8', 'utf16le']) {
    const text = bytes.toString(enc).replace(/^\uFEFF/, '').trim();
    if (!text.startsWith('{')) continue;
    try {
      return JSON.parse(text);
    } catch {
      // 尝试下一种编码
    }
  }
  return null;
}

/**
 * 读取多个 Windows 通用凭据原文（仅内存，绝不写日志、绝不回传前端）。
 */
export async function readWindowsCredentialsRaw({
  targets = [UNIFIED_CREDENTIAL_TARGET, LEGACY_CREDENTIAL_TARGET],
  execFn = execFileAsync,
  platform = process.platform,
  timeoutMs = 8000,
} = {}) {
  if (platform !== 'win32' || !Array.isArray(targets) || targets.length === 0) return [];
  const res = await execFn(
    resolvePowerShellExe(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(buildReadCredScript(targets))],
    { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }
  );
  const out = [];
  for (const line of String(res?.stdout || '').split(/\r?\n/)) {
    const parts = line.trim().split('|');
    if (parts.length < 3 || !parts[2]) continue;
    const data = decodeCredBlob(parts[2]);
    if (!data) continue;
    const lw = Date.parse(parts[1]);
    out.push({ target: parts[0], lastWrittenMs: Number.isFinite(lw) ? lw : 0, data });
  }
  return out;
}

/**
 * 单次 PowerShell 调用批量读取多条凭据（并可选统计 Antigravity 主窗口数量），避免串行启动多个 PS 进程。
 */
export async function readSwitchBatchSnapshot({
  targets = [UNIFIED_CREDENTIAL_TARGET, LEGACY_CREDENTIAL_TARGET],
  includeWindowCount = false,
  execFn = execFileAsync,
  platform = process.platform,
  timeoutMs = 8000,
} = {}) {
  if (platform !== 'win32') {
    return { entries: [], windowCount: 0, windowPids: [] };
  }
  const cleanTargets = [...new Set((Array.isArray(targets) ? targets : []).filter(Boolean))];
  const res = await execFn(
    resolvePowerShellExe(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(buildReadBatchScript(cleanTargets, includeWindowCount))],
    { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }
  );
  const entries = [];
  let windowPids = [];
  for (const line of String(res?.stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('WINPIDS|')) {
      windowPids = trimmed
        .slice('WINPIDS|'.length)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      continue;
    }
    if (trimmed.startsWith('CRED|')) {
      const parts = trimmed.slice('CRED|'.length).split('|');
      if (parts.length < 3 || !parts[2]) continue;
      const data = decodeCredBlob(parts[2]);
      if (!data) continue;
      const lw = Date.parse(parts[1]);
      entries.push({ target: parts[0], lastWrittenMs: Number.isFinite(lw) ? lw : 0, data });
    }
  }
  return { entries, windowCount: windowPids.length, windowPids };
}

function runPsWithStdin(script, payload, { spawnFn = spawn, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnFn(
      resolvePowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(script)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('访问系统凭据管理器超时'));
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const outTrim = stdout.trim();
      if (code === 0 && (outTrim === 'OK' || outTrim.startsWith('OK|'))) resolve(outTrim);
      else {
        const cleanErr = redactSecrets(stderr).slice(0, 400);
        if (/not enough memory|error.*8\b/i.test(cleanErr)) {
          reject(new Error('Windows 凭据管理器容量已满，请清理无用凭据后重试'));
        } else {
          reject(new Error(`系统凭据操作失败 (exit=${code}): ${cleanErr}`));
        }
      }
    });
    child.stdin.end(JSON.stringify(payload), 'utf8');
  });
}

export async function writeWindowsCredential({ target, user, data, spawnFn = spawn, platform = process.platform }) {
  if (platform !== 'win32') throw new Error('仅 Windows 支持写入系统凭据');
  if (!isAllowedWriteTarget(target)) {
    throw new Error(`拒绝写入非白名单凭据: ${target}`);
  }
  const bytes = Buffer.from(JSON.stringify(data), 'utf8');
  if (bytes.length > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
    throw new Error(`凭据体积超出 Windows 上限（${bytes.length} > ${CRED_MAX_CREDENTIAL_BLOB_SIZE} 字节）`);
  }
  const blob = bytes.toString('base64');
  await runPsWithStdin(PS_WRITE_CRED_SCRIPT, { op: 'write', target, user, blob }, { spawnFn });
}

/**
 * 在同一次 PowerShell 会话内完成写入 + 立即回读，省去 1 次 PS 冷启动与 Add-Type 编译（约 650ms）。
 */
export async function writeAndVerifyWindowsCredential({ target, user, data, spawnFn = spawn, platform = process.platform }) {
  if (platform !== 'win32') throw new Error('仅 Windows 支持写入系统凭据');
  if (!isAllowedWriteTarget(target)) {
    throw new Error(`拒绝写入非白名单凭据: ${target}`);
  }
  const bytes = Buffer.from(JSON.stringify(data), 'utf8');
  if (bytes.length > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
    throw new Error(`凭据体积超出 Windows 上限（${bytes.length} > ${CRED_MAX_CREDENTIAL_BLOB_SIZE} 字节）`);
  }
  const blob = bytes.toString('base64');
  const out = await runPsWithStdin(PS_WRITE_CRED_SCRIPT, { op: 'write_verify', target, user, blob }, { spawnFn });
  const parts = String(out || '').split('|');
  // OK|<iso>|<base64>
  if (parts.length < 3 || !parts[2]) {
    return { target, lastWrittenMs: 0, data: null };
  }
  const lw = Date.parse(parts[1]);
  return {
    target,
    lastWrittenMs: Number.isFinite(lw) ? lw : 0,
    data: decodeCredBlob(parts[2]),
  };
}

export async function deleteWindowsCredential({
  target,
  ignoreNotFound = false,
  spawnFn = spawn,
  platform = process.platform,
}) {
  if (platform !== 'win32') return;
  if (!isAllowedDeleteTarget(target)) {
    throw new Error(`拒绝删除非白名单凭据: ${target}`);
  }
  await runPsWithStdin(PS_WRITE_CRED_SCRIPT, { op: 'delete', target, ignoreNotFound: Boolean(ignoreNotFound) }, { spawnFn });
}

/** 仅供自测清理：只允许删除 selftest 前缀凭据。 */
export async function deleteSelftestCredential({ target, spawnFn = spawn, platform = process.platform }) {
  if (platform !== 'win32') return;
  if (!String(target).startsWith(SELFTEST_TARGET_PREFIX)) throw new Error('仅允许删除自测凭据');
  await deleteWindowsCredential({ target, ignoreNotFound: true, spawnFn, platform });
}

export function hasPlaintextSecrets(tokenObj) {
  if (!tokenObj || typeof tokenObj !== 'object') return false;
  return Boolean(
    (typeof tokenObj.access_token === 'string' && tokenObj.access_token.trim()) ||
    (typeof tokenObj.refresh_token === 'string' && tokenObj.refresh_token.trim()) ||
    (typeof tokenObj.id_token === 'string' && tokenObj.id_token.trim())
  );
}

export function buildVaultTokenPayload(tokenObj = {}, email = '') {
  const cleanEmail = String(tokenObj?.email || email || '').trim();
  const payload = {
    access_token: typeof tokenObj?.access_token === 'string' ? tokenObj.access_token.trim() : '',
    refresh_token: typeof tokenObj?.refresh_token === 'string' ? tokenObj.refresh_token.trim() : '',
    token_type: typeof tokenObj?.token_type === 'string' && tokenObj.token_type.trim() ? tokenObj.token_type.trim() : 'Bearer',
    expiry_timestamp: Number(tokenObj?.expiry_timestamp || 0),
    expires_in: Number(tokenObj?.expires_in || 0),
    email: cleanEmail,
    project_id: tokenObj?.project_id ?? null,
    oauth_client_key: tokenObj?.oauth_client_key ?? null,
    granted_scopes: tokenObj?.granted_scopes ?? null,
    is_gcp_tos: Boolean(tokenObj?.is_gcp_tos),
    id_token: typeof tokenObj?.id_token === 'string' && tokenObj.id_token.trim() ? tokenObj.id_token.trim() : null,
  };
  return payload;
}

/**
 * 保留给账号 JSON 文件的纯非敏感元数据存根（不含 access_token / refresh_token / id_token）
 */
export function stripTokenSecretsForFile(tokenObj = {}, accountId = '', email = '') {
  const target = buildAccountVaultTarget(accountId);
  return {
    vault_target: target,
    storage: 'wincred',
    expiry_timestamp: Number(tokenObj?.expiry_timestamp || 0),
    expires_in: Number(tokenObj?.expires_in || 0),
    token_type: typeof tokenObj?.token_type === 'string' && tokenObj.token_type.trim() ? tokenObj.token_type.trim() : 'Bearer',
    email: String(tokenObj?.email || email || '').trim(),
    project_id: tokenObj?.project_id ?? null,
    oauth_client_key: tokenObj?.oauth_client_key ?? null,
    granted_scopes: tokenObj?.granted_scopes ?? null,
    is_gcp_tos: Boolean(tokenObj?.is_gcp_tos),
  };
}

function vaultPayloadsMatch(expected, actual) {
  if (!expected || !actual || typeof actual !== 'object') return false;
  if (String(expected.email || '').toLowerCase() !== String(actual.email || '').toLowerCase()) return false;
  if ((expected.access_token || '') !== (actual.access_token || '')) return false;
  if ((expected.refresh_token || '') !== (actual.refresh_token || '')) return false;
  if ((expected.id_token || null) !== (actual.id_token || null)) return false;
  if ((expected.oauth_client_key || null) !== (actual.oauth_client_key || null)) return false;
  return true;
}

export function createWinCredTokenVault({
  platform = process.platform,
  readRawFn = null,
  writeFn = null,
  writeAndVerifyFn = null,
  deleteFn = (opts) => deleteWindowsCredential({ ...opts, platform }),
} = {}) {
  const hasCustomRw = Boolean(readRawFn || writeFn);
  const doReadRaw = readRawFn || ((opts) => readWindowsCredentialsRaw({ ...opts, platform }));
  const doWrite = writeFn || ((opts) => writeWindowsCredential({ ...opts, platform }));
  const doWriteVerify = writeAndVerifyFn || (hasCustomRw ? null : ((opts) => writeAndVerifyWindowsCredential({ ...opts, platform })));
  return {
    kind: 'wincred',
    async save(accountId, tokenObj, email = '') {
      if (platform !== 'win32') {
        throw new Error('当前系统凭据保险库仅支持 Windows');
      }
      const target = buildAccountVaultTarget(accountId);
      const payload = buildVaultTokenPayload(tokenObj, email);
      if (!payload.refresh_token) {
        throw new Error('写入凭据保险库前发现缺少 refresh_token');
      }
      const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      if (bytes > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
        throw new Error(`账号凭据体积超出 Windows 管理器上限（${bytes} > ${CRED_MAX_CREDENTIAL_BLOB_SIZE} 字节），已保留原文件未清空`);
      }
      let back = null;
      if (doWriteVerify) {
        const res = await doWriteVerify({ target, user: ACCOUNT_VAULT_USER, data: payload });
        back = res?.data || null;
      } else {
        await doWrite({ target, user: ACCOUNT_VAULT_USER, data: payload });
        const backEntries = await doReadRaw({ targets: [target] });
        back = backEntries.find((e) => e.target === target)?.data || null;
      }
      if (!vaultPayloadsMatch(payload, back)) {
        throw new Error('系统凭据保险库写入后回读校验不一致，已保留原文件未清空');
      }
      return { target, bytes };
    },
    async load(accountId) {
      if (platform !== 'win32') return null;
      const target = buildAccountVaultTarget(accountId);
      const entries = await doReadRaw({ targets: [target] });
      return entries.find((e) => e.target === target)?.data || null;
    },
    async loadMany(accountIds = []) {
      if (platform !== 'win32' || !Array.isArray(accountIds) || accountIds.length === 0) return new Map();
      const map = new Map();
      const targets = accountIds.map((id) => buildAccountVaultTarget(id));
      const entries = await doReadRaw({ targets });
      for (const e of entries) {
        if (String(e.target).startsWith(ACCOUNT_VAULT_TARGET_PREFIX) && e.data) {
          map.set(e.target.slice(ACCOUNT_VAULT_TARGET_PREFIX.length), e.data);
        }
      }
      return map;
    },
    async delete(accountId) {
      if (platform !== 'win32') return { deleted: false };
      const target = buildAccountVaultTarget(accountId);
      await deleteFn({ target, ignoreNotFound: true });
      return { deleted: true, target };
    },
  };
}

export function createMemoryTokenVault() {
  const store = new Map();
  return {
    kind: 'memory',
    async save(accountId, tokenObj, email = '') {
      const target = buildAccountVaultTarget(accountId);
      const payload = buildVaultTokenPayload(tokenObj, email);
      if (!payload.refresh_token) {
        throw new Error('写入凭据保险库前发现缺少 refresh_token');
      }
      const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      if (bytes > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
        throw new Error(`账号凭据体积超出 Windows 管理器上限（${bytes} > ${CRED_MAX_CREDENTIAL_BLOB_SIZE} 字节），已保留原文件未清空`);
      }
      store.set(target, JSON.parse(JSON.stringify(payload)));
      return { target, bytes };
    },
    async load(accountId) {
      const target = buildAccountVaultTarget(accountId);
      const hit = store.get(target);
      return hit ? JSON.parse(JSON.stringify(hit)) : null;
    },
    async loadMany(accountIds = []) {
      const out = new Map();
      for (const id of accountIds) {
        const val = await this.load(id);
        if (val) out.set(id, val);
      }
      return out;
    },
    async delete(accountId) {
      const target = buildAccountVaultTarget(accountId);
      store.delete(target);
      return { deleted: true, target };
    },
    _rawStore: store,
  };
}

/**
 * 读取账号有效令牌（优先凭据保险库，兼容尚未迁移完成的明文 JSON）
 */
export async function resolveAccountToken(accObj, accountId, tokenVault) {
  const fileTok = accObj?.token && typeof accObj.token === 'object' ? accObj.token : {};
  if (hasPlaintextSecrets(fileTok)) {
    return { ...fileTok };
  }
  if (!tokenVault) {
    throw new Error('缺少系统凭据保险库实例，无法读取账号令牌');
  }
  const secret = await tokenVault.load(accountId);
  if (!secret || typeof secret !== 'object') {
    return { ...fileTok };
  }
  return { ...fileTok, ...secret };
}

/**
 * 将 ~/.antigravity_tools/accounts/*.json 中残留的明文令牌逐个迁入 Windows 凭据管理器：
 * 1. 先写入系统凭据管理器并立即回读逐字段核对；
 * 2. 回读完全一致后，才原子重写账号 JSON 清除 access_token / refresh_token / id_token；
 * 3. 任何失败均保留原明文文件并在 errors 中显式返回。
 */
export async function migratePlaintextAccountsToVault({ dataDir, tokenVault }) {
  const result = { migrated: [], skipped: [], errors: [] };
  if (!dataDir || !tokenVault) return result;
  const accountsDir = path.resolve(dataDir, 'accounts');
  if (!fs.existsSync(accountsDir)) return result;

  const files = fs.readdirSync(accountsDir).filter((name) => name.endsWith('.json'));
  for (const name of files) {
    const accountId = name.slice(0, -'.json'.length);
    if (!SAFE_ACCOUNT_ID_RE.test(accountId)) continue;
    const accFile = path.resolve(accountsDir, name);
    if (!accFile.startsWith(accountsDir + path.sep)) continue;

    let accObj;
    try {
      accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
    } catch (err) {
      result.errors.push({ id: accountId, email: '', message: `解析账号文件失败：${err?.message || err}` });
      continue;
    }

    const tok = accObj?.token && typeof accObj.token === 'object' ? accObj.token : {};
    if (!hasPlaintextSecrets(tok)) {
      result.skipped.push(accountId);
      continue;
    }

    const email = String(accObj?.email || tok?.email || '').trim();
    try {
      await tokenVault.save(accountId, tok, email);
      accObj.token = stripTokenSecretsForFile(tok, accountId, email);
      writeJsonAtomic(accFile, accObj);
      result.migrated.push(accountId);
    } catch (err) {
      result.errors.push({
        id: accountId,
        email,
        message: redactSecrets(String(err?.message || err || '迁移失败')),
      });
    }
  }
  return result;
}
