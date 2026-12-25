import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TIER_CACHE_FILENAME,
  TierCacheStore,
  classifyPlanTier,
  probeLoadCodeAssistTier,
} from './tier-resolver.mjs';
import {
  deleteLocalAccount,
  listLocalAccounts,
  loadSuppressedEmails,
  reorderLocalAccounts,
  saveSuppressedEmails,
  updateLocalAccountLabel,
} from './account-store.mjs';
import {
  AgyLoginAuthManager,
  fetchAccountQuotaViaAgy,
  importRefreshTokenViaAgy,
  inferAuthChannelFromToken,
  openExternalUrl,
  probeAgyCliInfo,
  redactAgySecrets,
} from './agy-cli.mjs';
import {
  applyAccountCredentialsRouted,
  pickActiveAntigravityCredential,
  readWindowsAntigravityCredential,
  resolveDesktopStorageRoute,
  syncLiveAccountFromKeyring,
  syncLiveQuotaToStore,
} from './live-sync.mjs';
import {
  appendSwitchLog,
  buildHotReloadStatusPath,
  buildSwitchLogPath,
  countAntigravityMainWindows,
  dispatchDetachedRestart,
  readHotReloadStatus,
} from './detached-switch.mjs';
import {
  ACCOUNT_VAULT_TARGET_PREFIX,
  LEGACY_CREDENTIAL_TARGET,
  UNIFIED_CREDENTIAL_TARGET,
  buildAccountVaultTarget,
  createWinCredTokenVault,
  hasPlaintextSecrets,
  migratePlaintextAccountsToVault,
  readSwitchBatchSnapshot,
  resolveAccountFilePath,
  resolveAccountToken,
} from './token-vault.mjs';

export { classifyPlanTier };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, '..');

export function resolveDataDir(env = process.env) {
  const custom = String(env?.AGY_QUOTA_PILL_DATA_DIR || env?.ABV_DATA_DIR || '').trim();
  if (custom) return custom;
  return path.join(os.homedir(), '.antigravity_tools');
}

function normalizePoolKind(group) {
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

function summarizePoolNote(rawDesc = '') {
  const txt = String(rawDesc || '').trim();
  if (!txt) return '';
  if (/^models within this group:/i.test(txt)) return '';
  if (/not included in base quota|billed pay-as-you-go/i.test(txt)) {
    return '基础配额不含第三方模型（需管理员开启按量付费）';
  }
  if (/draws from your.*quota|shared quota|managed by your administrator/i.test(txt)) {
    return '团队配额（由管理员管控，不按个人 5h/周重置）';
  }
  return txt.slice(0, 120);
}

function normalizeBucket(b) {
  if (!b || typeof b !== 'object') return null;
  const known = b.remaining_fraction_known !== false;
  const raw = Number(b.remaining_fraction ?? b.remainingFraction);
  const fraction = known && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
  const resetTime = typeof (b.reset_time ?? b.resetTime) === 'string' ? (b.reset_time ?? b.resetTime) : '';
  return {
    bucketId: String(b.bucket_id || b.bucketId || ''),
    window: String(b.window || ''),
    fraction,
    percentage: fraction === null ? null : Math.round(fraction * 100),
    resetTime: resetTime || null,
  };
}

function extractPools(quota) {
  const pools = {
    gemini: { displayName: 'Gemini', fiveHour: null, weekly: null, note: '' },
    claude: { displayName: 'Claude', fiveHour: null, weekly: null, note: '' },
  };
  const groups = Array.isArray(quota?.quota_groups) ? quota.quota_groups : [];
  for (const g of groups) {
    const kind = normalizePoolKind(g);
    if (kind !== 'gemini' && kind !== 'claude') continue;
    const note = summarizePoolNote(g?.description);
    if (note && !pools[kind].note) pools[kind].note = note;
    const buckets = Array.isArray(g.buckets) ? g.buckets : [];
    for (const rawB of buckets) {
      const b = normalizeBucket(rawB);
      if (!b) continue;
      const win = b.window.toLowerCase();
      if (win === '5h' || /5h|5_hour|five/.test(b.bucketId.toLowerCase())) {
        pools[kind].fiveHour = b;
      } else if (win === 'weekly' || /week|7d/.test(b.bucketId.toLowerCase())) {
        pools[kind].weekly = b;
      }
    }
  }
  return pools;
}

function extractPoolNotesFromGroups(groups) {
  const notes = { gemini: '', claude: '' };
  if (!Array.isArray(groups)) return notes;
  for (const g of groups) {
    const kind = normalizePoolKind(g);
    if (kind !== 'gemini' && kind !== 'claude') continue;
    const note = summarizePoolNote(g?.description);
    if (note && !notes[kind]) notes[kind] = note;
  }
  return notes;
}

export function normalizeAccountEntry(raw, cachedTierId = '', authChannel = '', groupNotes = null) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const email = String(raw.email || '').trim();
  if (!id || !email) return null;
  const quota = raw.quota && typeof raw.quota === 'object' ? raw.quota : {};
  const tier = classifyPlanTier(quota.subscription_tier, raw.custom_label, cachedTierId);
  const pools = extractPools(quota);
  if (groupNotes && typeof groupNotes === 'object') {
    if (!pools.gemini.note && groupNotes.gemini) pools.gemini.note = groupNotes.gemini;
    if (!pools.claude.note && groupNotes.claude) pools.claude.note = groupNotes.claude;
  }

  const rawValUrl = typeof raw.validation_url === 'string' ? raw.validation_url.trim() : '';
  const validationUrl = rawValUrl.startsWith('https://accounts.google.com/') ? rawValUrl : '';
  const cleanChannel = (authChannel === 'unified' || authChannel === 'personal') ? authChannel : 'unknown';
  return {
    id,
    email,
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    customLabel: typeof raw.custom_label === 'string' ? raw.custom_label.trim() : '',
    tier,
    authChannel: cleanChannel,
    disabled: Boolean(raw.disabled),
    validationBlocked: Boolean(raw.validation_blocked),
    validationBlockedReason: typeof raw.validation_blocked_reason === 'string' ? raw.validation_blocked_reason.trim() : '',
    validationUrl,
    isForbidden: Boolean(quota.is_forbidden),
    isCurrent: Boolean(raw.is_current),
    lastUpdated: Number.isFinite(Number(quota.last_updated)) ? Number(quota.last_updated) : null,
    pools,
  };
}

