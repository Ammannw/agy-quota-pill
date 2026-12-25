import fs from 'node:fs';
import path from 'node:path';

export const TIER_CACHE_FILENAME = '.tier-cache.json';

const LOAD_CODE_ASSIST_ENDPOINTS = [
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist',
  'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
];

/**
 * 精准归类套餐档位：free | pro | ultra5x | ultra20x | team | team_premium
 * 优先级：手动备注 5x/20x > Google 官方 tierId（g1-ultra-lite-tier=5x，g1-ultra-tier=20x，ws-gemini-teams-*）> 通用名称兜底
 */
export function classifyPlanTier(subscriptionTier = '', customLabel = '', tierId = '') {
  const tierRaw = String(subscriptionTier || '').trim();
  const labelRaw = String(customLabel || '').trim();
  const idRaw = String(tierId || '').trim();
  const idLow = idRaw.toLowerCase();
  const labelLow = labelRaw.toLowerCase();
  const tierLow = tierRaw.toLowerCase();

  // 1) 用户手动备注显式指定倍率时优先遵循
  if (/\b20x\b|ultra\s*[-_ ]?\s*20x|ultra20x/i.test(labelLow)) {
    return { id: 'ultra20x', shortLabel: 'U20x', fullLabel: 'Google AI Ultra 20x', tierId: idRaw || null, unresolvedUltra: false };
  }
  if (/\b5x\b|ultra\s*[-_ ]?\s*5x|ultra5x/i.test(labelLow)) {
    return { id: 'ultra5x', shortLabel: 'U5x', fullLabel: 'Google AI Ultra 5x', tierId: idRaw || null, unresolvedUltra: false };
  }

  // 2) Google 官方精确 UserTier ID（来自 Antigravity LanguageServer 或 loadCodeAssist paidTier.id）
  if (idLow) {
    if (/g1[-_]ultra[-_]lite[-_]tier|ultra[-_]lite/i.test(idLow)) {
      return { id: 'ultra5x', shortLabel: 'U5x', fullLabel: 'Google AI Ultra 5x', tierId: idRaw, unresolvedUltra: false };
    }
    if (/^g1[-_]ultra[-_]tier$|ws[-_]ai[-_]ultra[-_]business[-_]tier|gcp[-_]ge[-_]ultra[-_]tier/i.test(idLow)) {
      return { id: 'ultra20x', shortLabel: 'U20x', fullLabel: 'Google AI Ultra 20x', tierId: idRaw, unresolvedUltra: false };
    }
    if (/g1[-_]pro[-_]tier/i.test(idLow)) {
      return { id: 'pro', shortLabel: 'PRO', fullLabel: 'Google AI Pro', tierId: idRaw, unresolvedUltra: false };
    }
    if (/g1[-_]plus[-_]tier/i.test(idLow)) {
      return { id: 'pro', shortLabel: 'PLUS', fullLabel: 'Google AI Plus', tierId: idRaw, unresolvedUltra: false };
    }
    if (/^ws[-_]gemini[-_]teams[-_]premium[-_]tier$/i.test(idLow)) {
      return { id: 'team_premium', shortLabel: 'TEAM+', fullLabel: 'Gemini Team Premium（企业团队版）', tierId: idRaw, unresolvedUltra: false, isTeam: true };
    }
    if (/^ws[-_]gemini[-_]teams[-_](?:standard[-_])?tier$/i.test(idLow)) {
      return { id: 'team', shortLabel: 'TEAM', fullLabel: 'Gemini Team Standard（企业团队版）', tierId: idRaw, unresolvedUltra: false, isTeam: true };
    }
    if (/^free[-_]tier$/i.test(idLow)) {
      return { id: 'free', shortLabel: 'FREE', fullLabel: 'Free', tierId: idRaw, unresolvedUltra: false };
    }
  }

  // 3) 通用 subscription_tier 名称兜底
  const combined = `${tierLow} ${labelLow}`;
  if (/teams?\s*[-_ ]?\s*premium/i.test(combined)) {
    return { id: 'team_premium', shortLabel: 'TEAM+', fullLabel: 'Gemini Team Premium（企业团队版）', tierId: idRaw || null, unresolvedUltra: false, isTeam: true };
  }
  if (/teams?\s*[-_ ]?\s*standard|\bgemini\s+teams?\b/i.test(combined)) {
    return { id: 'team', shortLabel: 'TEAM', fullLabel: 'Gemini Team Standard（企业团队版）', tierId: idRaw || null, unresolvedUltra: false, isTeam: true };
  }
  if (/\b20x\b|ultra\s*[-_ ]?\s*20x|ultra20x/i.test(combined)) {
    return { id: 'ultra20x', shortLabel: 'U20x', fullLabel: 'Google AI Ultra 20x', tierId: idRaw || null, unresolvedUltra: false };
  }
  if (/\b5x\b|ultra\s*[-_ ]?\s*5x|ultra5x/i.test(combined)) {
    return { id: 'ultra5x', shortLabel: 'U5x', fullLabel: 'Google AI Ultra 5x', tierId: idRaw || null, unresolvedUltra: false };
  }
  if (/\bultra\b/i.test(combined)) {
    return {
      id: 'ultra5x',
      shortLabel: 'ULTRA',
      fullLabel: 'Google AI Ultra（手动刷新可自动识别 5x / 20x）',
      tierId: idRaw || null,
      unresolvedUltra: true,
    };
  }
  if (/\bpro\b/i.test(combined)) {
    return { id: 'pro', shortLabel: 'PRO', fullLabel: 'Google AI Pro', tierId: idRaw || null, unresolvedUltra: false };
  }
  if (/\bplus\b/i.test(combined)) {
    return { id: 'pro', shortLabel: 'PLUS', fullLabel: 'Google AI Plus', tierId: idRaw || null, unresolvedUltra: false };
  }
  return { id: 'free', shortLabel: 'FREE', fullLabel: tierRaw || 'Free', tierId: idRaw || null, unresolvedUltra: false };
}

