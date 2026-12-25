import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  CLI_TOKEN_FILE,
  CLI_UNIFIED_SESSION_FILE,
  CLI_UNIFIED_TOKEN_FILE,
  CLOUD_OAUTH_CLIENT_ID,
  FLEXIBLE_API_SCOPE,
  PERSONAL_OAUTH_CLIENT_ID,
  UNIFIED_OAUTH_CLIENT_KEY,
  getIdTokenClientId,
  getVerifiedJwtEmail,
  inferAuthChannelFromToken,
  scopeHasFlexibleApi,
} from './agy-cli.mjs';

import {
  CRED_MAX_CREDENTIAL_BLOB_SIZE,
  LEGACY_CREDENTIAL_TARGET,
  SELFTEST_TARGET_PREFIX,
  UNIFIED_CREDENTIAL_TARGET,
  createWinCredTokenVault,
  deleteSelftestCredential,
  readWindowsCredentialsRaw,
  resolveAccountFilePath,
  resolveAccountToken,
  resolvePowerShellExe,
  stripTokenSecretsForFile,
  writeAndVerifyWindowsCredential,
  writeWindowsCredential,
} from './token-vault.mjs';

export {
  CRED_MAX_CREDENTIAL_BLOB_SIZE,
  LEGACY_CREDENTIAL_TARGET,
  SELFTEST_TARGET_PREFIX,
  UNIFIED_CREDENTIAL_TARGET,
  deleteSelftestCredential,
  readWindowsCredentialsRaw,
  writeWindowsCredential,
};

const UNIFIED_SESSION_MARKER = 'antigravity-unified-session';
const DESKTOP_FALLBACK_FILE = 'jetski-standalone-oauth-token';
const DESKTOP_UNIFIED_FILE = 'jetski-standalone-oauth-token-unified';
const KEYRING_TIMEOUT_MARKER = path.join('cache', 'antigravity-keyring-unavailable');
const KEYRING_TIMEOUT_WINDOW_MS = 3600 * 1000;
const LEGACY_CREDENTIAL_USER = 'antigravity';
const UNIFIED_CREDENTIAL_USER = 'antigravity-unified';

const execFileAsync = promisify(execFile);

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function inferSubscriptionTierName(tierId = '', tierName = '', existing = '') {
  const idLow = String(tierId || '').trim().toLowerCase();
  const nameRaw = String(tierName || '').trim();
  const existingRaw = String(existing || '').trim();
  if (/g1[-_]ultra[-_]lite[-_]tier|g1[-_]ultra[-_]tier|ws[-_]ai[-_]ultra|gcp[-_]ge[-_]ultra/i.test(idLow)) {
    return 'Google AI Ultra';
  }
  if (/g1[-_]pro[-_]tier/i.test(idLow)) {
    return 'Google AI Pro';
  }
  if (/g1[-_]plus[-_]tier/i.test(idLow)) {
    return 'Google AI Plus';
  }
  if (/^ws[-_]gemini[-_]teams[-_]premium[-_]tier$/i.test(idLow)) {
    return 'Gemini Teams Premium';
  }
  if (/^ws[-_]gemini[-_]teams[-_](?:standard[-_])?tier$/i.test(idLow)) {
    return 'Gemini Teams Standard';
  }
  if (/^free[-_]tier$/i.test(idLow)) {
    return 'Free';
  }
  if (nameRaw) {
    if (/ultra/i.test(nameRaw)) return 'Google AI Ultra';
    if (/pro/i.test(nameRaw)) return 'Google AI Pro';
    if (/plus/i.test(nameRaw)) return 'Google AI Plus';
    if (/free/i.test(nameRaw)) return 'Free';
    return nameRaw;
  }
  return existingRaw || '';
}

function normalizeLiveBucketInput(b) {
  if (!b || typeof b !== 'object') return null;
  const raw = Number(b.fraction ?? b.remainingFraction ?? b.remaining_fraction);
  if (!Number.isFinite(raw)) return null;
  const fraction = Math.max(0, Math.min(1, raw));
  const resetTime = typeof (b.resetTime ?? b.reset_time) === 'string'
    ? String(b.resetTime ?? b.reset_time).trim()
    : '';
  return { fraction, resetTime, disabled: Boolean(b.disabled) };
}