export class AgySwitchBridge {
  constructor({
    pluginRoot = DEFAULT_PLUGIN_ROOT,
    dataDir = null,
    tierCachePath = null,
    fetchFn = null,
    readCredentialFn = null,
    dispatchRestartFn = null,
    applyCredentialsFn = null,
    countMainWindowsFn = null,
    readBatchSnapshotFn = null,
    probeAgyCliFn = null,
    fetchQuotaAgyFn = null,
    importTokenAgyFn = null,
    agyAuthManager = null,
    tokenVault = null,
    platform = process.platform,
    env = process.env,
  } = {}) {
    this.pluginRoot = pluginRoot;
    this.platform = platform;
    this._envBase = env || process.env;
    this.dataDir = dataDir || resolveDataDir(this._envBase);
    this.switchLogPath = buildSwitchLogPath(pluginRoot);
    this.hotReloadStatusPath = buildHotReloadStatusPath(pluginRoot);
    this.tierCache = new TierCacheStore({
      cachePath: tierCachePath || path.join(pluginRoot, TIER_CACHE_FILENAME),
    });
    this.tokenVault = tokenVault || createWinCredTokenVault({ platform: this.platform });
    this._hasCustomSwitchDeps = Boolean(readCredentialFn || applyCredentialsFn || countMainWindowsFn || readBatchSnapshotFn);
    this._fetch = fetchFn || globalThis.fetch;
    this._readCredential = readCredentialFn || (() => readWindowsAntigravityCredential({ platform: this.platform }));
    this._dispatchRestart = dispatchRestartFn || ((opts) => dispatchDetachedRestart({ ...opts, platform: this.platform }));
    this._applyCredentials = applyCredentialsFn || ((opts) => applyAccountCredentialsRouted({
      ...opts,
      dataDir: this.dataDir,
      tokenVault: this.tokenVault,
    }));
    this._countMainWindows = countMainWindowsFn || ((opts) => countAntigravityMainWindows({ ...opts, platform: this.platform }));
    this._readBatchSnapshot = readBatchSnapshotFn || ((opts) => readSwitchBatchSnapshot({ ...opts, platform: this.platform }));
    this._probeAgyCli = probeAgyCliFn || (() => probeAgyCliInfo({ env: this._envBase, platform: this.platform }));
    this._fetchQuotaAgy = fetchQuotaAgyFn || ((opts) => fetchAccountQuotaViaAgy({
      ...opts,
      tokenVault: this.tokenVault,
      env: this._envBase,
    }));
    this._importTokenAgy = importTokenAgyFn || ((opts) => importRefreshTokenViaAgy({
      ...opts,
      tokenVault: this.tokenVault,
      env: this._envBase,
    }));
    this._lastAgyCliInfo = null;
    this._refreshInFlight = null;
    this._switchInFlight = false;
    this._migrationInFlight = null;
    this._knownAccountIds = new Set();
    this._knownAccountsByEmail = new Map();
    this._suppressedAutoImportEmails = this._loadSuppressedEmailsSafe();
    this._lastKeyringSyncAtByEmail = new Map();
    this._lastValidationStateByEmail = new Map();
    this.agyAuth = agyAuthManager || new AgyLoginAuthManager({
      dataDir: this.dataDir,
      env: this._envBase,
      probeCliFn: this._probeAgyCli,
      tokenVault: this.tokenVault,
      onCompleted: async ({ email }) => {
        if (email) this._unsuppressEmail(email);
        try {
          const latest = await this.listAccountsCached();
          const match = (latest.accounts || []).find(
            (a) => a.email && email && a.email.toLowerCase() === email.toLowerCase()
          );
          if (match) {
            await this._probeUltraTiersAfterRefresh(latest.accounts, match.id);
          }
        } catch (err) {
          appendSwitchLog(this.switchLogPath, `Post-login tier probe skipped: ${err?.message || err}`);
        }
      },
    });
  }