/**
 * 本地持久化套餐精确档位缓存（仅存邮箱与 tierId，绝不存储任何令牌或凭据）
 */
export class TierCacheStore {
  constructor({ cachePath } = {}) {
    this.cachePath = cachePath || '';
    this._data = { schemaVersion: 1, byEmail: {} };
    this._loaded = false;
  }

  _load() {
    if (this._loaded) return;
    this._loaded = true;
    if (!this.cachePath || !fs.existsSync(this.cachePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      if (parsed && typeof parsed.byEmail === 'object' && parsed.byEmail !== null) {
        this._data = { schemaVersion: 1, byEmail: { ...parsed.byEmail } };
      }
    } catch {}
  }

  _save() {
    if (!this.cachePath) return;
    try {
      const dir = path.dirname(this.cachePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.cachePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(this._data, null, 2), 'utf8');
      fs.renameSync(tmp, this.cachePath);
    } catch {}
  }

  getByEmail(email) {
    this._load();
    const key = String(email || '').trim().toLowerCase();
    if (!key) return null;
    return this._data.byEmail[key] || null;
  }

  isFresh(email, ttlMs = 24 * 3600 * 1000) {
    const entry = this.getByEmail(email);
    if (!entry || !entry.tierId) return false;
    return Date.now() - Number(entry.updatedAt || 0) < ttlMs;
  }

  remember({ email, tierId, tierName = '', source = 'unknown' } = {}) {
    this._load();
    const key = String(email || '').trim().toLowerCase();
    const cleanId = String(tierId || '').trim();
    if (!key || !cleanId) return null;
    const prev = this._data.byEmail[key];
    const next = {
      tierId: cleanId,
      tierName: String(tierName || prev?.tierName || '').trim(),
      source: String(source || 'unknown'),
      updatedAt: Date.now(),
    };
    const unchanged = prev && prev.tierId === next.tierId && prev.tierName === next.tierName && prev.source === next.source && (next.updatedAt - Number(prev.updatedAt || 0) < 60000);
    this._data.byEmail[key] = next;
    if (!unchanged) this._save();
    return next;
  }

  forgetEmail(email) {
    this._load();
    const key = String(email || '').trim().toLowerCase();
    if (!key || !this._data.byEmail[key]) return false;
    delete this._data.byEmail[key];
    this._save();
    return true;
  }
}

/**
 * 方案 B：手动刷新 Ultra 账号时，顺带用其刚续期的短期访问令牌调用一次 loadCodeAssist 获取精确 paidTier.id
 * - 绝不记录或回传任何 access_token
 * - 支持 3 端点兜底与超时保护，失败不阻塞主刷新流程
 */
export async function probeLoadCodeAssistTier({
  accessToken,
  fetchFn = globalThis.fetch,
  userAgent = 'antigravity/2.34.0 (windows; amd64)',
  timeoutMs = 6000,
} = {}) {
  const tok = String(accessToken || '').trim();
  if (!tok || typeof fetchFn !== 'function') return null;

  const payload = JSON.stringify({
    metadata: {
      ideType: 'ANTIGRAVITY',
      platform: 'PLATFORM_UNSPECIFIED',
      pluginType: 'GEMINI',
    },
  });

  for (const url of LOAD_CODE_ASSIST_ENDPOINTS) {
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tok}`,
          'Content-Type': 'application/json',
          'User-Agent': userAgent,
        },
        body: payload,
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
      });
      if (!res || !res.ok) continue;
      const data = await res.json();
      const paid = data?.paidTier && typeof data.paidTier === 'object' ? data.paidTier : null;
      const cur = data?.currentTier && typeof data.currentTier === 'object' ? data.currentTier : null;
      const chosen = paid?.id ? paid : (cur?.id ? cur : null);
      if (chosen?.id) {
        return {
          tierId: String(chosen.id).trim(),
          tierName: String(chosen.name || '').trim(),
        };
      }
    } catch {
      // 尝试下一个兜底端点
    }
  }
  return null;
}
