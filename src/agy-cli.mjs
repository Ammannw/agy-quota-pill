import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  createWinCredTokenVault,
  hasPlaintextSecrets,
  resolveAccountToken,
  stripTokenSecretsForFile,
} from './token-vault.mjs';

export function openExternalUrl(url) {
  const safe = String(url || '').trim();
  let parsed = null;
  try {
    parsed = new URL(safe);
  } catch (err) {
    throw new Error(`授权链接格式无效（${err?.message || 'URL parse failed'}），仅允许打开官方 Google OAuth 或账号安全验证链接`);
  }
  const allowedPath = Boolean(
    parsed &&
    parsed.origin === 'https://accounts.google.com' &&
    /^\/(o\/oauth2\/|v3\/signin\/|signin\/)/i.test(parsed.pathname) &&
    !/[\r\n\s"'<>]/.test(safe)
  );
  if (!allowedPath) {
    throw new Error('仅允许打开官方 Google OAuth 或账号安全验证链接');
  }
  if (process.platform === 'win32') {
    const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', safe], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return { ok: true };
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [safe], { detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true };
}

const execFileAsync = promisify(execFile);

// Antigravity 两套 Google OAuth 客户端（与 Cockpit v1.6.4 源码一致）：
// - 旧标准客户端（agy-switch 内部误标为 antigravity_enterprise）：存 gemini:antigravity
// - 新统一 PKCE 客户端（flexible-api，无 id_token）：存 gemini:antigravity-unified + unified:true
export const PERSONAL_OAUTH_CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
export const CLOUD_OAUTH_CLIENT_ID = '884354919052-36trc1jjb3tguiac32ov6cod268c5blh.apps.googleusercontent.com';
export const FLEXIBLE_API_SCOPE = 'https://www.googleapis.com/auth/flexible-api';
export const UNIFIED_OAUTH_CLIENT_KEY = 'antigravity_unified';

export const CLI_TOKEN_FILE = 'antigravity-oauth-token';
export const CLI_UNIFIED_TOKEN_FILE = 'antigravity-oauth-token-unified';
export const CLI_UNIFIED_SESSION_FILE = 'antigravity-oauth-token-unified-session';

export const MIN_QUOTA_VERSION = [1, 5, 22];
export const MIN_UNIFIED_VERSION = [1, 5, 28];
const TOKEN_REFRESH_SKEW_SEC = 900;
const OUTPUT_LIMIT_BYTES = 256 * 1024;
const MAX_CONCURRENT_CLI = 3;
const SAFE_ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

const STRIP_ENV_KEYS = [
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'AGY_ADC_AUTH',
  'GOOGLE_GEMINI_BASE_URL',
  'CLOUD_CODE_URL',
];

const INSTALLATIONS_DIR_NAME = 'agy_cli_installations';

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function resolveAccountFilePath(dataDir, accountId) {
  const cleanId = String(accountId || '').trim();
  if (!SAFE_ACCOUNT_ID_RE.test(cleanId)) {
    throw new Error('无效的账号 ID');
  }
  const accountsDir = path.resolve(dataDir, 'accounts');
  const filePath = path.resolve(accountsDir, `${cleanId}.json`);
  if (!filePath.startsWith(accountsDir + path.sep)) {
    throw new Error('账号文件路径越界');
  }
  return filePath;
}

export function redactAgySecrets(text, extraSecrets = []) {
  let out = String(text || '')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED]')
    .replace(/1\/\/[A-Za-z0-9._/-]+/g, '[REDACTED]')
    .replace(/4\/[A-Za-z0-9._/-]{10,}/g, '[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/(code|refresh_token|access_token|id_token|client_secret|authorization)\s*[:=]\s*["']?[^\s"'&,}]{6,}/gi, '$1=[REDACTED]');
  for (const s of extraSecrets) {
    if (typeof s === 'string' && s.length >= 8) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

export function decodeJwtClaims(jwt) {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

export function getIdTokenClientId(jwt) {
  const claims = decodeJwtClaims(jwt);
  if (!claims) return '';
  const azp = typeof claims.azp === 'string' ? claims.azp.trim() : '';
  const aud = typeof claims.aud === 'string' ? claims.aud.trim() : '';
  return azp || aud || '';
}

export function getVerifiedJwtEmail(jwt) {
  const claims = decodeJwtClaims(jwt);
  if (!claims || claims.email_verified !== true) return '';
  return typeof claims.email === 'string' ? claims.email.trim() : '';
}

export function scopeHasFlexibleApi(scope) {
  if (typeof scope !== 'string' || !scope.trim()) return false;
  return scope.split(/\s+/).some((s) => s.toLowerCase() === FLEXIBLE_API_SCOPE);
}

/**
 * 仅基于账号文件中显式保存的元数据判断 OAuth 通道（不假设无元数据一定是旧通道）。
 * 返回 'unified' | 'personal' | 'unknown'
 */
export function inferAuthChannelFromToken(tokenObj) {
  if (!tokenObj || typeof tokenObj !== 'object') return 'unknown';
  const key = String(tokenObj.oauth_client_key || '').trim().toLowerCase();
  const idClient = getIdTokenClientId(tokenObj.id_token);
  const scope = tokenObj.granted_scopes || tokenObj.scope || '';

  if (key === UNIFIED_OAUTH_CLIENT_KEY) return 'unified';
  if (scopeHasFlexibleApi(scope)) return 'unified';
  if (idClient === CLOUD_OAUTH_CLIENT_ID) return 'unified';
  if (tokenObj.unified === true && idClient !== PERSONAL_OAUTH_CLIENT_ID) return 'unified';

  if (idClient === PERSONAL_OAUTH_CLIENT_ID) return 'personal';
  if (key === 'antigravity_enterprise') return 'personal';
  return 'unknown';
}

export function parseAgyVersion(output) {
  const text = String(output || '');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const stripped = line.replace(/^agy\s+/i, '').replace(/^v/i, '').trim();
    const core = stripped.split(/[-+\s]/)[0];
    const parts = core.split('.');
    if (parts.length !== 3) continue;
    const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
    if (nums.every((n) => Number.isInteger(n) && n >= 0)) {
      return { text: `${nums[0]}.${nums[1]}.${nums[2]}`, parts: nums };
    }
  }
  return null;
}

export function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    const diff = (Number(a?.[i]) || 0) - (Number(b?.[i]) || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function resolveAgyCliBin({
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
} = {}) {
  const envBin = String(env?.AGY_CLI_BIN || '').trim();
  if (envBin && existsSync(envBin)) {
    return { binPath: envBin, source: 'env', exists: true };
  }

  const exeName = platform === 'win32' ? 'agy.exe' : 'agy';
  const candidates = [];
  if (platform === 'win32') {
    const localAppData = env?.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'agy', 'bin', 'agy.exe'));
    candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'));
  }
  candidates.push(path.join(os.homedir(), '.local', 'bin', exeName));
  candidates.push(path.join(os.homedir(), '.agy', 'bin', exeName));

  for (const c of [...new Set(candidates)]) {
    if (existsSync(c)) {
      return { binPath: c, source: 'default', exists: true };
    }
  }

  const pathVar = String(env?.PATH || env?.Path || '');
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of pathVar.split(sep)) {
    const cleanDir = dir.trim();
    if (!cleanDir) continue;
    const candidate = path.join(cleanDir, exeName);
    if (existsSync(candidate)) {
      return { binPath: candidate, source: 'path', exists: true };
    }
  }

  return { binPath: exeName, source: 'missing', exists: false };
}

export function buildIsolatedAgyEnv(homeDir, baseEnv = process.env, extra = {}) {
  const env = { ...baseEnv, ...extra };
  for (const k of STRIP_ENV_KEYS) {
    delete env[k];
  }
  env.HOME = homeDir;
  env.USERPROFILE = homeDir;
  env.GEMINI_HOME = path.join(homeDir, '.gemini');
  env.TMPDIR = homeDir;
  env.TMP = homeDir;
  env.TEMP = homeDir;
  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1';
  env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true';
  return env;
}

export function createIsolatedHome(prefix = 'agy-cli-iso-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function cleanupIsolatedHome(homeDir) {
  if (!homeDir) return;
  const attempt = () => {
    try {
      fs.rmSync(homeDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  };
  if (!attempt()) {
    setTimeout(() => { attempt(); }, 250).unref?.();
    setTimeout(() => { attempt(); }, 900).unref?.();
  }
}

export function ensureAccountInstallationId(dataDir, accountId) {
  const dir = path.join(dataDir, INSTALLATIONS_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  const hash = crypto.createHash('sha256').update(String(accountId || '')).digest('hex');
  const filePath = path.join(dir, hash);
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
      return raw;
    }
  } catch {}
  const id = crypto.randomUUID();
  try {
    fs.writeFileSync(filePath, id, { encoding: 'utf8', flag: 'wx' });
    return id;
  } catch {
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    return existing || id;
  }
}

export function classifyAgyError(stdout = '', stderr = '') {
  const hay = `${stdout}\n${stderr}`.toLowerCase();
  if (/invalid_grant|invalid authorization code|bad request.*code/.test(hay)) {
    return {
      code: 'invalid_grant',
      message: '授权码无效或该账号登录已失效，请重新通过「添加账号」授权。',
      retryable: false,
    };
  }
  if (/unauthorized_client/.test(hay)) {
    return {
      code: 'unauthorized_client',
      message: '令牌签发通道与当前客户端不匹配，请用「添加账号」重新授权一次即可彻底解决。',
      retryable: false,
    };
  }
  if (/validation_required|verify your account/.test(hay)) {
    const urlMatch = `${stdout}\n${stderr}`.match(/https:\/\/accounts\.google\.com\/[^\s"'<>\\)]+/i);
    const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, '') : '';
    return {
      code: 'VALIDATION_REQUIRED',
      message: 'Google 要求完成网页安全核验（Verify your account），请在浏览器验证后重试。',
      url: url.startsWith('https://accounts.google.com/') ? url : '',
      retryable: false,
    };
  }
  if (/terms of service|tos_violation|disabled in this account/.test(hay)) {
    return {
      code: 'TOS_VIOLATION',
      message: '该账号被 Google 限制使用 Antigravity 服务。',
      retryable: false,
    };
  }
  if (/not eligible for antigravity|not currently available in your location/.test(hay)) {
    return {
      code: 'REGION_INELIGIBLE',
      message: '该账号当前所在地区暂不支持 Antigravity 服务。',
      retryable: false,
    };
  }
  if (/access_denied/.test(hay)) {
    return {
      code: 'access_denied',
      message: 'Google 授权被拒绝或已取消，请重新发起授权。',
      retryable: true,
    };
  }
  if (/insufficient_scope/.test(hay)) {
    return {
      code: 'insufficient_scope',
      message: '授权权限不足，请重新通过 Google 授权并勾选全部权限。',
      retryable: false,
    };
  }
  if (/authentication required|not authenticated|please sign in|not logged into antigravity/.test(hay)) {
    return {
      code: 'AUTH_REQUIRED',
      message: '当前凭据未通过登录校验，请重新添加或登录该账号。',
      retryable: false,
    };
  }
  if (/dial tcp|context deadline exceeded|timed? out|connection reset|connection refused|econnreset|eof\b|network/.test(hay)) {
    return {
      code: 'NETWORK_ERROR',
      message: '连接 Google 服务超时或中断，请检查网络或代理设置后重试。',
      retryable: true,
    };
  }
  return {
    code: 'AGY_CLI_FAILED',
    message: '官方 agy CLI 执行失败，请检查网络代理或稍后重试。',
    retryable: true,
  };
}

/**
 * 从 `agy login --no-browser` 输出中提取完整的 Google OAuth 授权链接。
 * 必须等待空白分隔符（eof=false）以确保链接未在流式读取途中被截断。
 */
export function extractCompleteAgyAuthUrl(output, eof = false) {
  const s = String(output || '');
  const re = /https:\/\/accounts\.google\.com\/o\/oauth2\/(?:v2\/)?auth\?[A-Za-z0-9._~:/?#[\]@!$&()*+,;=%-]+/g;
  let match;
  while ((match = re.exec(s)) !== null) {
    const url = match[0].replace(/[),.;]+$/, '');
    const endIdx = match.index + match[0].length;
    if (!eof && endIdx >= s.length) {
      continue;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname === 'accounts.google.com') {
        return url;
      }
    } catch {}
  }
  return '';
}

export function sanitizeAuthCodeInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('请粘贴浏览器显示的授权码或完整回调链接');
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('授权码格式不正确（不能包含换行或控制字符）');
  }
  return trimmed;
}

export function parseAgyStatusEmail(stdout) {
  const text = String(stdout || '');
  const matches = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('Signed in as ')) continue;
    const tail = line.slice('Signed in as '.length);
    const email = tail.split(' (')[0].trim();
    if (/^[^\s@]+@[^\s@]+$/.test(email)) {
      matches.push(email);
    }
  }
  return matches.length === 1 ? matches[0] : '';
}