function classifyGroupKind(group) {
  const hay = [
    group?.display_name,
    group?.displayName,
    group?.name,
    ...(Array.isArray(group?.buckets) ? group.buckets.map((b) => b?.bucket_id || b?.bucketId || '') : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/argon|wtu/.test(hay)) return 'argon';
  if (/claude|anthropic|gpt|openai|3p|third[-_\s]*party/.test(hay)) return 'claude';
  if (/gemini|google|carbon|hydrogen/.test(hay)) return 'gemini';
  return 'other';
}

function upsertBucket(buckets, { bucketId, window, displayName, live, isTeam = false }) {
  if (!live) return false;
  const isInactiveZero = live.fraction === 0 && !live.resetTime && (live.disabled || isTeam);
  let targetIdx = buckets.findIndex((b) => {
    const win = String(b?.window || '').toLowerCase();
    const bid = String(b?.bucket_id || '').toLowerCase();
    if (window === '5h') return win === '5h' || /5h|5_hour|five/.test(bid);
    if (window === 'weekly') return win === 'weekly' || /week|7d/.test(bid);
    return bid === bucketId;
  });
  // 不向账号文件写入禁用/无倒计时的 0% 占位桶；若旧文件已有且实时确认已禁用则移除，避免误报「偏低」
  if (isInactiveZero) {
    if (live.disabled && targetIdx >= 0) {
      buckets.splice(targetIdx, 1);
      return true;
    }
    return false;
  }
  let target = targetIdx >= 0 ? buckets[targetIdx] : null;

  if (!target) {
    target = {
      bucket_id: bucketId,
      window,
      remaining_fraction: live.fraction,
      remaining_fraction_known: true,
      reset_time: live.resetTime || '',
      display_name: displayName,
    };
    buckets.push(target);
    return true;
  }

  let changed = false;
  const prevFrac = Number(target.remaining_fraction);
  if (!Number.isFinite(prevFrac) || Math.abs(prevFrac - live.fraction) > 0.0001 || target.remaining_fraction_known !== true) {
    target.remaining_fraction = live.fraction;
    target.remaining_fraction_known = true;
    changed = true;
  }
  if (live.resetTime && target.reset_time !== live.resetTime) {
    target.reset_time = live.resetTime;
    changed = true;
  } else if (typeof target.reset_time !== 'string') {
    target.reset_time = '';
  }
  return changed;
}

/**
 * 将实时窗口读取到的 Gemini / Claude 5h 与周额度无损合并进 agy-switch 兼容的 quota 对象。
 * 保留原有的 models、description、model_forwarding_rules 等所有字段。
 */
export function mergePoolsIntoQuota(existingQuota, livePools, { tierId = '', tierName = '', nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const base = existingQuota && typeof existingQuota === 'object'
    ? JSON.parse(JSON.stringify(existingQuota))
    : {};

  if (!Array.isArray(base.models)) base.models = [];
  if (typeof base.is_forbidden !== 'boolean') base.is_forbidden = false;
  if (base.forbidden_reason === undefined) base.forbidden_reason = null;
  if (!base.model_forwarding_rules || typeof base.model_forwarding_rules !== 'object') {
    base.model_forwarding_rules = {};
  }
  if (!Array.isArray(base.quota_groups)) base.quota_groups = [];

  const nextTier = inferSubscriptionTierName(tierId, tierName, base.subscription_tier);
  const isTeam = /ws[-_]gemini[-_]teams/i.test(String(tierId || '')) || /teams?\s*[-_ ]?\s*(?:premium|standard)|\bgemini\s+teams?\b/i.test(String(nextTier || ''));
  let changed = false;
  if (nextTier && base.subscription_tier !== nextTier) {
    base.subscription_tier = nextTier;
    changed = true;
  }

  const g5 = normalizeLiveBucketInput(livePools?.gemini?.fiveHour);
  const gw = normalizeLiveBucketInput(livePools?.gemini?.weekly);
  const c5 = normalizeLiveBucketInput(livePools?.claude?.fiveHour);
  const cw = normalizeLiveBucketInput(livePools?.claude?.weekly);
  const hasAnyPool = Boolean(g5 || gw || c5 || cw);

  const ensureGroup = (kind, defaultDisplayName, defaultDesc) => {
    let grp = base.quota_groups.find((g) => classifyGroupKind(g) === kind);
    if (!grp) {
      grp = {
        display_name: defaultDisplayName,
        description: defaultDesc,
        buckets: [],
      };
      base.quota_groups.push(grp);
      changed = true;
    }
    if (!Array.isArray(grp.buckets)) grp.buckets = [];
    return grp;
  };

  if (g5 || gw) {
    const grp = ensureGroup('gemini', 'Gemini Models', 'Models within this group: Gemini');
    if (upsertBucket(grp.buckets, { bucketId: 'gemini-weekly', window: 'weekly', displayName: 'Weekly Limit Remaining', live: gw, isTeam })) {
      changed = true;
    }
    if (upsertBucket(grp.buckets, { bucketId: 'gemini-5h', window: '5h', displayName: 'Five Hour Limit Remaining', live: g5, isTeam })) {
      changed = true;
    }
  }

  if (c5 || cw) {
    const grp = ensureGroup('claude', 'Claude and GPT models', 'Models within this group: Claude, GPT');
    if (upsertBucket(grp.buckets, { bucketId: '3p-weekly', window: 'weekly', displayName: 'Weekly Limit Remaining', live: cw, isTeam })) {
      changed = true;
    }
    if (upsertBucket(grp.buckets, { bucketId: '3p-5h', window: '5h', displayName: 'Five Hour Limit Remaining', live: c5, isTeam })) {
      changed = true;
    }
  }

  if (hasAnyPool) {
    base.last_updated = nowSec;
  } else if (!Number.isFinite(Number(base.last_updated))) {
    base.last_updated = nowSec;
  }

  return { quota: base, hasAnyPool, changed };
}

function readAccountsIndex(dataDir) {
  const indexFile = path.resolve(dataDir, 'accounts.json');
  if (!fs.existsSync(indexFile)) {
    return {
      indexFile,
      exists: false,
      index: {
        version: '2.0',
        accounts: [],
        current_account_id: null,
        current_target_ide: 'app',
      },
    };
  }
  const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  if (!Array.isArray(parsed.accounts)) parsed.accounts = [];
  if (!parsed.version) parsed.version = '2.0';
  return { indexFile, exists: true, index: parsed };
}

function findAccountEntryByEmail(indexObj, email) {
  const target = String(email || '').trim().toLowerCase();
  if (!target || !Array.isArray(indexObj?.accounts)) return null;
  return indexObj.accounts.find((a) => String(a?.email || '').trim().toLowerCase() === target) || null;
}

/**
 * 纯本地元数据回写：把当前窗口实时拿到的 5h / 周额度、套餐名、403 验证状态写回 ~/.antigravity_tools/accounts/<id>.json。
 * 绝不触碰 token / device_profile / custom_label 字段。
 */
export function syncLiveQuotaToStore({
  dataDir,
  email,
  tierId = '',
  tierName = '',
  pools = null,
  validationRequired = undefined,
  validationUrl = '',
  nowMs = Date.now(),
} = {}) {
  const cleanEmail = String(email || '').trim();
  if (!dataDir || !cleanEmail) {
    return { synced: false, reason: 'missing_email' };
  }
  const { index } = readAccountsIndex(dataDir);
  const entry = findAccountEntryByEmail(index, cleanEmail);
  if (!entry?.id) {
    return { synced: false, reason: 'not_in_store' };
  }

  const accFile = resolveAccountFilePath(dataDir, entry.id);
  if (!fs.existsSync(accFile)) {
    return { synced: false, reason: 'account_file_missing' };
  }

  const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  const nowSec = Math.floor(nowMs / 1000);
  const prevUpdated = Number(accObj?.quota?.last_updated || 0);
  const merged = mergePoolsIntoQuota(accObj.quota, pools, { tierId, tierName, nowSec });

  let validationChanged = false;
  if (typeof validationRequired === 'boolean') {
    if (Boolean(accObj.validation_blocked) !== validationRequired) {
      accObj.validation_blocked = validationRequired;
      validationChanged = true;
    }
    if (validationRequired && validationUrl && typeof validationUrl === 'string') {
      if (accObj.validation_url !== validationUrl) {
        accObj.validation_url = validationUrl;
        validationChanged = true;
      }
      if (!accObj.validation_blocked_reason) {
        accObj.validation_blocked_reason = 'Verify your account to continue.';
        validationChanged = true;
      }
    } else if (!validationRequired && (accObj.validation_url || accObj.validation_blocked_reason)) {
      delete accObj.validation_url;
      delete accObj.validation_blocked_reason;
      delete accObj.validation_blocked_until;
      validationChanged = true;
    }
  }

  // 如果额度数值未变化且距离上次写入不到 60 秒且验证状态没变，避免无意义磁盘刷写
  const staleAgeSec = nowSec - prevUpdated;
  const shouldWrite = merged.changed || validationChanged || (merged.hasAnyPool && staleAgeSec >= 60);
  if (!shouldWrite) {
    return { synced: true, accountId: entry.id, changed: false };
  }

  accObj.quota = merged.quota;
  accObj.last_used = Math.max(Number(accObj.last_used || 0), nowSec);
  writeJsonAtomic(accFile, accObj);
  return {
    synced: true,
    accountId: entry.id,
    changed: Boolean(merged.changed || validationChanged || merged.hasAnyPool),
  };
}

// Antigravity 2.42.0 起桌面端改用 gemini:antigravity-unified（unified:true）存放登录凭据；
// 旧版读写 gemini:antigravity。两者同时读取，按「路由标记 + 有效 + 最近写入」择优。
// Windows 通用凭据底层读写已收口至 ./token-vault.mjs（由上方统一导入并 re-export）。

function normalizeCredential(entry) {
  const parsed = entry?.data;
  const tok = parsed?.token && typeof parsed.token === 'object' ? parsed.token : null;
  const accessToken = typeof tok?.access_token === 'string' ? tok.access_token.trim() : '';
  const refreshToken = typeof tok?.refresh_token === 'string' ? tok.refresh_token.trim() : '';
  const metaEmail = typeof parsed?.id_token_email === 'string' ? parsed.id_token_email.trim() : '';
  const idToken = typeof parsed?.id_token === 'string' && parsed.id_token.trim() ? parsed.id_token.trim() : null;
  let email = metaEmail;
  if (idToken) {
    const jwtEmail = getVerifiedJwtEmail(idToken);
    // 防止 id_token 与 id_token_email 错配的拼装凭据
    if (jwtEmail && metaEmail && jwtEmail.toLowerCase() !== metaEmail.toLowerCase()) {
      return null;
    }
    if (jwtEmail) email = jwtEmail;
  }
  if (!accessToken || !refreshToken || !email) return null;
  const scope = typeof tok?.scope === 'string' && tok.scope.trim() ? tok.scope.trim() : null;
  const unifiedFlag = parsed?.unified === true;
  const idClient = idToken ? getIdTokenClientId(idToken) : '';
  const isUnified = Boolean(
    (unifiedFlag && idClient !== PERSONAL_OAUTH_CLIENT_ID) ||
    idClient === CLOUD_OAUTH_CLIENT_ID ||
    scopeHasFlexibleApi(scope) ||
    (entry.target === UNIFIED_CREDENTIAL_TARGET && idClient !== PERSONAL_OAUTH_CLIENT_ID)
  );
  const expiryMs = typeof tok?.expiry === 'string' ? Date.parse(tok.expiry) : NaN;
  return {
    email,
    accessToken,
    refreshToken,
    tokenType: typeof tok?.token_type === 'string' && tok.token_type.trim() ? tok.token_type.trim() : 'Bearer',
    expiryTimestamp: Number.isFinite(expiryMs) ? Math.floor(expiryMs / 1000) : Math.floor(Date.now() / 1000) + 3500,
    lastWrittenMs: Number(entry.lastWrittenMs) || Date.now(),
    authMethod: typeof parsed?.auth_method === 'string' ? parsed.auth_method : 'consumer',
    idToken,
    scope,
    unified: unifiedFlag,
    authChannel: isUnified ? 'unified' : 'personal',
    source: entry.target,
  };
}

export function resolveDesktopStorageRoute(geminiDir = path.join(os.homedir(), '.gemini'), nowMs = Date.now()) {
  const markerPath = path.join(geminiDir, UNIFIED_SESSION_MARKER);
  const timeoutPath = path.join(geminiDir, KEYRING_TIMEOUT_MARKER);
  let unified = false;
  try {
    unified = fs.existsSync(markerPath) && fs.statSync(markerPath).isFile();
  } catch {}
  let fileOnly = false;
  try {
    if (fs.existsSync(timeoutPath)) {
      const st = fs.statSync(timeoutPath);
      fileOnly = nowMs - st.mtimeMs < KEYRING_TIMEOUT_WINDOW_MS;
    }
  } catch {}
  return { unified, fileOnly, markerPath, timeoutPath };
}

/**
 * 从多条凭据中挑出 Antigravity 当前真正使用的那条：
 * - 若 ~/.gemini/antigravity-unified-session 存在且 unified 凭据有效，优先选取 unified（匹配 2.42+ 路由规则）；
 * - 否则必须含邮箱+双令牌，取最近写入者（同刻优先 unified）。
 */
export function pickActiveAntigravityCredential(entries, { unifiedMarkerExists = false } = {}) {
  const normalized = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const c = normalizeCredential(e);
    if (c) normalized.push(c);
  }
  if (!normalized.length) return null;
  if (unifiedMarkerExists) {
    const u = normalized.find((c) => c.source === UNIFIED_CREDENTIAL_TARGET);
    if (u) return u;
  }
  let best = null;
  for (const c of normalized) {
    if (
      !best ||
      c.lastWrittenMs > best.lastWrittenMs ||
      (c.lastWrittenMs === best.lastWrittenMs && c.source === UNIFIED_CREDENTIAL_TARGET)
    ) {
      best = c;
    }
  }
  return best;
}

/**
 * 读取 Antigravity 当前登录凭据（兼容 2.42+ 的 unified 与旧版 legacy，遵循路由标记）。读不到返回 null。
 */
export async function readWindowsAntigravityCredential({
  execFn = execFileAsync,
  platform = process.platform,
  geminiDir = path.join(os.homedir(), '.gemini'),
  timeoutMs = 8000,
} = {}) {
  if (platform !== 'win32') return null;
  let entries;
  try {
    entries = await readWindowsCredentialsRaw({ execFn, platform, timeoutMs });
  } catch {
    return null;
  }
  const route = resolveDesktopStorageRoute(geminiDir);
  return pickActiveAntigravityCredential(entries, { unifiedMarkerExists: route.unified });
}

/**
 * 构造与 Antigravity 2.42+ 自身写入格式一致的 unified 凭据 JSON。
 */
export function buildUnifiedCredentialBlob({ email, accessToken, refreshToken, tokenType = 'Bearer', expiryIso, authMethod = 'consumer', writerId = '' }) {
  if (!email || !accessToken || !refreshToken || !expiryIso) {
    throw new Error('构造 unified 凭据缺少邮箱、令牌或过期时间');
  }
  return {
    token: {
      access_token: accessToken,
      token_type: tokenType || 'Bearer',
      refresh_token: refreshToken,
      expiry: expiryIso,
    },
    auth_method: authMethod || 'consumer',
    unified: true,
    id_token_email: email,
    writer_id: writerId || '',
  };
}

export function buildPersonalCredentialBlob({ email, accessToken, refreshToken, tokenType = 'Bearer', expiryIso, authMethod = 'consumer', idToken = null }) {
  if (!email || !accessToken || !refreshToken || !expiryIso) {
    throw new Error('构造凭据缺少邮箱、令牌或过期时间');
  }
  const obj = {
    token: {
      access_token: accessToken,
      token_type: tokenType || 'Bearer',
      refresh_token: refreshToken,
      expiry: expiryIso,
    },
    auth_method: authMethod || 'consumer',
    id_token_email: email,
  };
  if (idToken) obj.id_token = idToken;
  return obj;
}

export { UNIFIED_SESSION_MARKER };

function readOptionalFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function replaceFileIfMatches(filePath, expectedOld, nextContent) {
  const current = readOptionalFile(filePath);
  if (current !== expectedOld) return false;
  if (nextContent === null) {
    try { fs.unlinkSync(filePath); } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
    return true;
  }
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, nextContent, 'utf8');
  fs.renameSync(tmp, filePath);
  return true;
}