  _loadSuppressedEmailsSafe() {
    try {
      return loadSuppressedEmails(this.dataDir);
    } catch (err) {
      appendSwitchLog(this.switchLogPath, `WARN: Failed to load suppressed emails file: ${err?.message || err}`);
      return new Set();
    }
  }

  _suppressEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return;
    this._suppressedAutoImportEmails.add(clean);
    try {
      saveSuppressedEmails(this.dataDir, this._suppressedAutoImportEmails);
    } catch (err) {
      appendSwitchLog(this.switchLogPath, `WARN: Failed to persist suppressed email: ${err?.message || err}`);
    }
  }

  _unsuppressEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !this._suppressedAutoImportEmails.has(clean)) return;
    this._suppressedAutoImportEmails.delete(clean);
    try {
      saveSuppressedEmails(this.dataDir, this._suppressedAutoImportEmails);
    } catch (err) {
      appendSwitchLog(this.switchLogPath, `WARN: Failed to update suppressed email list: ${err?.message || err}`);
    }
  }

  /**
   * 幂等将残留明文账号 JSON 迁入 Windows 凭据管理器（回读校验通过后才清理 JSON）
   */
  async ensureVaultMigrated() {
    if (this._migrationInFlight) return this._migrationInFlight;
    this._migrationInFlight = (async () => {
      const res = await migratePlaintextAccountsToVault({
        dataDir: this.dataDir,
        tokenVault: this.tokenVault,
      });
      if (res.migrated.length > 0 || res.errors.length > 0) {
        appendSwitchLog(
          this.switchLogPath,
          `Vault migration: migrated=${res.migrated.length}, skipped=${res.skipped.length}, errors=${res.errors.length}`
        );
        for (const e of res.errors) {
          appendSwitchLog(this.switchLogPath, `Vault migration error (${e.id} ${e.email}): ${e.message}`);
        }
      }
      return res;
    })().finally(() => {
      this._migrationInFlight = null;
    });
    return this._migrationInFlight;
  }

  rememberLiveTier({ email, tierId, tierName = '' } = {}) {
    const saved = this.tierCache.remember({
      email,
      tierId,
      tierName,
      source: 'live-ls',
    });
    return { ok: Boolean(saved), saved };
  }

  async _readAccountAccessTokenSafe(accountId) {
    try {
      const filePath = resolveAccountFilePath(this.dataDir, accountId);
      if (!fs.existsSync(filePath)) return null;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const fullTok = await resolveAccountToken(parsed, accountId, this.tokenVault);
      const tok = typeof fullTok?.access_token === 'string' ? fullTok.access_token.trim() : '';
      return tok || null;
    } catch {
      return null;
    }
  }

  async _probeUltraTiersAfterRefresh(accounts, targetAccountId = '') {
    let resolvedCount = 0;
    for (const acc of accounts) {
      if (targetAccountId && acc.id !== targetAccountId) continue;
      if (acc.disabled || acc.isForbidden) continue;
      const isUltra = acc.tier?.id === 'ultra5x' || acc.tier?.id === 'ultra20x' || acc.tier?.unresolvedUltra;
      if (!isUltra) continue;
      // 手动备注已明确写了 5x / 20x 时，无需联网探测
      if (/\b(?:5x|20x)\b|ultra\s*[-_ ]?\s*(?:5x|20x)/i.test(acc.customLabel || '')) continue;
      // 非单号显式刷新且 24 小时内已缓存精确 tierId 时跳过，减少不必要云端请求
      if (!targetAccountId && !acc.tier?.unresolvedUltra && this.tierCache.isFresh(acc.email)) continue;

      const accessToken = await this._readAccountAccessTokenSafe(acc.id);
      if (!accessToken) continue;
      const hit = await probeLoadCodeAssistTier({
        accessToken,
        fetchFn: this._fetch,
      });
      if (hit?.tierId) {
        this.tierCache.remember({
          email: acc.email,
          tierId: hit.tierId,
          tierName: hit.tierName,
          source: 'loadCodeAssist',
        });
        resolvedCount++;
      }
    }
    return resolvedCount;
  }

  _readAccountTokenMetaSafe(accountId) {
    try {
      const filePath = resolveAccountFilePath(this.dataDir, accountId);
      if (!fs.existsSync(filePath)) return null;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const tok = parsed?.token && typeof parsed.token === 'object' ? parsed.token : {};
      return {
        hasTokenInVault: Boolean(tok.vault_target || tok.storage === 'wincred'),
        hasPlaintextSecret: hasPlaintextSecrets(tok),
        hasAccessToken: Boolean((typeof tok.access_token === 'string' && tok.access_token.trim()) || tok.vault_target || tok.storage === 'wincred'),
        hasRefreshToken: Boolean((typeof tok.refresh_token === 'string' && tok.refresh_token.trim()) || tok.vault_target || tok.storage === 'wincred'),
        expiryTimestamp: Number(tok.expiry_timestamp || 0),
        authChannel: inferAuthChannelFromToken(tok),
        groupNotes: extractPoolNotesFromGroups(parsed?.quota?.quota_groups),
      };
    } catch {
      return null;
    }
  }

  getKernelInfo() {
    return {
      binPath: '',
      source: 'native',
      engine: 'agy-cli',
      vault: this.tokenVault?.kind || 'wincred',
      exists: true,
      dataDir: this.dataDir,
      agyCli: this._lastAgyCliInfo,
    };
  }

  /**
   * 纯 Node 读取本地账号列表与配额（零外部内核进程依赖、零联网、毫秒级）
   */
  async listAccountsCached() {
    const data = listLocalAccounts({ dataDir: this.dataDir });
    if (data.warnings.length > 0) {
      for (const w of data.warnings) {
        appendSwitchLog(this.switchLogPath, `WARN: listLocalAccounts: ${w}`);
      }
    }
    const rawList = Array.isArray(data?.accounts) ? data.accounts : [];
    const accounts = rawList
      .map((raw) => {
        const cached = this.tierCache.getByEmail(raw?.email);
        const meta = this._readAccountTokenMetaSafe(raw?.id);
        return normalizeAccountEntry(raw, cached?.tierId || '', meta?.authChannel || '', meta?.groupNotes || null);
      })
      .filter(Boolean);
    this._knownAccountIds = new Set(accounts.map((a) => a.id));
    this._knownAccountsByEmail = new Map(accounts.map((a) => [a.email.toLowerCase(), a]));
    return {
      accounts,
      currentTarget: String(data?.current_target || 'app'),
      kernelSource: 'native',
      vaultStorage: this.tokenVault?.kind || 'wincred',
      agyCli: this._lastAgyCliInfo,
      fetchedAt: Date.now(),
    };
  }

  /**
   * 双向同步当前实时窗口的账号额度、档位、403 验证状态以及系统凭据（新号直入凭据保险库 / 重登自动更新）。
   */
  async syncLiveTelemetry({
    email = '',
    name = '',
    tierId = '',
    tierName = '',
    pools = null,
    validationRequired = undefined,
    validationUrl = '',
    allowKeyringImport = true,
    force = false,
    prefetchedCred = undefined,
    prefetchedVaultTokens = null,
  } = {}) {
    const cleanEmail = String(email || '').trim();
    const emailLow = cleanEmail.toLowerCase();

    if (cleanEmail && tierId) {
      this.tierCache.remember({ email: cleanEmail, tierId, tierName, source: 'live-ls' });
    }

    if (!this._knownAccountsByEmail.size) {
      try {
        await this.listAccountsCached();
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: syncLiveTelemetry preload failed: ${err?.message || err}`);
      }
    }

    const inStore = Boolean(emailLow && this._knownAccountsByEmail.has(emailLow));
    const prevVal = emailLow ? this._lastValidationStateByEmail.get(emailLow) : undefined;
    const validationRecovered = prevVal === true && validationRequired === false;
    if (emailLow && typeof validationRequired === 'boolean') {
      this._lastValidationStateByEmail.set(emailLow, validationRequired);
    }

    if (allowKeyringImport && !force && cleanEmail && !inStore && this._suppressedAutoImportEmails.has(emailLow)) {
      return { ok: true, action: 'suppressed', email: cleanEmail, changed: false };
    }

    const nowMs = Date.now();
    const lastKeyringAt = emailLow ? Number(this._lastKeyringSyncAtByEmail.get(emailLow) || 0) : 0;
    const needKeyringSync = Boolean(
      allowKeyringImport && (
        force ||
        !cleanEmail ||
        (!inStore && !this._suppressedAutoImportEmails.has(emailLow) && nowMs - lastKeyringAt >= 20000) ||
        (inStore && (validationRecovered || nowMs - lastKeyringAt >= 5 * 60 * 1000))
      )
    );

    let result = { ok: true, action: 'noop', changed: false };
    if (needKeyringSync) {
      if (emailLow) this._lastKeyringSyncAtByEmail.set(emailLow, nowMs);
      try {
        const kr = await syncLiveAccountFromKeyring({
          dataDir: this.dataDir,
          email: cleanEmail,
          name,
          tierId,
          tierName,
          pools,
          validationRequired,
          validationUrl,
          suppressedEmails: force ? null : this._suppressedAutoImportEmails,
          tokenVault: this.tokenVault,
          prefetchedCred,
          prefetchedVaultTokens,
          readCredentialFn: this._readCredential,
          nowMs,
        });
        result = kr;
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Keyring sync failed: ${redactAgySecrets(err?.message || err)}`);
      }
    }

    if ((!result.changed || result.action === 'noop') && cleanEmail && inStore) {
      try {
        const qRes = syncLiveQuotaToStore({
          dataDir: this.dataDir,
          email: cleanEmail,
          tierId,
          tierName,
          pools,
          validationRequired,
          validationUrl,
          nowMs,
        });
        if (qRes.synced && qRes.changed) {
          result = { ok: true, action: 'updated_quota', accountId: qRes.accountId, email: cleanEmail, changed: true };
        }
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Live quota writeback failed: ${err?.message || err}`);
      }
    }

    if (result.changed) {
      try {
        const latest = await this.listAccountsCached();
        return { ...result, ok: true, accounts: latest.accounts, fetchedAt: latest.fetchedAt };
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Reload after sync failed: ${err?.message || err}`);
      }
    }
    return { ...result, ok: true };
  }

  /**
   * 显式手动触发「将当前窗口已登录账号立即同步入库」（清除持久化抑制并强制同步凭据与额度）
   */
  async syncCurrentAccountNow(params = {}) {
    const emailLow = String(params?.email || '').trim().toLowerCase();
    if (emailLow) {
      this._unsuppressEmail(emailLow);
    }
    const res = await this.syncLiveTelemetry({ ...params, allowKeyringImport: true, force: true });
    if (!res.accounts) {
      const latest = await this.listAccountsCached();
      return { ...res, accounts: latest.accounts, fetchedAt: latest.fetchedAt };
    }
    return res;
  }

  /**
   * 通过官方 agy CLI 隔离通道刷新单账号或全部账号（已彻底停用 vendor/agy-switch.exe）。
   */
  async refreshAccounts(accountId = '') {
    if (this._refreshInFlight) {
      return this._refreshInFlight;
    }
    const cleanId = String(accountId || '').trim();
    if (cleanId) {
      if (!this._knownAccountIds.size) {
        await this.listAccountsCached();
      }
      if (!this._knownAccountIds.has(cleanId)) {
        throw new Error('未找到指定账号，请先重新加载账号列表');
      }
    }

    this._refreshInFlight = (async () => {
      const cliInfo = await this._probeAgyCli().catch(() => null);
      if (cliInfo) this._lastAgyCliInfo = cliInfo;
      if (!cliInfo?.quotaReady) {
        throw new Error('未检测到可用官方 agy CLI（需 v1.5.22+）；请先安装或执行 agy update 升级后再刷新额度');
      }

      const curList = await this.listAccountsCached();
      const targets = cleanId
        ? curList.accounts.filter((a) => a.id === cleanId)
        : curList.accounts.filter((a) => !a.disabled);
      let refreshErrors = [];

      if (cleanId) {
        await this._fetchQuotaAgy({ dataDir: this.dataDir, accountId: cleanId, agyBin: cliInfo.binPath });
      } else {
        const settled = await Promise.all(
          targets.map(async (acc) => {
            try {
              await this._fetchQuotaAgy({ dataDir: this.dataDir, accountId: acc.id, agyBin: cliInfo.binPath });
              return { ok: true, id: acc.id, email: acc.email };
            } catch (err) {
              return {
                ok: false,
                id: acc.id,
                email: acc.email,
                message: redactAgySecrets(String(err?.message || err || '刷新失败')),
              };
            }
          })
        );
        refreshErrors = settled.filter((r) => !r.ok).map((r) => ({ id: r.id, email: r.email, message: r.message }));
        if (targets.length > 0 && refreshErrors.length === targets.length) {
          throw new Error(`全部账号刷新失败：${refreshErrors[0].email} — ${refreshErrors[0].message}`);
        }
      }

      let latest = await this.listAccountsCached();
      try {
        const probed = await this._probeUltraTiersAfterRefresh(latest.accounts, cleanId);
        if (probed > 0) {
          latest = await this.listAccountsCached();
        }
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Post-refresh tier probe failed: ${err?.message || err}`);
      }

      return {
        ...latest,
        refreshedAccountId: cleanId || null,
        refreshedAll: !cleanId,
        refreshErrors,
        engine: 'agy-cli',
      };
    })().finally(() => {
      this._refreshInFlight = null;
    });

    return this._refreshInFlight;
  }

  /**
   * 稳健切换 Antigravity 桌面应用账号（纯官方 agy CLI + 系统凭据保险库 + 双通道路由）：
   * 1) 常规重启模式若检测到多个 Antigravity 主窗口且未显式确认，先返回多窗口确认提示，绝不静默关掉其他窗口；
   * 2) 切号前同步当前窗口账号的最新额度与系统凭据；
   * 3) 若目标账号令牌临近过期或通道未知，先用官方 agy CLI 续期并校验；失败则保持当前窗口不关；
   * 4) 原子写入桌面双通道路由槽位并回读校验；
   * 5) 经 explorer.exe 脱离宿主 Job Object 执行重启或免关窗热切。
   */
  async switchAccount(accountId, liveSnapshot = null, options = {}) {
    if (this._switchInFlight) {
      throw new Error('正在切换账号中，请稍候');
    }
    const cleanId = String(accountId || '').trim();
    const hotReload = Boolean(options?.hotReload);
    const confirmMultiWindow = Boolean(options?.confirmMultiWindow);
    const forceRenew = Boolean(options?.forceRenew);
    if (!cleanId) throw new Error('缺少目标账号 ID');
    if (!this._knownAccountIds.size) {
      await this.listAccountsCached();
    }
    if (!this._knownAccountIds.has(cleanId)) {
      throw new Error('目标账号不在已知列表中，已拒绝切换');
    }

    const needMultiWinCheck = this.platform === 'win32' && !hotReload && !confirmMultiWindow;
    const useBatchedSnapshot = this.platform === 'win32' && !this._hasCustomSwitchDeps && this.tokenVault?.kind === 'wincred';
    let batchDesktopEntries = null;
    let batchPrefetchedCred = undefined;
    let batchVaultTokens = null;

    if (useBatchedSnapshot) {
      try {
        const liveEmailLow = String(liveSnapshot?.email || '').trim().toLowerCase();
        const curEntry = liveEmailLow ? this._knownAccountsByEmail.get(liveEmailLow) : null;
        const targetList = [
          UNIFIED_CREDENTIAL_TARGET,
          LEGACY_CREDENTIAL_TARGET,
          buildAccountVaultTarget(cleanId),
        ];
        if (curEntry?.id && curEntry.id !== cleanId) {
          targetList.push(buildAccountVaultTarget(curEntry.id));
        }
        const snap = await this._readBatchSnapshot({
          targets: targetList,
          includeWindowCount: needMultiWinCheck,
        });
        if (needMultiWinCheck && snap.windowCount > 1) {
          return {
            ok: false,
            needsMultiWindowConfirm: true,
            windowCount: snap.windowCount,
            windowPids: snap.windowPids,
            message: `检测到当前打开了 ${snap.windowCount} 个 Antigravity 窗口，常规重启切号会关闭全部窗口并中断其中任务。确认继续？`,
          };
        }
        batchDesktopEntries = snap.entries.filter(
          (e) => e.target === UNIFIED_CREDENTIAL_TARGET || e.target === LEGACY_CREDENTIAL_TARGET
        );
        const route = resolveDesktopStorageRoute();
        batchPrefetchedCred = pickActiveAntigravityCredential(batchDesktopEntries, { unifiedMarkerExists: route.unified });
        batchVaultTokens = new Map();
        for (const e of snap.entries) {
          if (String(e.target).startsWith(ACCOUNT_VAULT_TARGET_PREFIX) && e.data) {
            batchVaultTokens.set(e.target.slice(ACCOUNT_VAULT_TARGET_PREFIX.length), e.data);
          }
        }
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Batched switch snapshot skipped: ${redactAgySecrets(err?.message || err)}`);
      }
    } else if (needMultiWinCheck) {
      // 注入测试桩路径：保持独立窗口计数
      try {
        const winInfo = await this._countMainWindows();
        if (winInfo && Number(winInfo.count) > 1) {
          return {
            ok: false,
            needsMultiWindowConfirm: true,
            windowCount: Number(winInfo.count),
            windowPids: Array.isArray(winInfo.pids) ? winInfo.pids : [],
            message: `检测到当前打开了 ${winInfo.count} 个 Antigravity 窗口，常规重启切号会关闭全部窗口并中断其中任务。确认继续？`,
          };
        }
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Multi-window count skipped: ${err?.message || err}`);
      }
    }

    this._switchInFlight = true;
    let succeeded = false;
    appendSwitchLog(this.switchLogPath, `Begin switch to accountId=${cleanId} (hotReload=${hotReload}, confirmMultiWindow=${confirmMultiWindow}, batched=${Boolean(batchDesktopEntries)})`);
    try {
      // 步骤 1：切号前同步当前正在使用的账号额度与凭据（复用批处理快照，零额外 PS 启动）
      try {
        const preSync = await this.syncLiveTelemetry({
          ...(liveSnapshot && typeof liveSnapshot === 'object' ? liveSnapshot : {}),
          allowKeyringImport: true,
          force: true,
          ...(batchPrefetchedCred !== undefined ? { prefetchedCred: batchPrefetchedCred } : {}),
          ...(batchVaultTokens ? { prefetchedVaultTokens: batchVaultTokens } : {}),
        });
        appendSwitchLog(
          this.switchLogPath,
          `Pre-switch live sync completed: action=${preSync?.action || 'noop'}, changed=${Boolean(preSync?.changed)}`
        );
      } catch (syncErr) {
        appendSwitchLog(this.switchLogPath, `Pre-switch sync skipped due to error: ${syncErr?.message || syncErr}`);
      }

      if (this.platform !== 'win32') {
        throw new Error('当前版本桌面切号仅支持 Windows 平台');
      }

      // 步骤 2：快速切号——已确认通道（unified/personal）且具备有效 refresh_token + access_token 时，跳过切前 agy usage 联网续期，交给桌面端自行续期
      const meta = this._readAccountTokenMetaSafe(cleanId);
      const prefetchedTargetTok = batchVaultTokens?.get(cleanId) || null;
      const nowSec = Math.floor(Date.now() / 1000);
      let verifiedChannel = meta?.authChannel || 'unknown';
      const hasUsableRefresh = prefetchedTargetTok
        ? Boolean(prefetchedTargetTok.refresh_token)
        : Boolean(meta?.hasRefreshToken);
      const hasStoredAccess = prefetchedTargetTok
        ? Boolean(prefetchedTargetTok.access_token)
        : Boolean(meta?.hasAccessToken);
      const isExpired = Number(meta?.expiryTimestamp || 0) <= nowSec + 120;
      const needsRenew = Boolean(
        forceRenew ||
        verifiedChannel === 'unknown' ||
        !hasUsableRefresh ||
        !hasStoredAccess
      );

      let renewedTokFromAgy = false;
      if (needsRenew) {
        const cliInfo = await this._probeAgyCli().catch(() => null);
        if (cliInfo) this._lastAgyCliInfo = cliInfo;
        if (!cliInfo?.quotaReady) {
          throw new Error('目标账号需要续期或识别授权通道，请先安装/升级官方 agy CLI（v1.5.22+）后重试（未关闭窗口）');
        }
        try {
          const renewed = await this._fetchQuotaAgy({ dataDir: this.dataDir, accountId: cleanId, agyBin: cliInfo.binPath });
          if (renewed?.authChannel === 'unified' || renewed?.authChannel === 'personal') {
            verifiedChannel = renewed.authChannel;
          }
          renewedTokFromAgy = true;
          appendSwitchLog(
            this.switchLogPath,
            `Pre-switch agy renewal/verify succeeded for ${cleanId} (channel=${verifiedChannel}, renewed=${Boolean(renewed?.renewed)})`
          );
        } catch (err) {
          const msg = redactAgySecrets(String(err?.message || err || ''));
          appendSwitchLog(this.switchLogPath, `Pre-switch agy renewal failed (window kept open): ${msg}`);
          throw new Error(`切换前校验/续期目标账号失败（未关闭窗口）：${msg}`);
        }
      } else {
        appendSwitchLog(
          this.switchLogPath,
          `Skipping pre-switch agy renewal (fast-switch, channel=${verifiedChannel}, expired=${isExpired})`
        );
      }

      let authChannelUsed = '';
      try {
        const routed = await this._applyCredentials({
          accountId: cleanId,
          authChannel: verifiedChannel,
          ...(batchDesktopEntries ? { prefetchedBefore: batchDesktopEntries } : {}),
          ...(!renewedTokFromAgy && prefetchedTargetTok ? { prefetchedToken: prefetchedTargetTok } : {}),
        });
        authChannelUsed = routed?.authChannel || verifiedChannel;
        appendSwitchLog(
          this.switchLogPath,
          `Routed credential committed for ${cleanId} (channel=${authChannelUsed}, target=${routed?.target || 'n/a'}, keptWriterId=${Boolean(routed?.keptWriterId)}, touchedFiles=${routed?.touchedFiles ?? 0})`
        );
      } catch (err) {
        const msg = redactAgySecrets(String(err?.message || err || ''));
        appendSwitchLog(this.switchLogPath, `Routed credential commit failed (window kept open): ${msg}`);
        throw new Error(`写入登录凭据失败（未关闭窗口）：${msg}`);
      }

      // 步骤 3：通过 explorer.exe 脱离宿主 Job Object 执行重启或免关窗热切
      const workerMode = hotReload ? 'hot-reload-ls' : 'restart-only';
      const resultMode = hotReload ? 'agy-routed+hot-reload-ls' : 'agy-routed+restart';
      const hotReloadJobId = workerMode === 'hot-reload-ls' ? crypto.randomUUID() : '';
      const restartRes = await this._dispatchRestart({
        mode: workerMode,
        pluginRoot: this.pluginRoot,
        dataDir: this.dataDir,
        targetAccountId: cleanId,
        jobId: hotReloadJobId,
        resultPath: hotReloadJobId ? this.hotReloadStatusPath : '',
      });

      succeeded = true;
      return {
        ok: true,
        switchingTo: cleanId,
        mode: resultMode,
        hotReload: workerMode === 'hot-reload-ls',
        hotReloadJobId: hotReloadJobId || null,
        authChannel: authChannelUsed,
        via: restartRes?.via || 'explorer',
        logPath: restartRes?.logPath || this.switchLogPath,
      };
    } finally {
      if (succeeded) {
        setTimeout(() => {
          this._switchInFlight = false;
        }, 4000).unref?.();
      } else {
        this._switchInFlight = false;
      }
    }
  }

  getHotReloadStatus(jobId = '') {
    const cleanJobId = typeof jobId === 'string' ? jobId.trim() : '';
    return readHotReloadStatus(this.hotReloadStatusPath, cleanJobId);
  }

  async openAccountManager() {
    throw new Error('已停用旧版终端管理工具，请直接使用侧边栏图形化「AGY 账号管理」抽屉');
  }

  /**
   * 修改本地账号备注（如手标 5x / 20x / 主力号）并返回最新列表
   */
  async updateAccountLabel(accountId, customLabel = '') {
    const cleanId = String(accountId || '').trim();
    if (!cleanId) throw new Error('缺少账号 ID');
    if (!this._knownAccountIds.size) {
      await this.listAccountsCached();
    }
    if (!this._knownAccountIds.has(cleanId)) {
      throw new Error('目标账号不在已知列表中，无法修改备注');
    }
    const updated = updateLocalAccountLabel({
      dataDir: this.dataDir,
      accountId: cleanId,
      customLabel,
    });
    const latest = await this.listAccountsCached();
    return { ...latest, updated };
  }

  /**
   * 事务式删除本地账号并清理系统凭据保险库条目 + 持久化自动导入抑制名单
   */
  async deleteAccount(accountId) {
    const cleanId = String(accountId || '').trim();
    if (!cleanId) throw new Error('缺少账号 ID');
    if (!this._knownAccountIds.size) {
      await this.listAccountsCached();
    }
    if (!this._knownAccountIds.has(cleanId)) {
      throw new Error('目标账号不在已知列表中，已拒绝删除');
    }
    const removed = await deleteLocalAccount({
      dataDir: this.dataDir,
      accountId: cleanId,
      tokenVault: this.tokenVault,
    });
    if (removed.vaultWarning) {
      appendSwitchLog(this.switchLogPath, `WARN: deleteAccount vault cleanup (${cleanId}): ${removed.vaultWarning}`);
    }
    if (removed.email) {
      this._suppressEmail(removed.email);
      if (typeof this.tierCache.forgetEmail === 'function') {
        this.tierCache.forgetEmail(removed.email);
      }
    }
    const latest = await this.listAccountsCached();
    return { ...latest, removed };
  }

  /**
   * 纯 Node 原子调整账号展示顺序
   */
  async reorderAccounts(orderedIds = []) {
    if (!Array.isArray(orderedIds) || !orderedIds.length) {
      throw new Error('缺少有效的账号排序列表');
    }
    if (!this._knownAccountIds.size) {
      await this.listAccountsCached();
    }
    reorderLocalAccounts({ dataDir: this.dataDir, orderedIds });
    return this.listAccountsCached();
  }

  /**
   * 抽屉内嵌图形化添加账号（官方隔离式 `agy login --no-browser`，令牌直入系统凭据管理器）
   */
  async startAddAccountOAuth() {
    return this.agyAuth.startOAuth();
  }

  async submitAddAccountCode(rawCode) {
    const status = await this.agyAuth.submitAuthCode(rawCode);
    if (status.state === 'success') {
      if (status.email) this._unsuppressEmail(status.email);
      try {
        const latest = await this.listAccountsCached();
        return { ...status, accounts: latest.accounts };
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Reload after add code failed: ${err?.message || err}`);
      }
    }
    return status;
  }

  async getAddAccountStatus() {
    const status = this.agyAuth.getStatus();
    if (status.state === 'success') {
      try {
        const latest = await this.listAccountsCached();
        return { ...status, accounts: latest.accounts };
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Reload after add status failed: ${err?.message || err}`);
      }
    }
    return status;
  }

  cancelAddAccount() {
    return this.agyAuth.cancel();
  }

  async submitAddAccountToken(refreshToken) {
    const cliInfo = await this._probeAgyCli().catch(() => null);
    if (cliInfo) this._lastAgyCliInfo = cliInfo;
    if (!cliInfo?.quotaReady) {
      throw new Error('未检测到可用官方 agy CLI（需 v1.5.22+）；请先安装或执行 agy update 升级后再导入 Refresh Token');
    }
    const status = await this._importTokenAgy({ rawToken: refreshToken, dataDir: this.dataDir, agyBin: cliInfo.binPath });
    if (status.state === 'success') {
      if (status.email) this._unsuppressEmail(status.email);
      try {
        const latest = await this.listAccountsCached();
        const match = (latest.accounts || []).find(
          (a) => a.email && status.email && a.email.toLowerCase() === status.email.toLowerCase()
        );
        if (match) {
          await this._probeUltraTiersAfterRefresh(latest.accounts, match.id);
        }
        const refreshed = await this.listAccountsCached();
        return { ...status, accounts: refreshed.accounts };
      } catch (err) {
        appendSwitchLog(this.switchLogPath, `WARN: Reload after token import failed: ${err?.message || err}`);
      }
    }
    return status;
  }

  openAddAccountUrl(url) {
    return openExternalUrl(url);
  }

  dispose() {
    try {
      this.agyAuth?.dispose?.();
    } catch {}
  }
}