export function parseAgyCliTokenFile(rawText, fromUnifiedFile = false) {
  const parsed = JSON.parse(String(rawText || ''));
  const tok = parsed?.token && typeof parsed.token === 'object' ? parsed.token : null;
  if (!tok) throw new Error('agy 凭据文件缺少 token 字段');
  const accessToken = typeof tok.access_token === 'string' ? tok.access_token.trim() : '';
  const refreshToken = typeof tok.refresh_token === 'string' ? tok.refresh_token.trim() : '';
  if (!refreshToken) throw new Error('agy 凭据文件缺少 refresh_token');

  const nowSec = Math.floor(Date.now() / 1000);
  const expMs = typeof tok.expiry === 'string' ? Date.parse(tok.expiry) : NaN;
  const expiryTimestamp = Number.isFinite(expMs)
    ? Math.floor(expMs / 1000)
    : nowSec + Math.max(0, Number(tok.expires_in) || 0);
  const idToken = typeof parsed.id_token === 'string' && parsed.id_token.trim() ? parsed.id_token.trim() : null;
  const jwtEmail = idToken ? getVerifiedJwtEmail(idToken) : '';
  const metaEmail = typeof parsed.id_token_email === 'string' ? parsed.id_token_email.trim() : '';
  const email = jwtEmail || metaEmail || '';
  const isUnified = Boolean(
    fromUnifiedFile ||
    parsed.unified === true ||
    getIdTokenClientId(idToken) === CLOUD_OAUTH_CLIENT_ID ||
    scopeHasFlexibleApi(tok.scope)
  );
  const scope = (typeof tok.scope === 'string' && tok.scope.trim())
    ? tok.scope.trim()
    : (isUnified ? FLEXIBLE_API_SCOPE : null);

  return {
    accessToken,
    refreshToken,
    tokenType: typeof tok.token_type === 'string' && tok.token_type.trim() ? tok.token_type.trim() : 'Bearer',
    expiryTimestamp,
    expiresIn: Math.max(0, expiryTimestamp - nowSec),
    idToken,
    email,
    isUnified,
    scope,
    oauthClientKey: isUnified ? UNIFIED_OAUTH_CLIENT_KEY : null,
  };
}