/**
 * 借鉴 Cockpit v1.6.4 的双通道路由原子切号：
 * - 严格区分 unified（884354919052，存 gemini:antigravity-unified + unified:true + 建 antigravity-unified-session 标记）
 *   与 personal（1071006060591，存 gemini:antigravity + 无 unified:true + 移除 antigravity-unified-session 标记，绝不覆盖 unified 槽位）；
 * - 同步清理 %APPDATA%\Antigravity\credential-user-scope，同步 ~/.gemini/antigravity-cli/*（如存在）与 fallback/mirror 文件；
 * - 写入前检查 2560 字节 Windows 上限，写后回读校验邮箱与 refresh_token；
 * - 任何失败按逆序回滚，且回滚前比对当前值，绝不覆盖用户在切号瞬间完成的外部手动登录。
 */
export async function applyAccountCredentialsRouted({
  dataDir,
  accountId,
  authChannel = '',
  tokenVault = null,
  prefetchedBefore = null,
  prefetchedToken = null,
  geminiDir = path.join(os.homedir(), '.gemini'),
  appDataDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming', 'Antigravity'),
  readRawFn = null,
  writeFn = null,
  writeAndVerifyFn = null,
  nowMs = Date.now(),
} = {}) {
  const hasCustomWrite = Boolean(writeFn);
  const doReadRaw = readRawFn || ((opts) => readWindowsCredentialsRaw(opts));
  const doWrite = writeFn || ((opts) => writeWindowsCredential(opts));
  const doWriteVerify = writeAndVerifyFn || (hasCustomWrite ? null : ((opts) => writeAndVerifyWindowsCredential(opts)));
  const accFile = resolveAccountFilePath(dataDir, accountId);
  const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  const vault = tokenVault || createWinCredTokenVault();
  const fileTok = prefetchedToken
    ? { ...(accObj?.token && typeof accObj.token === 'object' ? accObj.token : {}), ...prefetchedToken }
    : await resolveAccountToken(accObj, accountId, vault);
  const email = String(accObj?.email || fileTok?.email || '').trim();
  if (!email) throw new Error('目标账号文件缺少邮箱');

  const accessToken = String(fileTok.access_token || '').trim();
  const refreshToken = String(fileTok.refresh_token || '').trim();
  if (!accessToken || !refreshToken) {
    throw new Error('目标账号缺少可用令牌，请先刷新该账号或重新通过「添加账号」授权');
  }

  const channel = (authChannel === 'unified' || authChannel === 'personal')
    ? authChannel
    : inferAuthChannelFromToken(fileTok);
  if (channel !== 'unified' && channel !== 'personal') {
    throw new Error('无法确认该账号的授权通道类型，请先单独刷新一次后再切换');
  }

  const tokenType = String(fileTok.token_type || 'Bearer').trim() || 'Bearer';
  const expSec = Number(fileTok.expiry_timestamp || 0);
  const expiryIso = new Date(expSec > 0 ? expSec * 1000 : nowMs - 60000).toISOString();

  const before = Array.isArray(prefetchedBefore) ? prefetchedBefore : await doReadRaw({});
  const prevUnified = before.find((e) => e.target === UNIFIED_CREDENTIAL_TARGET);
  const prevLegacy = before.find((e) => e.target === LEGACY_CREDENTIAL_TARGET);
  const isUnified = channel === 'unified';

  if (isUnified && prevUnified?.data?.auth_method && prevUnified.data.auth_method !== 'consumer') {
    throw new Error('当前系统统一凭据不是 consumer 登录类型，已拒绝覆盖');
  }

  const targetName = isUnified ? UNIFIED_CREDENTIAL_TARGET : LEGACY_CREDENTIAL_TARGET;
  const targetUser = isUnified ? UNIFIED_CREDENTIAL_USER : LEGACY_CREDENTIAL_USER;
  const prevTargetData = isUnified ? prevUnified?.data : prevLegacy?.data;
  const nextCredData = isUnified
    ? buildUnifiedCredentialBlob({
        email,
        accessToken,
        refreshToken,
        tokenType,
        expiryIso,
        authMethod: prevUnified?.data?.auth_method || 'consumer',
        writerId: prevUnified?.data?.writer_id || '',
      })
    : buildPersonalCredentialBlob({
        email,
        accessToken,
        refreshToken,
        tokenType,
        expiryIso,
        authMethod: 'consumer',
        idToken: typeof fileTok.id_token === 'string' && fileTok.id_token.trim() ? fileTok.id_token.trim() : null,
      });

  const payloadStr = JSON.stringify(nextCredData);
  const payloadBytes = Buffer.byteLength(payloadStr, 'utf8');
  if (payloadBytes > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
    throw new Error(`凭据体积超出 Windows 管理器上限（${payloadBytes} > ${CRED_MAX_CREDENTIAL_BLOB_SIZE} 字节）`);
  }

  const route = resolveDesktopStorageRoute(geminiDir, nowMs);
  const scopePath = path.join(appDataDir, 'credential-user-scope');
  const cliDir = path.join(geminiDir, 'antigravity-cli');
  const fileChanges = [];

  // 1) 路由标记文件（有则走 unified 槽位，无则走 legacy 槽位）
  if (isUnified) {
    fileChanges.push([route.markerPath, '']);
  } else if (fs.existsSync(route.markerPath)) {
    fileChanges.push([route.markerPath, null]);
  }

  // 2) 清理旧账号的 credential-user-scope
  if (fs.existsSync(scopePath)) {
    fileChanges.push([scopePath, null]);
  }

  // 3) 同步 CLI 会话（仅当目录已初始化）
  if (fs.existsSync(cliDir) && fs.statSync(cliDir).isDirectory()) {
    if (isUnified) {
      fileChanges.push([path.join(cliDir, CLI_UNIFIED_TOKEN_FILE), payloadStr]);
      fileChanges.push([path.join(cliDir, CLI_UNIFIED_SESSION_FILE), '']);
    } else {
      fileChanges.push([path.join(cliDir, CLI_TOKEN_FILE), payloadStr]);
      const cliUnifiedFlag = path.join(cliDir, CLI_UNIFIED_SESSION_FILE);
      if (fs.existsSync(cliUnifiedFlag)) fileChanges.push([cliUnifiedFlag, null]);
    }
  }

  // 4) 仅在已有镜像文件或处于 file-only 超时回退窗口时同步 standalone 文件
  const mirrorPath = path.join(geminiDir, isUnified ? DESKTOP_UNIFIED_FILE : DESKTOP_FALLBACK_FILE);
  if (route.fileOnly || fs.existsSync(mirrorPath)) {
    fileChanges.push([mirrorPath, payloadStr]);
  }

  const applied = [];
  let credWritten = false;
  try {
    for (const [fp, nextContent] of fileChanges) {
      const oldContent = readOptionalFile(fp);
      if (oldContent === nextContent) continue;
      if (!replaceFileIfMatches(fp, oldContent, nextContent)) {
        throw new Error('检测到切换期间文件被其他进程修改，已中止切号');
      }
      applied.push([fp, oldContent, nextContent]);
    }

    let back = null;
    if (doWriteVerify) {
      const verified = await doWriteVerify({ target: targetName, user: targetUser, data: nextCredData });
      credWritten = true;
      back = verified?.data || null;
    } else {
      await doWrite({ target: targetName, user: targetUser, data: nextCredData });
      credWritten = true;
      const after = await doReadRaw({ targets: [targetName] });
      back = after.find((e) => e.target === targetName)?.data;
    }
    const okEmail = String(back?.id_token_email || '').toLowerCase() === email.toLowerCase();
    const okRt = back?.token?.refresh_token === refreshToken;
    const okUnified = isUnified ? back?.unified === true : back?.unified !== true;
    if (!okEmail || !okRt || !okUnified) {
      throw new Error('系统凭据写入后回读校验不一致');
    }
  } catch (err) {
    // 若已写入凭据但回读异常，仅在当前值仍等于我们写入的内容时才回滚（绝不覆盖外部新登录）
    if (credWritten && prevTargetData) {
      try {
        const latest = (await doReadRaw({ targets: [targetName] })).find((e) => e.target === targetName)?.data;
        if (latest && JSON.stringify(latest) === payloadStr) {
          await doWrite({ target: targetName, user: targetUser, data: prevTargetData });
        }
      } catch {}
    }
    for (const [fp, oldContent, nextContent] of applied.reverse()) {
      try {
        replaceFileIfMatches(fp, nextContent, oldContent);
      } catch {}
    }
    throw err;
  }

  // 成功后更新 accounts.json 的 current_account_id
  try {
    const { indexFile, index } = readAccountsIndex(dataDir);
    index.current_account_id = accountId;
    writeJsonAtomic(indexFile, index);
  } catch {}

  return {
    ok: true,
    email,
    authChannel: channel,
    target: targetName,
    keptWriterId: Boolean(isUnified && prevUnified?.data?.writer_id),
    touchedFiles: applied.length,
  };
}