export function verifyAgyCliLogIdentity(logText, expectedEmail) {
  const text = String(logText || '');
  const expectedLow = String(expectedEmail || '').trim().toLowerCase();
  if (!expectedLow) return false;
  const lines = text.split(/\r?\n/).reverse();
  let foundEmail = '';
  for (const line of lines) {
    if (!line.includes('server_oauth.go:')) continue;
    const idx = line.indexOf('applyAuthResult: email=');
    if (idx === -1) continue;
    const tail = line.slice(idx + 'applyAuthResult: email='.length);
    foundEmail = tail.split(/[,\s]/)[0].trim().toLowerCase();
    break;
  }
  const usedFileStorage = /Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set/i.test(text);
  return Boolean(usedFileStorage && foundEmail && foundEmail === expectedLow);
}

/**
 * 解析 `agy usage --json` 输出，兼容两种官方成功形态：
 * 1) 个人版：带非空 buckets 的 quota_groups（严格对齐 agy-switch 4.10.20 Rust serde 契约：reset_time 为 string，不写 disabled / remaining_fraction_known）。
 * 2) 企业团队版（Team Standard / Team Premium）：buckets 为空数组但带有说明文案 description。
 */
export function extractAgyUsageResult(stdoutText) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdoutText || ''));
  } catch {
    return null;
  }
  if (!parsed || parsed.status !== 'SUCCESS' || parsed?.command?.name !== 'usage') {
    return null;
  }
  const rawGroups = Array.isArray(parsed?.command?.data?.groups) ? parsed.command.data.groups : [];
  const groups = [];
  const infoGroups = [];
  for (const g of rawGroups) {
    const name = String(g?.name || '').trim();
    const description = typeof g?.description === 'string' ? g.description.trim() : '';
    const rawBuckets = Array.isArray(g?.buckets) ? g.buckets : [];
    const buckets = [];
    for (const b of rawBuckets) {
      const bucketId = String(b?.id || b?.bucket_id || '').trim();
      if (!bucketId) continue;
      const fracRaw = b?.remaining_fraction;
      const hasFrac = fracRaw !== null && fracRaw !== undefined && Number.isFinite(Number(fracRaw));
      if (!hasFrac) continue;
      const frac = Math.max(0, Math.min(1, Number(fracRaw)));
      // 对齐 agy-switch 4.10.20 Rust serde 严格契约：reset_time 必须是 string（不可 null），且不写未知字段 disabled / remaining_fraction_known
      buckets.push({
        bucket_id: bucketId,
        display_name: String(b?.name || bucketId),
        window: String(b?.window || ''),
        remaining_fraction: frac,
        reset_time: typeof b?.reset_time === 'string' && b.reset_time ? b.reset_time : '',
      });
    }
    if (buckets.length > 0) {
      groups.push({
        display_name: name,
        ...(description ? { description } : {}),
        buckets,
      });
    } else if (name && description) {
      infoGroups.push({
        display_name: name,
        description,
        buckets: [],
      });
    }
  }
  if (groups.length === 0 && infoGroups.length === 0) return null;
  return {
    groups,
    infoGroups,
    hasBuckets: groups.length > 0,
    hasInfoOnly: groups.length === 0 && infoGroups.length > 0,
  };
}

/**
 * 将 `agy usage --json` 输出转换为 agy-switch 兼容的 quota_groups 数组。
 * 注意：保留 disabled:true 桶的有效 remaining_fraction（如 Claude 周额度归零时 5h 仍为 100%）。
 */
export function normalizeAgyUsageToQuotaGroups(stdoutText) {
  const res = extractAgyUsageResult(stdoutText);
  return res && res.groups.length > 0 ? res.groups : null;
}