/**
 * 将当前 Antigravity 已登录账号（来自 Windows 凭据管理器 gemini:antigravity-unified / gemini:antigravity 中最近写入者）安全同步/入库至 ~/.antigravity_tools：
 * - 若该邮箱尚未入库（例如直接在 Antigravity 网页登录的新号）：自动新建 agy-switch 兼容账号文件并写入 accounts.json；
 * - 若该邮箱已在库内且系统凭据更新过（例如刚完成网页安全核验或重登）：同步更新最新令牌，并合并最新实时额度；
 * - 严格核验 email 一致性，防止张冠李戴；返回值绝不包含任何令牌明文。
 */
export async function syncLiveAccountFromKeyring({
  dataDir,
  email = '',
  name = '',
  tierId = '',
  tierName = '',
  pools = null,
  validationRequired = undefined,
  validationUrl = '',
  suppressedEmails = null,
  tokenVault = null,
  prefetchedCred = undefined,
  prefetchedVaultTokens = null,
  readCredentialFn = readWindowsAntigravityCredential,
  nowMs = Date.now(),
} = {}) {
  if (!dataDir) return { ok: false, action: 'noop', reason: 'missing_data_dir' };
  const vault = tokenVault || createWinCredTokenVault();

  const cred = prefetchedCred !== undefined ? prefetchedCred : await readCredentialFn();
  if (!cred || !cred.email || !cred.refreshToken || !cred.accessToken) {
    return { ok: false, action: 'noop', reason: 'no_keyring_credential' };
  }

  const expectedLow = String(email || '').trim().toLowerCase();
  const credEmailLow = cred.email.trim().toLowerCase();
  if (expectedLow && expectedLow !== credEmailLow) {
    // 严格校验实时邮箱与凭据邮箱一致，防止切换过渡态错配
    return { ok: false, action: 'noop', reason: 'email_mismatch' };
  }

  const finalEmail = cred.email.trim();
  const cleanName = String(name || '').trim() || null;
  const nowSec = Math.floor(nowMs / 1000);
  const { indexFile, index } = readAccountsIndex(dataDir);
  const existingEntry = findAccountEntryByEmail(index, finalEmail);

  // 情况 1：新账号（未在 ~/.antigravity_tools 中）——令牌直入系统凭据管理器，JSON 仅存展示元数据
  if (!existingEntry) {
    if (suppressedEmails && suppressedEmails.has(credEmailLow)) {
      return { ok: false, action: 'suppressed', email: finalEmail };
    }

    const newId = crypto.randomUUID();
    const accFile = resolveAccountFilePath(dataDir, newId);
    const merged = mergePoolsIntoQuota(null, pools, { tierId, tierName, nowSec });
    const fullToken = {
      access_token: cred.accessToken,
      refresh_token: cred.refreshToken,
      expires_in: Math.max(0, Number(cred.expiryTimestamp || nowSec + 3599) - nowSec) || 3599,
      expiry_timestamp: Number(cred.expiryTimestamp || nowSec + 3599),
      token_type: cred.tokenType || 'Bearer',
      email: finalEmail,
      project_id: null,
      oauth_client_key: cred.authChannel === 'unified' ? UNIFIED_OAUTH_CLIENT_KEY : null,
      granted_scopes: cred.authChannel === 'unified' ? (cred.scope || FLEXIBLE_API_SCOPE) : (cred.scope || null),
      is_gcp_tos: false,
      id_token: cred.authChannel === 'unified' ? null : (cred.idToken || null),
    };
    await vault.save(newId, fullToken, finalEmail);

    const accObj = {
      id: newId,
      email: finalEmail,
      name: cleanName,
      token: stripTokenSecretsForFile(fullToken, newId, finalEmail),
      quota: merged.hasAnyPool || merged.quota.subscription_tier ? merged.quota : null,
      disabled: false,
      validation_blocked: Boolean(validationRequired),
      ...(validationRequired && validationUrl
        ? { validation_url: validationUrl, validation_blocked_reason: 'Verify your account to continue.' }
        : {}),
      created_at: nowSec,
      last_used: nowSec,
    };

    writeJsonAtomic(accFile, accObj);

    index.accounts.push({
      id: newId,
      email: finalEmail,
      name: cleanName,
      disabled: false,
      created_at: nowSec,
      last_used: nowSec,
    });
    if (!index.current_account_id) {
      index.current_account_id = newId;
    }
    writeJsonAtomic(indexFile, index);

    return { ok: true, action: 'imported', accountId: newId, email: finalEmail, changed: true };
  }

  // 情况 2：已入库账号，检查凭据是否比本地保险库更新 + 顺带合并实时额度
  const accFile = resolveAccountFilePath(dataDir, existingEntry.id);
  if (!fs.existsSync(accFile)) {
    return { ok: false, action: 'noop', reason: 'account_file_missing' };
  }

  const stat = fs.statSync(accFile);
  const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  const cachedVaultTok = prefetchedVaultTokens instanceof Map ? prefetchedVaultTokens.get(existingEntry.id) : null;
  const prevTok = cachedVaultTok
    ? { ...(accObj?.token && typeof accObj.token === 'object' ? accObj.token : {}), ...cachedVaultTok }
    : await resolveAccountToken(accObj, existingEntry.id, vault);
  const tokenDifferent =
    prevTok.refresh_token !== cred.refreshToken ||
    prevTok.access_token !== cred.accessToken;
  const keyringIsNewer =
    Number(cred.lastWrittenMs || 0) > stat.mtimeMs + 1500 ||
    Number(cred.expiryTimestamp || 0) > Number(prevTok.expiry_timestamp || 0) + 30 ||
    !prevTok.refresh_token;

  let tokenUpdated = false;
  if (tokenDifferent && keyringIsNewer) {
    const refreshChanged = prevTok.refresh_token !== cred.refreshToken;
    const isUnifiedCred = cred.authChannel === 'unified';
    const nextToken = {
      ...prevTok,
      access_token: cred.accessToken,
      refresh_token: cred.refreshToken,
      token_type: cred.tokenType || prevTok.token_type || 'Bearer',
      expiry_timestamp: Number(cred.expiryTimestamp || nowSec + 3599),
      expires_in: Math.max(0, Number(cred.expiryTimestamp || nowSec + 3599) - nowSec) || 3599,
      email: finalEmail,
      // 同步真实授权通道并清理过期旧版 id_token，防止后续误判通道导致 unauthorized_client
      oauth_client_key: isUnifiedCred
        ? UNIFIED_OAUTH_CLIENT_KEY
        : (refreshChanged ? null : (prevTok.oauth_client_key ?? null)),
      granted_scopes: isUnifiedCred
        ? (cred.scope || FLEXIBLE_API_SCOPE)
        : (refreshChanged ? (cred.scope || null) : (prevTok.granted_scopes ?? null)),
      id_token: isUnifiedCred
        ? (getIdTokenClientId(cred.idToken) === PERSONAL_OAUTH_CLIENT_ID ? null : (cred.idToken || null))
        : (refreshChanged ? (cred.idToken || null) : (cred.idToken || prevTok.id_token || null)),
    };
    await vault.save(existingEntry.id, nextToken, finalEmail);
    accObj.token = stripTokenSecretsForFile(nextToken, existingEntry.id, finalEmail);
    tokenUpdated = true;
  }

  if (cleanName && !accObj.name) {
    accObj.name = cleanName;
  }

  const merged = mergePoolsIntoQuota(accObj.quota, pools, { tierId, tierName, nowSec });
  let validationChanged = false;
  if (typeof validationRequired === 'boolean') {
    if (Boolean(accObj.validation_blocked) !== validationRequired) {
      accObj.validation_blocked = validationRequired;
      validationChanged = true;
    }
    if (validationRequired && validationUrl) {
      if (accObj.validation_url !== validationUrl) {
        accObj.validation_url = validationUrl;
        validationChanged = true;
      }
      if (!accObj.validation_blocked_reason) {
        accObj.validation_blocked_reason = 'Verify your account to continue.';
        validationChanged = true;
      }
    } else if (!validationRequired && (accObj.validation_url || accObj.validation_blocked_reason)) {
      delete accObj.validation_url;
      delete accObj.validation_blocked_reason;
      delete accObj.validation_blocked_until;
      validationChanged = true;
    }
  }

  if (!tokenUpdated && !merged.changed && !validationChanged && !merged.hasAnyPool) {
    return { ok: true, action: 'noop', accountId: existingEntry.id, email: finalEmail, changed: false };
  }

  if (merged.hasAnyPool || merged.changed) {
    accObj.quota = merged.quota;
  }
  accObj.last_used = Math.max(Number(accObj.last_used || 0), nowSec);
  writeJsonAtomic(accFile, accObj);

  return {
    ok: true,
    action: tokenUpdated ? 'updated_token' : 'updated_quota',
    accountId: existingEntry.id,
    email: finalEmail,
    changed: true,
  };
}