function classifyUsageGroupKind(group) {
  const hay = [
    group?.display_name,
    group?.name,
    ...(Array.isArray(group?.buckets) ? group.buckets.map((b) => b?.bucket_id || b?.id || '') : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/argon|wtu/.test(hay)) return 'argon';
  if (/claude|anthropic|gpt|openai|3p|third[-_\s]*party/.test(hay)) return 'claude';
  if (/gemini|google|carbon|hydrogen/.test(hay)) return 'gemini';
  return 'other';
}

function mergeUsageGroupsIntoExisting(existingGroups, usageRes) {
  const next = Array.isArray(existingGroups)
    ? JSON.parse(JSON.stringify(existingGroups))
    : [];
  const infoList = Array.isArray(usageRes?.infoGroups) ? usageRes.infoGroups : [];
  if (usageRes?.hasBuckets) {
    const merged = usageRes.groups.map((g) => ({ ...g }));
    for (const ig of infoList) {
      const kind = classifyUsageGroupKind(ig);
      const hit = merged.find((g) => classifyUsageGroupKind(g) === kind);
      if (hit) {
        if (ig.description) hit.description = ig.description;
      } else {
        merged.push({ ...ig });
      }
    }
    return merged;
  }
  // 团队版空桶仅附说明文案：保留现有桌面端已同步的数值桶，仅刷新 description 并补齐缺失池
  for (const ig of infoList) {
    const kind = classifyUsageGroupKind(ig);
    const hit = next.find((g) => classifyUsageGroupKind(g) === kind);
    if (hit) {
      if (ig.description) hit.description = ig.description;
    } else {
      next.push({
        display_name: ig.display_name,
        description: ig.description,
        buckets: [],
      });
    }
  }
  return next;
}

const versionCache = new Map();

export async function probeAgyCliInfo({
  env = process.env,
  platform = process.platform,
  execFn = execFileAsync,
  existsSync = fs.existsSync,
} = {}) {
  const bin = resolveAgyCliBin({ env, platform, existsSync });
  if (!bin.exists) {
    return {
      exists: false,
      binPath: bin.binPath,
      source: bin.source,
      version: '',
      quotaReady: false,
      unifiedReady: false,
    };
  }
  let cacheKey = bin.binPath;
  try {
    const st = fs.statSync(bin.binPath);
    cacheKey = `${bin.binPath}|${st.size}|${Math.floor(st.mtimeMs)}`;
  } catch {}
  if (versionCache.has(cacheKey)) {
    return versionCache.get(cacheKey);
  }
  const isoHome = createIsolatedHome('agy-ver-');
  try {
    const res = await execFn(bin.binPath, ['--version'], {
      cwd: isoHome,
      env: buildIsolatedAgyEnv(isoHome, env),
      timeout: 5000,
      windowsHide: true,
      encoding: 'utf8',
    });
    const parsed = parseAgyVersion(res?.stdout || res?.stderr || '');
    const info = {
      exists: true,
      binPath: bin.binPath,
      source: bin.source,
      version: parsed ? parsed.text : '',
      quotaReady: Boolean(parsed && compareSemver(parsed.parts, MIN_QUOTA_VERSION) >= 0),
      unifiedReady: Boolean(parsed && compareSemver(parsed.parts, MIN_UNIFIED_VERSION) >= 0),
    };
    if (parsed) versionCache.set(cacheKey, info);
    return info;
  } catch {
    return {
      exists: true,
      binPath: bin.binPath,
      source: bin.source,
      version: '',
      quotaReady: false,
      unifiedReady: false,
    };
  } finally {
    cleanupIsolatedHome(isoHome);
  }
}

function runProcessBounded(binPath, args, { cwd, env, timeoutMs, stdinText = null, spawnFn = spawn }) {
  return new Promise((resolve) => {
    const child = spawnFn(binPath, args, {
      cwd,
      env,
      stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
      finish({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (stdout.length < OUTPUT_LIMIT_BYTES) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < OUTPUT_LIMIT_BYTES) stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      finish({ code: null, stdout, stderr: String(err?.message || err), timedOut: false, spawnError: err });
    });
    child.on('close', (code) => {
      finish({ code, stdout, stderr, timedOut });
    });
    if (stdinText !== null && child.stdin) {
      child.stdin.end(stdinText, 'utf8');
    }
  });
}

function readAccountsIndex(dataDir) {
  const indexFile = path.join(dataDir, 'accounts.json');
  if (!fs.existsSync(indexFile)) {
    return { indexFile, index: { version: '2.0', accounts: [], current_account_id: null, current_target_ide: 'app' } };
  }
  const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  return {
    indexFile,
    index: {
      version: parsed?.version || '2.0',
      accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [],
      current_account_id: parsed?.current_account_id || null,
      current_target_ide: parsed?.current_target_ide || 'app',
      ...parsed,
    },
  };
}

/**
 * 将通过官方 `agy` 授权或验证后的账号写入/原地升级到 ~/.antigravity_tools：
 * - 若邮箱已存在：保留 id、custom_label、device_profile、created_at、顺序，仅更新令牌（并清理旧的错误 id_token）；
 * - 若邮箱不存在：生成新 UUID 并追加至 accounts.json。
 */
export async function upsertAccountFromAgyToken({
  dataDir,
  email,
  token,
  quotaGroups = null,
  tokenVault = null,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !token?.refreshToken) {
    throw new Error('缺少邮箱或有效刷新令牌');
  }
  const vault = tokenVault || createWinCredTokenVault();
  const emailLow = cleanEmail.toLowerCase();
  const { indexFile, index } = readAccountsIndex(dataDir);
  const existingEntry = index.accounts.find((a) => String(a?.email || '').trim().toLowerCase() === emailLow);

  const buildTokenObj = (prev = {}) => ({
    ...prev,
    access_token: token.accessToken || prev.access_token || '',
    refresh_token: token.refreshToken,
    expires_in: Math.max(0, Number(token.expiryTimestamp || nowSec + 3599) - nowSec),
    expiry_timestamp: Number(token.expiryTimestamp || nowSec + 3599),
    token_type: token.tokenType || 'Bearer',
    email: cleanEmail,
    project_id: prev.project_id ?? null,
    oauth_client_key: token.isUnified ? UNIFIED_OAUTH_CLIENT_KEY : (prev.oauth_client_key || null),
    granted_scopes: token.scope || (token.isUnified ? FLEXIBLE_API_SCOPE : (prev.granted_scopes ?? null)),
    is_gcp_tos: Boolean(prev.is_gcp_tos),
    // 统一授权不携带旧版 1071006060591 id_token，防止后续误判通道
    id_token: token.idToken || null,
  });

  if (existingEntry) {
    const accFile = resolveAccountFilePath(dataDir, existingEntry.id);
    const accObj = fs.existsSync(accFile) ? JSON.parse(fs.readFileSync(accFile, 'utf8')) : { id: existingEntry.id, email: cleanEmail };
    const prevFullTok = await resolveAccountToken(accObj, existingEntry.id, vault);
    const nextFullTok = buildTokenObj(prevFullTok);
    await vault.save(existingEntry.id, nextFullTok, cleanEmail);
    accObj.token = stripTokenSecretsForFile(nextFullTok, existingEntry.id, cleanEmail);
    accObj.disabled = false;
    accObj.validation_blocked = false;
    delete accObj.validation_url;
    delete accObj.validation_blocked_reason;
    delete accObj.validation_blocked_until;
    if (Array.isArray(quotaGroups) && quotaGroups.length > 0) {
      const prevQ = accObj.quota && typeof accObj.quota === 'object' ? accObj.quota : {};
      accObj.quota = {
        ...prevQ,
        models: Array.isArray(prevQ.models) ? prevQ.models : [],
        quota_groups: quotaGroups,
        last_updated: nowSec,
        is_forbidden: false,
      };
    }
    accObj.last_used = Math.max(Number(accObj.last_used || 0), nowSec);
    writeJsonAtomic(accFile, accObj);
    existingEntry.disabled = false;
    existingEntry.last_used = Math.max(Number(existingEntry.last_used || 0), nowSec);
    writeJsonAtomic(indexFile, index);
    return { accountId: existingEntry.id, email: cleanEmail, action: 'upgraded' };
  }

  const newId = crypto.randomUUID();
  const accFile = resolveAccountFilePath(dataDir, newId);
  const fullTok = buildTokenObj({});
  await vault.save(newId, fullTok, cleanEmail);
  const accObj = {
    id: newId,
    email: cleanEmail,
    name: null,
    token: stripTokenSecretsForFile(fullTok, newId, cleanEmail),
    quota: Array.isArray(quotaGroups) && quotaGroups.length > 0
      ? { models: [], quota_groups: quotaGroups, last_updated: nowSec, is_forbidden: false }
      : null,
    disabled: false,
    validation_blocked: false,
    created_at: nowSec,
    last_used: nowSec,
  };
  writeJsonAtomic(accFile, accObj);
  index.accounts.push({
    id: newId,
    email: cleanEmail,
    name: null,
    disabled: false,
    created_at: nowSec,
    last_used: nowSec,
  });
  if (!index.current_account_id) {
    index.current_account_id = newId;
  }
  writeJsonAtomic(indexFile, index);
  return { accountId: newId, email: cleanEmail, action: 'added' };
}

function writeSeedProfile(isoHome, { dataDir, accountId, refreshToken, accessToken, expiryTimestamp, unified }) {
  const cliDir = path.join(isoHome, '.gemini', 'antigravity-cli');
  fs.mkdirSync(cliDir, { recursive: true });
  if (dataDir && accountId) {
    try {
      const installId = ensureAccountInstallationId(dataDir, accountId);
      writeFileAtomic(path.join(cliDir, 'installation_id'), installId);
    } catch {}
  }
  const nowSec = Math.floor(Date.now() / 1000);
  // 若 access_token 为空或距过期不足 15 分钟，故意不写入 access_token，迫使 agy 立即用 refresh_token 续期
  const usableAccess = accessToken && Number(expiryTimestamp || 0) > nowSec + TOKEN_REFRESH_SKEW_SEC;
  const payload = {
    token: {
      token_type: 'Bearer',
      refresh_token: refreshToken,
      ...(usableAccess
        ? { access_token: accessToken, expiry: new Date(Number(expiryTimestamp) * 1000).toISOString() }
        : {}),
    },
    auth_method: 'consumer',
    ...(unified ? { unified: true } : {}),
  };
  const tokFileName = unified ? CLI_UNIFIED_TOKEN_FILE : CLI_TOKEN_FILE;
  const tokPath = path.join(cliDir, tokFileName);
  const seedText = JSON.stringify(payload);
  writeFileAtomic(tokPath, seedText);
  if (unified) {
    writeFileAtomic(path.join(cliDir, CLI_UNIFIED_SESSION_FILE), '');
  }
  return { cliDir, tokPath, seedText };
}

// 并发槽位（与 Cockpit 一致，最多同时运行 3 个 agy CLI 子进程）
let activeCliCount = 0;
const cliWaiters = [];
function acquireCliSlot() {
  if (activeCliCount < MAX_CONCURRENT_CLI) {
    activeCliCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => cliWaiters.push(resolve));
}
function releaseCliSlot() {
  const next = cliWaiters.shift();
  if (next) next();
  else activeCliCount = Math.max(0, activeCliCount - 1);
}

async function runSingleUsageAttempt({ binPath, dataDir, accountId, email, tokenObj, unified, env, spawnFn, timeoutMs }) {
  const isoHome = createIsolatedHome('agy-usage-');
  try {
    const { cliDir, tokPath, seedText } = writeSeedProfile(isoHome, {
      dataDir,
      accountId,
      refreshToken: tokenObj.refresh_token,
      accessToken: tokenObj.access_token || '',
      expiryTimestamp: Number(tokenObj.expiry_timestamp || 0),
      unified,
    });
    const procEnv = buildIsolatedAgyEnv(isoHome, env, { AGY_CLI_NONINTERACTIVE_HEADLESS: '1' });
    const res = await runProcessBounded(binPath, ['usage', '--json'], {
      cwd: isoHome,
      env: procEnv,
      timeoutMs,
      spawnFn,
    });
    if (res.timedOut) {
      return { ok: false, error: { code: 'TIMEOUT', message: '连接 Google 查询额度超时，请检查网络或代理后重试。', retryable: true } };
    }
    const usageRes = res.code === 0 ? extractAgyUsageResult(res.stdout) : null;
    if (!usageRes) {
      const err = classifyAgyError(res.stdout, res.stderr);
      // 某些错误（如 unauthorized_client）只在 cli.log 里打印
      const logPath = path.join(cliDir, 'cli.log');
      if (err.code === 'AUTH_REQUIRED' && fs.existsSync(logPath)) {
        try {
          const logText = fs.readFileSync(logPath, 'utf8');
          const refined = classifyAgyError('', logText);
          if (refined.code !== 'AGY_CLI_FAILED') {
            return { ok: false, error: refined };
          }
        } catch {}
      }
      return { ok: false, error: err };
    }
    // 验证隔离文件存储与邮箱一致性
    const logPath = path.join(cliDir, 'cli.log');
    if (email && fs.existsSync(logPath)) {
      const logText = fs.readFileSync(logPath, 'utf8');
      if (!verifyAgyCliLogIdentity(logText, email)) {
        return { ok: false, error: { code: 'IDENTITY_MISMATCH', message: '返回账号身份与目标账号不一致，已拒绝写入。', retryable: false } };
      }
    }
    // 读取续期后的令牌
    let renewed = null;
    if (fs.existsSync(tokPath)) {
      try {
        const afterRaw = fs.readFileSync(tokPath, 'utf8');
        if (afterRaw && afterRaw !== seedText) {
          const parsedTok = parseAgyCliTokenFile(afterRaw, unified);
          if (parsedTok.accessToken && parsedTok.expiryTimestamp > Math.floor(Date.now() / 1000)) {
            renewed = parsedTok;
          }
        }
      } catch {}
    }
    return {
      ok: true,
      groups: usageRes.groups,
      usageRes,
      renewed,
      unified,
    };
  } finally {
    cleanupIsolatedHome(isoHome);
  }
}

/**
 * 通过隔离的官方 `agy usage --json` 刷新单账号额度并续期令牌。
 * - 若账号通道元数据未知或出现 unauthorized_client，自动尝试另一通道一次并自愈账号文件中的错误元数据（如旧版遗留的 stale id_token）。
 */
export async function fetchAccountQuotaViaAgy({
  dataDir,
  accountId,
  agyBin = '',
  tokenVault = null,
  env = process.env,
  spawnFn = spawn,
  timeoutMs = 30000,
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  const accFile = resolveAccountFilePath(dataDir, accountId);
  if (!fs.existsSync(accFile)) {
    throw new Error('账号文件不存在');
  }
  const vault = tokenVault || createWinCredTokenVault();
  const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  const email = String(accObj?.email || accObj?.token?.email || '').trim();
  const prevTok = await resolveAccountToken(accObj, accountId, vault);
  if (!prevTok?.refresh_token) {
    throw new Error('该账号缺少刷新令牌，请通过「添加账号」重新授权');
  }
  const binPath = agyBin || resolveAgyCliBin({ env }).binPath;
  const inferred = inferAuthChannelFromToken(prevTok);
  // 未知通道优先试 unified（Antigravity 2.42 主通道）
  const firstUnified = inferred !== 'personal';

  await acquireCliSlot();
  let attempt;
  try {
    attempt = await runSingleUsageAttempt({
      binPath,
      dataDir,
      accountId,
      email,
      tokenObj: prevTok,
      unified: firstUnified,
      env,
      spawnFn,
      timeoutMs,
    });
    if (!attempt.ok && attempt.error?.code === 'unauthorized_client') {
      const retry = await runSingleUsageAttempt({
        binPath,
        dataDir,
        accountId,
        email,
        tokenObj: prevTok,
        unified: !firstUnified,
        env,
        spawnFn,
        timeoutMs,
      });
      if (retry.ok) attempt = retry;
    }
  } finally {
    releaseCliSlot();
  }

  if (!attempt.ok) {
    if (attempt.error?.code === 'VALIDATION_REQUIRED') {
      accObj.validation_blocked = true;
      if (attempt.error.url) accObj.validation_url = attempt.error.url;
      accObj.validation_blocked_reason = 'Verify your account to continue.';
      writeJsonAtomic(accFile, accObj);
    }
    const err = new Error(attempt.error?.message || '刷新额度失败');
    err.agyCode = attempt.error?.code || 'AGY_CLI_FAILED';
    throw err;
  }

  // 自愈真实通道元数据 + 写回新令牌 + 写入新额度
  const realUnified = Boolean(attempt.unified);
  const nextTok = { ...prevTok };
  if (attempt.renewed) {
    nextTok.access_token = attempt.renewed.accessToken;
    nextTok.refresh_token = attempt.renewed.refreshToken;
    nextTok.expiry_timestamp = attempt.renewed.expiryTimestamp;
    nextTok.expires_in = Math.max(0, attempt.renewed.expiryTimestamp - nowSec);
    nextTok.token_type = attempt.renewed.tokenType || 'Bearer';
  }
  if (realUnified) {
    nextTok.oauth_client_key = UNIFIED_OAUTH_CLIENT_KEY;
    nextTok.granted_scopes = attempt.renewed?.scope || prevTok.granted_scopes || FLEXIBLE_API_SCOPE;
    // 清理旧版 1071006060591 遗留的过期 id_token，防止后续误判通道
    if (getIdTokenClientId(nextTok.id_token) === PERSONAL_OAUTH_CLIENT_ID) {
      nextTok.id_token = null;
    }
  } else if (nextTok.oauth_client_key === UNIFIED_OAUTH_CLIENT_KEY) {
    nextTok.oauth_client_key = null;
  }

  // 令牌仅写入系统凭据管理器（回读校验后再清除/覆写 JSON 存根）
  if (attempt.renewed || hasPlaintextSecrets(accObj.token) || prevTok.oauth_client_key !== nextTok.oauth_client_key || prevTok.id_token !== nextTok.id_token) {
    await vault.save(accountId, nextTok, email);
  }
  accObj.token = stripTokenSecretsForFile(nextTok, accountId, email);
  accObj.validation_blocked = false;
  delete accObj.validation_url;
  delete accObj.validation_blocked_reason;
  delete accObj.validation_blocked_until;
  const prevQ = accObj.quota && typeof accObj.quota === 'object' ? accObj.quota : {};
  const mergedGroups = mergeUsageGroupsIntoExisting(prevQ.quota_groups, attempt.usageRes || { groups: attempt.groups, hasBuckets: attempt.groups.length > 0, infoGroups: [] });
  accObj.quota = {
    ...prevQ,
    models: Array.isArray(prevQ.models) ? prevQ.models : [],
    quota_groups: mergedGroups,
    last_updated: nowSec,
    is_forbidden: false,
  };
  writeJsonAtomic(accFile, accObj);

  return {
    ok: true,
    accountId,
    email,
    authChannel: realUnified ? 'unified' : 'personal',
    renewed: Boolean(attempt.renewed),
    groups: mergedGroups,
    infoOnly: Boolean(attempt.usageRes?.hasInfoOnly),
  };
}

/**
 * 通过隔离的官方 `agy usage --json` 验证手动粘贴的 Refresh Token 并入库。
 * 自动兼容新统一授权（884354919052）和旧客户端（1071006060591）两种令牌。
 */
export async function importRefreshTokenViaAgy({
  rawToken,
  dataDir,
  agyBin = '',
  tokenVault = null,
  env = process.env,
  spawnFn = spawn,
  timeoutMs = 30000,
} = {}) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 16 || /[\r\n]/.test(token)) {
    throw new Error('Refresh Token 格式不正确（不能包含换行且长度不能过短）');
  }
  const binPath = agyBin || resolveAgyCliBin({ env }).binPath;

  const tryChannel = async (unified) => {
    const isoHome = createIsolatedHome('agy-rt-');
    try {
      const { cliDir, tokPath, seedText } = writeSeedProfile(isoHome, {
        dataDir: '',
        accountId: '',
        refreshToken: token,
        accessToken: '',
        expiryTimestamp: 0,
        unified,
      });
      const procEnv = buildIsolatedAgyEnv(isoHome, env, { AGY_CLI_NONINTERACTIVE_HEADLESS: '1' });
      const res = await runProcessBounded(binPath, ['usage', '--json'], {
        cwd: isoHome,
        env: procEnv,
        timeoutMs,
        spawnFn,
      });
      const usageRes = res.code === 0 ? extractAgyUsageResult(res.stdout) : null;
      if (!usageRes) {
        const logText = fs.existsSync(path.join(cliDir, 'cli.log')) ? fs.readFileSync(path.join(cliDir, 'cli.log'), 'utf8') : '';
        const err = classifyAgyError(res.stdout, `${res.stderr}\n${logText}`);
        return { ok: false, error: err };
      }
      const groups = usageRes.hasBuckets ? usageRes.groups : usageRes.infoGroups;
      const afterRaw = fs.existsSync(tokPath) ? fs.readFileSync(tokPath, 'utf8') : '';
      if (!afterRaw || afterRaw === seedText) {
        return { ok: false, error: { code: 'AGY_CLI_FAILED', message: '验证成功但未能读回刷新后的凭据。' } };
      }
      const parsedTok = parseAgyCliTokenFile(afterRaw, unified);
      // 从 cli.log 或 login --status 读取权威邮箱
      let email = parsedTok.email;
      const logPath = path.join(cliDir, 'cli.log');
      if (!email && fs.existsSync(logPath)) {
        const m = fs.readFileSync(logPath, 'utf8').match(/applyAuthResult:\s*email=([^\s,]+)/);
        if (m) email = m[1].trim();
      }
      if (!email) {
        const stRes = await runProcessBounded(binPath, ['login', '--status'], {
          cwd: isoHome,
          env: procEnv,
          timeoutMs: 12000,
          spawnFn,
        });
        email = parseAgyStatusEmail(stRes.stdout);
      }
      if (!email) {
        return { ok: false, error: { code: 'IDENTITY_MISMATCH', message: '无法确认该凭据对应的 Google 邮箱。' } };
      }
      return { ok: true, email, token: parsedTok, groups, unified };
    } finally {
      cleanupIsolatedHome(isoHome);
    }
  };

  await acquireCliSlot();
  let res;
  try {
    res = await tryChannel(true);
    if (!res.ok && res.error?.code === 'unauthorized_client') {
      const retry = await tryChannel(false);
      if (retry.ok) res = retry;
    }
  } finally {
    releaseCliSlot();
  }

  if (!res.ok) {
    return {
      state: 'error',
      stage: 'failed',
      mode: 'token',
      email: '',
      error: res.error?.message || '验证 Refresh Token 失败',
      message: res.error?.message || '验证 Refresh Token 失败',
    };
  }
  const saved = await upsertAccountFromAgyToken({
    dataDir,
    email: res.email,
    token: res.token,
    quotaGroups: res.groups,
    tokenVault,
  });
  return {
    state: 'success',
    stage: 'done',
    mode: 'token',
    email: saved.email,
    accountId: saved.accountId,
    action: saved.action,
    error: '',
    message: `账号已成功入库：${saved.email}`,
  };
}

/**
 * 隔离式官方 `agy login --no-browser` 授权管理器（无黑框、无 ConPTY、零副作用，不碰桌面当前登录态）。
 * 流程：startOAuth() -> 生成官方 884354919052 PKCE 链接并打开浏览器 -> submitAuthCode(code) -> 入库并拉取额度。
 */
export class AgyLoginAuthManager {
  constructor({
    dataDir,
    env = process.env,
    spawnFn = spawn,
    openUrlFn = openExternalUrl,
    probeCliFn = null,
    tokenVault = null,
    onCompleted = null,
    sessionTimeoutMs = 300_000,
    exchangeTimeoutMs = 45_000,
  } = {}) {
    this.dataDir = dataDir;
    this._env = env;
    this._spawn = spawnFn;
    this._openUrl = openUrlFn;
    this._probeCli = probeCliFn || (() => probeAgyCliInfo({ env: this._env }));
    this._tokenVault = tokenVault || createWinCredTokenVault();
    this.onCompleted = onCompleted;
    this.sessionTimeoutMs = sessionTimeoutMs;
    this.exchangeTimeoutMs = exchangeTimeoutMs;
    this.session = null;
    this.seq = 0;
  }

  getStatus() {
    if (!this.session) {
      return {
        sessionId: '',
        mode: 'agy-oauth',
        state: 'idle',
        stage: '',
        message: '',
        authUrl: '',
        email: '',
        error: '',
        startedAt: 0,
        finishedAt: 0,
      };
    }
    const s = this.session;
    return {
      sessionId: s.id,
      mode: 'agy-oauth',
      state: s.state, // starting | waiting_code | verifying | success | error | cancelled
      stage: s.stage,
      message: s.message,
      authUrl: s.authUrl,
      email: s.email,
      error: s.error,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
    };
  }

  _stopSession(sess, removeHome = true) {
    if (!sess) return;
    if (sess.timer) {
      clearTimeout(sess.timer);
      sess.timer = null;
    }
    const proc = sess.proc;
    sess.proc = null;
    if (proc && !proc.killed) {
      try { proc.stdin?.end(); } catch {}
      try { proc.kill(); } catch {}
    }
    if (removeHome && sess.isoHome) {
      cleanupIsolatedHome(sess.isoHome);
      sess.isoHome = '';
    }
  }

  cancel(reason = '已取消授权') {
    const sess = this.session;
    if (!sess) return this.getStatus();
    if (sess.state === 'starting' || sess.state === 'waiting_code' || sess.state === 'verifying') {
      sess.state = 'cancelled';
      sess.stage = 'cancelled';
      sess.message = reason;
      sess.error = '';
      sess.finishedAt = Date.now();
    }
    this._stopSession(sess, true);
    return this.getStatus();
  }

  dispose() {
    if (this.session) {
      this._stopSession(this.session, true);
      this.session = null;
    }
  }

  async startOAuth({ autoOpenBrowser = true } = {}) {
    if (this.session) {
      this._stopSession(this.session, true);
    }

    const cliInfo = await this._probeCli();
    if (!cliInfo?.exists) {
      throw new Error('未检测到官方 agy CLI，请先安装 Antigravity CLI（v1.5.28+）后再使用此方式添加账号。');
    }
    if (!cliInfo.unifiedReady) {
      throw new Error(`当前 agy CLI 版本过旧（${cliInfo.version || '未知'}），需要 v1.5.28+；请在终端执行 agy update 升级后重试。`);
    }

    const isoHome = createIsolatedHome('agy-login-');
    this.seq += 1;
    const sess = {
      id: `agy-add-${Date.now()}-${this.seq}`,
      state: 'starting',
      stage: 'generating_url',
      message: '正在通过官方 agy CLI 生成隔离授权链接...',
      authUrl: '',
      email: '',
      error: '',
      startedAt: Date.now(),
      finishedAt: 0,
      isoHome,
      binPath: cliInfo.binPath,
      proc: null,
      stdout: '',
      stderr: '',
      timer: null,
      submitting: false,
    };
    this.session = sess;

    const procEnv = buildIsolatedAgyEnv(isoHome, this._env, { NO_BROWSER: '1' });
    const proc = this._spawn(cliInfo.binPath, ['login', '--no-browser'], {
      cwd: isoHome,
      env: procEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    sess.proc = proc;

    sess.timer = setTimeout(() => {
      if (sess.state === 'starting' || sess.state === 'waiting_code') {
        sess.state = 'error';
        sess.stage = 'timeout';
        sess.error = '授权等待超时（5 分钟），请重新生成授权链接。';
        sess.message = sess.error;
        sess.finishedAt = Date.now();
        this._stopSession(sess, true);
      }
    }, this.sessionTimeoutMs);
    sess.timer.unref?.();

    const authUrl = await new Promise((resolve, reject) => {
      let done = false;
      const waitTimer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('生成 Google 授权链接超时，请检查网络或 agy CLI 状态。'));
      }, 15000);
      const settleOk = (url) => {
        if (done) return;
        done = true;
        clearTimeout(waitTimer);
        resolve(url);
      };
      const settleErr = (msg) => {
        if (done) return;
        done = true;
        clearTimeout(waitTimer);
        reject(new Error(msg));
      };
      proc.stdout.on('data', (d) => {
        if (sess.stdout.length < OUTPUT_LIMIT_BYTES) sess.stdout += d.toString('utf8');
        const found = extractCompleteAgyAuthUrl(sess.stdout, false);
        if (found) settleOk(found);
      });
      proc.stderr.on('data', (d) => {
        if (sess.stderr.length < OUTPUT_LIMIT_BYTES) sess.stderr += d.toString('utf8');
      });
      proc.on('error', (err) => settleErr(`启动 agy login 失败：${err?.message || err}`));
      proc.on('close', () => {
        const found = extractCompleteAgyAuthUrl(sess.stdout, true);
        if (found) settleOk(found);
        else settleErr('未能从 agy login 获取授权链接，请检查网络或尝试在终端执行 agy login --no-browser。');
      });
    }).catch((err) => {
      if (this.session === sess) {
        sess.state = 'error';
        sess.stage = 'failed';
        sess.error = String(err?.message || err);
        sess.message = sess.error;
        sess.finishedAt = Date.now();
        this._stopSession(sess, true);
      }
      return '';
    });

    if (!authUrl || this.session !== sess || sess.state === 'cancelled' || sess.state === 'error') {
      return this.getStatus();
    }

    sess.authUrl = authUrl;
    sess.state = 'waiting_code';
    sess.stage = 'waiting_code';
    sess.message = '已在系统浏览器打开授权页面。完成后请把页面显示的授权码（或完整回调网址）粘贴到下方并提交。';
    if (autoOpenBrowser) {
      try {
        this._openUrl(authUrl);
      } catch {
        sess.message = '未能自动打开浏览器，请点击下方「复制授权链接」在浏览器打开，完成后粘贴授权码。';
      }
    }
    return this.getStatus();
  }

  async submitAuthCode(rawCode) {
    const sess = this.session;
    if (!sess || sess.state !== 'waiting_code' || !sess.proc) {
      throw new Error('当前没有等待授权码的会话，请先点击「生成授权链接」');
    }
    if (sess.submitting) {
      throw new Error('正在校验授权码，请稍候');
    }
    const code = sanitizeAuthCodeInput(rawCode);
    sess.submitting = true;
    sess.state = 'verifying';
    sess.stage = 'exchanging';
    sess.message = '正在向 Google 验证授权码并写入隔离凭据...';
    sess.error = '';

    const proc = sess.proc;
    const stdoutBuf = [];
    const stderrBuf = [];
    const onOut = (d) => { if (stdoutBuf.join('').length < OUTPUT_LIMIT_BYTES) stdoutBuf.push(d.toString('utf8')); };
    const onErr = (d) => { if (stderrBuf.join('').length < OUTPUT_LIMIT_BYTES) stderrBuf.push(d.toString('utf8')); };
    proc.stdout.on('data', onOut);
    proc.stderr.on('data', onErr);

    const exitCode = await new Promise((resolve) => {
      let settled = false;
      const t = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { proc.kill(); } catch {}
        resolve('TIMEOUT');
      }, this.exchangeTimeoutMs);
      proc.once('close', (c) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(c);
      });
      try {
        proc.stdin.end(`${code}\n`, 'utf8');
      } catch {
        if (!settled) {
          settled = true;
          clearTimeout(t);
          resolve('STDIN_ERROR');
        }
      }
    });

    if (exitCode !== 0) {
      const classified = exitCode === 'TIMEOUT'
        ? { message: '提交授权码后等待 Google 响应超时，请检查网络或代理后重试。' }
        : classifyAgyError(stdoutBuf.join(''), stderrBuf.join(''));
      sess.state = 'error';
      sess.stage = 'failed';
      sess.error = classified.message;
      sess.message = classified.message;
      sess.finishedAt = Date.now();
      this._stopSession(sess, true);
      return this.getStatus();
    }

    try {
      const profileDir = path.join(sess.isoHome, '.gemini', 'antigravity-cli');
      const unifiedPath = path.join(profileDir, CLI_UNIFIED_TOKEN_FILE);
      const legacyPath = path.join(profileDir, CLI_TOKEN_FILE);
      let tokPath = '';
      let isUnifiedFile = false;
      if (fs.existsSync(unifiedPath)) {
        tokPath = unifiedPath;
        isUnifiedFile = true;
      } else if (fs.existsSync(legacyPath)) {
        tokPath = legacyPath;
        isUnifiedFile = false;
      } else {
        throw new Error('官方授权已完成，但未在隔离目录找到生成的凭据文件。');
      }
      const parsedTok = parseAgyCliTokenFile(fs.readFileSync(tokPath, 'utf8'), isUnifiedFile);
      if (!parsedTok.isUnified) {
        throw new Error('当前 agy CLI 生成的不是统一授权凭据，请先执行 agy update 升级。');
      }
      if (!parsedTok.accessToken || parsedTok.expiryTimestamp <= Math.floor(Date.now() / 1000)) {
        throw new Error('授权返回的访问令牌无效或已过期，请重试。');
      }

      // 通过官方 `agy login --status` 核验权威邮箱
      const procEnv = buildIsolatedAgyEnv(sess.isoHome, this._env);
      const statusRes = await runProcessBounded(sess.binPath, ['login', '--status'], {
        cwd: sess.isoHome,
        env: procEnv,
        timeoutMs: 15000,
        spawnFn: this._spawn,
      });
      const verifiedEmail = parseAgyStatusEmail(statusRes.stdout);
      if (!verifiedEmail) {
        throw new Error('未能确认新授权账号的 Google 邮箱，请重试。');
      }
      if (parsedTok.email && parsedTok.email.toLowerCase() !== verifiedEmail.toLowerCase()) {
        throw new Error('授权邮箱校验不一致，已取消入库。');
      }

      const saved = await upsertAccountFromAgyToken({
        dataDir: this.dataDir,
        email: verifiedEmail,
        token: parsedTok,
        tokenVault: this._tokenVault,
      });

      sess.state = 'success';
      sess.stage = 'done';
      sess.email = saved.email;
      sess.error = '';
      sess.message = saved.action === 'upgraded'
        ? `已将 ${saved.email} 升级为原生统一授权（切号不再掉登录）`
        : `账号已成功入库：${saved.email}`;
      sess.finishedAt = Date.now();
      this._stopSession(sess, true);

      // 入库后顺带尝试拉取一次初始额度（不阻塞主流程）
      try {
        await fetchAccountQuotaViaAgy({
          dataDir: this.dataDir,
          accountId: saved.accountId,
          agyBin: sess.binPath,
          tokenVault: this._tokenVault,
          env: this._env,
          spawnFn: this._spawn,
        });
      } catch {}

      if (typeof this.onCompleted === 'function') {
        try { await this.onCompleted({ email: saved.email, accountId: saved.accountId, action: saved.action }); } catch {}
      }
      return this.getStatus();
    } catch (err) {
      sess.state = 'error';
      sess.stage = 'failed';
      sess.error = redactAgySecrets(String(err?.message || err || '入库失败'), [code]);
      sess.message = sess.error;
      sess.finishedAt = Date.now();
      this._stopSession(sess, true);
      return this.getStatus();
    }
  }
}
