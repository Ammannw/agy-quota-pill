(function () {
  'use strict';

  const VERSION = '__AGY_QUOTA_PILL_VERSION__';
  const HOST_ATTR = 'data-agy-quota-pill';
  const POPOVER_HOST_ATTR = 'data-agy-quota-popover';
  const BINDING_NAME = '__agyQuotaPillRpc';
  const RESOLVE_NAME = '__agyQuotaPillResolve';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const URL_CID_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  try {
    if (window.__agyQuotaPill && typeof window.__agyQuotaPill.destroy === 'function') {
      window.__agyQuotaPill.destroy();
    }
  } catch {}

  const MODEL_ALIASES = new Map([
    ['model_placeholder_m318', 'Gemini 3.8 Flash (High)'],
    ['model_placeholder_m319', 'Gemini 3.8 Flash (Medium)'],
    ['model_placeholder_m320', 'Gemini 3.8 Flash (Low)'],
    ['model_placeholder_m35', 'Claude Sonnet 4.6 (Thinking)'],
    ['model_placeholder_m26', 'Claude Opus 4.6 (Thinking)'],
    ['model_openai_gpt_oss_120b_medium', 'GPT-OSS 120B (Medium)'],
  ]);

  function formatModelName(raw) {
    if (typeof raw !== 'string') return '';
    let name = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
    if (!name) return '';
    name = MODEL_ALIASES.get(name.toLowerCase()) || name;
    const norm = name.toLowerCase().replace(/(\d)[._-](\d)/g, '$1.$2').replace(/[\s()_]+/g, '-').replace(/-+$/, '');
    let m = norm.match(/^gemini-4-(neon|carbon|argon|hydrogen)(?:-(xhigh|extra|high|medium|low))?$/);
    if (m) {
      const fam = m[1][0].toUpperCase() + m[1].slice(1);
      const eff = m[2] ? (m[2] === 'xhigh' ? 'XHigh' : m[2][0].toUpperCase() + m[2].slice(1)) : '';
      return `Gemini 4 ${fam}${eff ? ` (${eff})` : ''}`;
    }
    m = norm.match(/^gemini-3\.8-flash(?:-(n|high|medium|low))?$/);
    if (m) return `Gemini 3.8 Flash${m[1] && m[1] !== 'n' ? ` (${m[1][0].toUpperCase() + m[1].slice(1)})` : ''}`;
    m = norm.match(/^claude-(sonnet|opus|haiku)-(\d+\.\d+)(?:-(thinking|high|medium|low))?(?:-\d{8})?$/);
    if (m) {
      const fam = m[1][0].toUpperCase() + m[1].slice(1);
      const eff = m[3] ? ` (${m[3][0].toUpperCase() + m[3].slice(1)})` : '';
      return `Claude ${fam} ${m[2]}${eff}`;
    }
    return name;
  }

  function toNum(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'bigint') return Number(v);
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function durToSec(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
    if (typeof v === 'string') {
      const m = v.trim().match(/^(\d+(?:\.\d+)?)s$/);
      return m ? Number(m[1]) : null;
    }
    if (typeof v === 'object' && (v.seconds !== undefined || v.nanos !== undefined)) {
      const s = Number(v.seconds || 0);
      const ns = Number(v.nanos || 0);
      if (Number.isFinite(s) && s >= 0 && Number.isFinite(ns) && ns >= 0) return s + ns / 1e9;
    }
    return null;
  }

  function tsToIso(v) {
    if (!v) return null;
    if (typeof v === 'string') {
      const ms = Date.parse(v);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    }
    if (typeof v === 'number' || typeof v === 'bigint') {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return null;
      return new Date(n > 1e11 ? n : n * 1000).toISOString();
    }
    if (typeof v === 'object' && v.seconds !== undefined) {
      const s = Number(v.seconds || 0);
      const ns = Number(v.nanos || 0);
      if (Number.isFinite(s) && s > 0) return new Date(s * 1000 + Math.floor((Number.isFinite(ns) ? ns : 0) / 1e6)).toISOString();
    }
    return null;
  }

  function isResetExpired(iso, nowMs = Date.now()) {
    if (!iso) return false;
    const targetMs = Date.parse(iso);
    return Number.isFinite(targetMs) && targetMs <= nowMs;
  }

  function formatEta(iso, nowMs = Date.now()) {
    if (!iso) return '';
    const ms = Date.parse(iso) - nowMs;
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const sec = Math.max(1, Math.ceil(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d${h}h`;
    if (h > 0) return `${h}h${m}m`;
    return `${Math.max(1, m)}m`;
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

  /**
   * 计算单个额度桶的有效展示状态：
   * - 禁用或企业团队版无倒计时的 0% 占位桶返回 null，避免误判「偏低」或显示假红环。
   * - isLive=true（当前登录账号）：始终以官方实时返回为准，绝不瞎猜 100%；冷却倒计时归零后标记 expiredRefreshing=true 触发官方 forceRefresh=true 拉真实恢复值。
   * - isLive=false（本地缓存的其他账号）：若缓存的 resetTime 已过且原额度 < 100%，按冷却结束已重置为 100% 展示并标记 estimatedReset=true（不额外后台联网，点击刷新可核对实值）。
   */
  function resolveDisplayBucket(bucket, { isLive = false, weeklyExpired = false, isTeam = false, nowMs = Date.now() } = {}) {
    if (!bucket || !Number.isFinite(bucket.fraction)) return null;
    if (bucket.fraction === 0 && !bucket.resetTime && (bucket.disabled === true || isTeam)) {
      return null;
    }
    const expired = isResetExpired(bucket.resetTime, nowMs);
    if (isLive) {
      return {
        ...bucket,
        expired,
        expiredRefreshing: Boolean(expired && bucket.fraction < 0.999),
        estimatedReset: false,
      };
    }
    const shouldProjectReset = (expired || weeklyExpired) && bucket.fraction < 0.999;
    if (shouldProjectReset) {
      return {
        ...bucket,
        fraction: 1,
        percentage: 100,
        resetTime: null,
        expired: true,
        expiredRefreshing: false,
        estimatedReset: true,
      };
    }
    return {
      ...bucket,
      resetTime: expired ? null : bucket.resetTime,
      expired,
      expiredRefreshing: false,
      estimatedReset: false,
    };
  }

  function resolveDisplayPool(poolObj, { isLive = false, isTeam = false, nowMs = Date.now() } = {}) {
    const rawW = poolObj?.weekly || null;
    const raw5 = poolObj?.fiveHour || null;
    const weeklyExpired = Boolean(!isLive && rawW && isResetExpired(rawW.resetTime, nowMs));
    return {
      fiveHour: resolveDisplayBucket(raw5, { isLive, weeklyExpired, isTeam, nowMs }),
      weekly: resolveDisplayBucket(rawW, { isLive, weeklyExpired: false, isTeam, nowMs }),
      note: typeof poolObj?.note === 'string' ? poolObj.note : '',
    };
  }

  function findExpiredLiveResetKeys(livePools, nowMs = Date.now()) {
    const keys = [];
    for (const kind of ['gemini', 'claude']) {
      for (const win of ['fiveHour', 'weekly']) {
        const b = livePools?.[kind]?.[win];
        if (!b || !b.resetTime) continue;
        if (isResetExpired(b.resetTime, nowMs)) {
          keys.push(`${kind}:${win}:${b.resetTime}`);
        }
      }
    }
    return keys;
  }

  function hasImminentCountdown(livePools, accounts, nowMs = Date.now()) {
    const checkBucket = (b) => {
      if (!b || !b.resetTime) return false;
      const diff = Date.parse(b.resetTime) - nowMs;
      return Number.isFinite(diff) && diff > -15000 && diff <= 120000;
    };
    for (const kind of ['gemini', 'claude']) {
      if (checkBucket(livePools?.[kind]?.fiveHour) || checkBucket(livePools?.[kind]?.weekly)) return true;
    }
    if (Array.isArray(accounts)) {
      for (const acc of accounts) {
        for (const kind of ['gemini', 'claude']) {
          if (checkBucket(acc?.pools?.[kind]?.fiveHour) || checkBucket(acc?.pools?.[kind]?.weekly)) return true;
        }
      }
    }
    return false;
  }

  function formatRelativeAge(unixSec) {
    if (!Number.isFinite(unixSec) || unixSec <= 0) return '';
    const ms = unixSec > 1e11 ? unixSec : unixSec * 1000;
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return '刚刚';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
    return `${Math.floor(diffSec / 86400)}天前`;
  }

  function formatTokensUpper(n) {
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
    return String(Math.round(n));
  }

  function formatTokensLower(n) {
    return formatTokensUpper(n).toLowerCase();
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'cls') node.className = String(v);
        else if (k === 'hidden') node.hidden = Boolean(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) if (c) node.appendChild(c);
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) if (c) node.appendChild(c);
    }
    return node;
  }

  function polarPoint(cx, cy, r, deg) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  }

  function arcPath(cx, cy, r, startDeg, endDeg, sweepFlag) {
    const [x1, y1] = polarPoint(cx, cy, r, startDeg);
    const [x2, y2] = polarPoint(cx, cy, r, endDeg);
    const delta = sweepFlag ? ((endDeg - startDeg + 360) % 360) : ((startDeg - endDeg + 360) % 360);
    const largeArc = delta > 180 ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweepFlag} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  function classifyLocalTier(tierRaw = '', customLabel = '', tierId = '') {
    const labelLow = String(customLabel || '').trim().toLowerCase();
    const idRaw = String(tierId || '').trim();
    const idLow = idRaw.toLowerCase();
    if (/\b20x\b|ultra\s*[-_ ]?\s*20x|ultra20x/i.test(labelLow)) {
      return { id: 'ultra20x', shortLabel: 'U20x', fullLabel: 'Google AI Ultra 20x', tierId: idRaw || null, unresolvedUltra: false };
    }
    if (/\b5x\b|ultra\s*[-_ ]?\s*5x|ultra5x/i.test(labelLow)) {
      return { id: 'ultra5x', shortLabel: 'U5x', fullLabel: 'Google AI Ultra 5x', tierId: idRaw || null, unresolvedUltra: false };
    }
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
    const combined = `${String(tierRaw || '')} ${String(customLabel || '')}`.toLowerCase();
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
      return { id: 'ultra5x', shortLabel: 'ULTRA', fullLabel: 'Google AI Ultra', tierId: idRaw || null, unresolvedUltra: true };
    }
    if (/\bpro\b/i.test(combined)) {
      return { id: 'pro', shortLabel: 'PRO', fullLabel: 'Google AI Pro', tierId: idRaw || null, unresolvedUltra: false };
    }
    if (/\bplus\b/i.test(combined)) {
      return { id: 'pro', shortLabel: 'PLUS', fullLabel: 'Google AI Plus', tierId: idRaw || null, unresolvedUltra: false };
    }
    return { id: 'free', shortLabel: 'FREE', fullLabel: String(tierRaw || '').trim() || 'Free', tierId: idRaw || null, unresolvedUltra: false };
  }

  // ── 套餐专属分图标徽章（free | pro | ultra5x | ultra20x） ──
  function createTierBadge(tier) {
    const id = tier?.id || 'free';
    const label = tier?.shortLabel || 'FREE';
    const title = tier?.fullLabel || label;

    let iconSvg;
    if (id === 'ultra20x') {
      // 暖金双星钻石皇冠
      iconSvg = svgEl('svg', { viewBox: '0 0 16 16', class: 'tier-ico' }, [
        svgEl('path', {
          d: 'M2.2 11.8L1.4 5.2L5.1 7.6L8 3.2L10.9 7.6L14.6 5.2L13.8 11.8H2.2Z',
          fill: 'currentColor',
        }),
        svgEl('rect', { x: '2.4', y: '12.7', width: '11.2', height: '1.4', rx: '0.7', fill: 'currentColor' }),
      ]);
    } else if (id === 'ultra5x') {
      // 紫晶皇冠
      iconSvg = svgEl('svg', { viewBox: '0 0 16 16', class: 'tier-ico' }, [
        svgEl('path', {
          d: 'M2.5 11.5L1.8 5.6L5.3 7.8L8 3.8L10.7 7.8L14.2 5.6L13.5 11.5H2.5Z',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.5',
          'stroke-linejoin': 'round',
        }),
        svgEl('line', { x1: '2.8', y1: '13.3', x2: '13.2', y2: '13.3', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }),
      ]);
    } else if (id === 'pro') {
      // 天蓝星芒（Sparkle）
      iconSvg = svgEl('svg', { viewBox: '0 0 16 16', class: 'tier-ico' }, [
        svgEl('path', {
          d: 'M8 1.6L9.7 6.3L14.4 8L9.7 9.7L8 14.4L6.3 9.7L1.6 8L6.3 6.3L8 1.6Z',
          fill: 'currentColor',
        }),
      ]);
    } else if (id === 'team_premium' || id === 'team') {
      // 企业团队版：简洁楼宇/团队图标
      iconSvg = svgEl('svg', { viewBox: '0 0 16 16', class: 'tier-ico' }, [
        svgEl('rect', { x: '3', y: '2.5', width: '10', height: '11', rx: '1.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }),
        svgEl('line', { x1: '6', y1: '6', x2: '10', y2: '6', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }),
        svgEl('line', { x1: '6', y1: '9', x2: '10', y2: '9', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }),
      ]);
    } else {
      // FREE 清灰圆盾/圆点
      iconSvg = svgEl('svg', { viewBox: '0 0 16 16', class: 'tier-ico' }, [
        svgEl('circle', { cx: '8', cy: '8', r: '4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6' }),
        svgEl('circle', { cx: '8', cy: '8', r: '1.8', fill: 'currentColor' }),
      ]);
    }

    return el('span', { cls: `tier-badge tier-${id}`, title }, [
      iconSvg,
      el('span', { text: label }),
    ]);
  }

  function createRefreshSvg() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-refresh', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }),
      svgEl('polyline', { points: '21 3 21 9 15 9' }),
    ]);
  }

  function createChevronSvg() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-chev', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polyline', { points: '6 9 12 15 18 9' }),
    ]);
  }

  // ── RPC 桥接：与本机守护进程安全通信（官方 agy 隔离引擎 + 系统凭据保险库） ──
  let rpcSeq = 1;
  const rpcPending = new Map();

  window[RESOLVE_NAME] = function (id, payload) {
    const item = rpcPending.get(id);
    if (!item) return;
    rpcPending.delete(id);
    clearTimeout(item.timer);
    if (payload && payload.ok) item.resolve(payload.data);
    else item.reject(new Error((payload && payload.error) || '后台请求失败'));
  };

  function callDaemon(action, params = {}, timeoutMs = 15000) {
    const fn = window[BINDING_NAME];
    if (typeof fn !== 'function') {
      return Promise.reject(new Error('插件后台暂未连接'));
    }
    const id = rpcSeq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        rpcPending.delete(id);
        reject(new Error('请求超时'));
      }, timeoutMs);
      rpcPending.set(id, { resolve, reject, timer });
      try {
        fn(JSON.stringify({ id, action, params }));
      } catch (err) {
        rpcPending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  // ── 本地直连 Antigravity 官方渲染层 LanguageServer（纯本地、高频零风控） ──
  let cachedLsRef = null;
  let cachedAgentMgrRef = null;
  let cachedCloudCodeSvcRef = null;
  let cachedModelLabels = new Map();

  function deref(ref) {
    if (!ref) return null;
    try {
      return typeof ref.deref === 'function' ? ref.deref() : ref;
    } catch {
      return null;
    }
  }

  function wrapRef(val) {
    return typeof WeakRef === 'function' ? new WeakRef(val) : val;
  }

  function isLsClient(v) {
    return Boolean(v && typeof v === 'object' && typeof v.getUserStatus === 'function' && typeof v.getCascadeTrajectory === 'function');
  }

  function isAgentMgr(v) {
    return Boolean(v && typeof v === 'object' && typeof v.peek === 'function' && typeof v.getAgentStates === 'function');
  }

  function extractCloudCodeService(v) {
    if (!v || typeof v !== 'object') return null;
    if (typeof v.retrieveUserQuotaSummary === 'function') return v;
    if (v.cloudCodeService && typeof v.cloudCodeService.retrieveUserQuotaSummary === 'function') return v.cloudCodeService;
    if (v.core?.cloudCodeService && typeof v.core.cloudCodeService.retrieveUserQuotaSummary === 'function') return v.core.cloudCodeService;
    return null;
  }

  function scanFiberFor(predicate) {
    const root = document.getElementById('root') || document.body;
    if (!root) return null;
    const fk = Object.keys(root).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
    if (!fk || !root[fk]) return null;
    const queue = [root[fk]];
    const seen = new Set();
    let qi = 0;
    let visited = 0;
    while (qi < queue.length && visited < 8000) {
      const f = queue[qi++];
      if (!f || seen.has(f)) continue;
      seen.add(f);
      visited++;
      const v = f.memoizedProps && f.memoizedProps.value;
      if (predicate(v)) return v;
      if (f.child) queue.push(f.child);
      if (f.sibling) queue.push(f.sibling);
    }
    return null;
  }

  function findLs() {
    const c = deref(cachedLsRef);
    if (isLsClient(c)) return c;
    const found = scanFiberFor(isLsClient);
    if (found) cachedLsRef = wrapRef(found);
    return found;
  }

  function findAgentMgr() {
    const c = deref(cachedAgentMgrRef);
    if (isAgentMgr(c)) return c;
    const found = scanFiberFor(isAgentMgr);
    if (found) cachedAgentMgrRef = wrapRef(found);
    return found;
  }

  function findCloudCodeService(lsFallback = null) {
    const c = deref(cachedCloudCodeSvcRef);
    if (c && typeof c.retrieveUserQuotaSummary === 'function') return c;
    const holder = scanFiberFor((v) => Boolean(extractCloudCodeService(v)));
    const svc = extractCloudCodeService(holder);
    if (svc) {
      cachedCloudCodeSvcRef = wrapRef(svc);
      return svc;
    }
    if (lsFallback && typeof lsFallback.retrieveUserQuotaSummary === 'function') {
      return lsFallback;
    }
    return null;
  }

  function parseValidationRequiredError(err) {
    if (!err) return null;
    const parts = [
      typeof err === 'string' ? err : '',
      typeof err?.message === 'string' ? err.message : '',
      typeof err?.rawMessage === 'string' ? err.rawMessage : '',
    ];
    try {
      if (err?.details) parts.push(JSON.stringify(err.details));
    } catch {}
    const hay = parts.filter(Boolean).join(' ');
    if (!/VALIDATION_REQUIRED|Verify your account/i.test(hay)) return null;
    const urlMatch = hay.match(/https:\/\/accounts\.google\.com\/[^\s"'<>\\)]+/i);
    const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, '') : '';
    return {
      required: true,
      message: 'Google 要求完成网页安全核验（Verify your account），验证通过后额度将自动恢复',
      url: url.startsWith('https://accounts.google.com/') ? url : '',
    };
  }

  async function fetchLiveQuotaGroups(lsFallback = null, forceRefresh = false) {
    const svc = findCloudCodeService(lsFallback);
    if (!svc) return { groups: [], validation: null };
    const isLegacyLs = svc === lsFallback;
    // 新版 Antigravity (core.cloudCodeService) 接收 boolean forceRefresh；旧版 ls 接收 {} / { forceRefresh }
    const argOrder = isLegacyLs
      ? (forceRefresh ? [{ forceRefresh: true }, true, {}] : [{}, false])
      : (forceRefresh ? [true, { forceRefresh: true }, false] : [false, {}]);
    let validationErr = null;
    for (const arg of argOrder) {
      try {
        const qRes = await svc.retrieveUserQuotaSummary(arg);
        const groups = qRes?.response?.groups || qRes?.groups || [];
        if (Array.isArray(groups) && groups.length > 0) {
          return { groups, validation: { required: false, message: '', url: '' } };
        }
      } catch (err) {
        const v = parseValidationRequiredError(err);
        if (v) {
          validationErr = v;
          break;
        }
      }
    }
    return { groups: [], validation: validationErr };
  }

  function detectComposerScope(anchorEl) {
    try {
      if (!anchorEl || typeof anchorEl.closest !== 'function') return 'main';
      if (anchorEl.closest('[data-testid="subagent-tab-composer"], [data-testid="subagent-tab-conversation"]')) {
        return 'subagent';
      }
      if (anchorEl.closest('[data-testid="side-question-tab-composer"], [data-testid="side-question-tab-conversation"], [data-testid="side-question-panel"]')) {
        return 'side-question';
      }
      if (anchorEl.closest('[data-side-panel-composer], aside')) {
        return 'sidebar';
      }
      if (anchorEl.closest('.agy-home, [data-testid="prism-live-chat-home"]')) {
        return 'home';
      }
    } catch {}
    return 'main';
  }

  function extractCascadeIdFromFiber(startNode) {
    try {
      let domNode = startNode;
      for (let d = 0; d < 6 && domNode; d += 1) {
        const fKey = Object.keys(domNode).find((k) => k.startsWith('__reactFiber$'));
        if (fKey && domNode[fKey]) {
          let f = domNode[fKey];
          for (let step = 0; step < 50 && f; step += 1) {
            const p = f.memoizedProps || f.pendingProps;
            if (p && typeof p === 'object') {
              for (const k of ['effectiveCascadeId', 'cascadeId', 'childConversationId', 'conversationId']) {
                const v = p[k];
                if (typeof v === 'string' && GUID_RE.test(v.trim())) {
                  return v.trim().toLowerCase();
                }
              }
            }
            f = f.return;
          }
          break;
        }
        domNode = domNode.parentElement;
      }
    } catch {}
    return null;
  }

  function detectActiveConversationId(anchorEl) {
    // 1) 优先从当前聊天框自身的 React Fiber 精确读取（兼容主会话、子代理会话、侧边栏会话同屏并存）
    if (anchorEl) {
      const fromFiber = extractCascadeIdFromFiber(anchorEl);
      if (fromFiber) return fromFiber;
      try {
        const own = anchorEl.closest?.('[data-cascade-id]');
        const attr = own?.getAttribute?.('data-cascade-id');
        if (attr && GUID_RE.test(attr)) return attr.toLowerCase();
      } catch {}
      try {
        // 子代理/侧边提问聊天框与会话区为同级兄弟节点，从父级查找相邻的 data-cascade-id
        const sideWrap = anchorEl.closest?.('[data-testid="subagent-tab-composer"], [data-testid="side-question-tab-composer"], [data-side-panel-composer], [data-testid="side-question-panel"]');
        const sib = sideWrap?.parentElement?.querySelector?.('[data-cascade-id]');
        const sibAttr = sib?.getAttribute?.('data-cascade-id');
        if (sibAttr && GUID_RE.test(sibAttr)) return sibAttr.toLowerCase();
      } catch {}
      const scope = detectComposerScope(anchorEl);
      if (scope !== 'main') return null;
    }

    try {
      const conv = document.querySelector('[data-testid="conversation-view"] [data-cascade-id], [data-cascade-id]');
      const attr = conv?.getAttribute?.('data-cascade-id');
      if (attr && GUID_RE.test(attr)) return attr.toLowerCase();
    } catch {}
    try {
      const href = String(location.pathname || '') + ' ' + String(location.href || '');
      const m = href.match(URL_CID_RE);
      if (m && m[1]) return m[1].toLowerCase();
    } catch {}
    return null;
  }

  function normalizeHostPools(rawGroups) {
    const pools = {
      gemini: { displayName: 'Gemini', fiveHour: null, weekly: null, note: '' },
      claude: { displayName: 'Claude', fiveHour: null, weekly: null, note: '' },
    };
    const groups = Array.isArray(rawGroups) ? rawGroups : [];
    for (const g of groups) {
      // 仅按分组名称与 bucketId 判断归属，避免 description 里的 "Orchestrator (Argon)" 误伤主 Gemini 分组
      const nameHay = String(g?.displayName || g?.name || '').toLowerCase();
      const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
      const bucketIds = buckets.map((b) => String(b?.bucketId || b?.id || '').toLowerCase());
      const hasPrimaryGeminiBucket = bucketIds.some((id) => id === 'gemini-5h' || id === 'gemini-weekly');
      const allArgonOnly = !hasPrimaryGeminiBucket && (/\bargon\b|\bwtu\b/.test(nameHay) || (bucketIds.length > 0 && bucketIds.every((id) => /argon|wtu/.test(id))));
      if (allArgonOnly) continue;

      const hay = `${nameHay} ${bucketIds.join(' ')}`;
      let kind = '';
      if (/claude|anthropic|gpt|openai|\b3p\b|third[-_\s]*party/.test(hay)) kind = 'claude';
      else if (hasPrimaryGeminiBucket || /gemini|google|carbon|hydrogen/.test(hay)) kind = 'gemini';
      if (!kind) continue;
      const note = summarizePoolNote(g?.description);
      if (note && !pools[kind].note) pools[kind].note = note;

      for (const b of buckets) {
        if (!b) continue;
        const bid = String(b.bucketId || '').toLowerCase();
        if (/argon|wtu/.test(bid)) continue;
        let rawFrac = toNum(b.remainingFraction);
        if (rawFrac === null && b.remaining && typeof b.remaining === 'object') {
          rawFrac = toNum(b.remaining.value);
        }
        if (rawFrac === null || rawFrac < 0 || rawFrac > 1) continue;
        const winStr = String(b.window || bid).toLowerCase();
        const resetTime = tsToIso(b.resetTime);
        const item = {
          fraction: rawFrac,
          percentage: Math.round(rawFrac * 100),
          resetTime,
          disabled: Boolean(b.disabled),
        };
        if (/week|7d|7_day/.test(winStr)) {
          pools[kind].weekly = item;
        } else if (/5h|5_hour|five|session/.test(winStr)) {
          pools[kind].fiveHour = item;
        }
      }
    }
    return pools;
  }

  function fallbackPoolsFromUserStatus(userStatus) {
    const configs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    const pools = {
      gemini: { displayName: 'Gemini', fiveHour: null, weekly: null },
      claude: { displayName: 'Claude', fiveHour: null, weekly: null },
    };
    if (!Array.isArray(configs)) return pools;
    for (const cfg of configs) {
      const qi = cfg?.quotaInfo;
      if (!qi) continue;
      const frac = toNum(qi.remainingFraction);
      if (frac === null || frac < 0 || frac > 1) continue;
      const hay = `${cfg.label || ''} ${cfg.modelId || ''}`.toLowerCase();
      let kind = '';
      if (/claude|anthropic|gpt|openai/.test(hay)) kind = 'claude';
      else if (/gemini|google|neon|carbon|hydrogen/.test(hay)) kind = 'gemini';
      if (!kind) continue;
      const winKey = /week|7d/i.test(String(qi.window || '')) ? 'weekly' : 'fiveHour';
      const item = { fraction: frac, percentage: Math.round(frac * 100), resetTime: tsToIso(qi.resetTime) };
      if (!pools[kind][winKey] || frac < pools[kind][winKey].fraction) {
        pools[kind][winKey] = item;
      }
    }
    return pools;
  }

  function formatTokensCompact(n) {
    if (!Number.isFinite(n) || n < 0) return '0';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
  }

  function buildContextSegments(cwu, metaGroups, usedTokens, maxTokens, toolSteps, modelSteps) {
    const liveGroups = Array.isArray(cwu?.tokenGroups) ? cwu.tokenGroups : [];
    const detailedGroups = Array.isArray(metaGroups) ? metaGroups : [];
    const safeMax = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : 512000;

    // 把 liveGroups（最新各分组总 token）和 detailedGroups（带子项 children 明细）精准合并
    const detailByType = new Map();
    const detailByName = new Map();
    for (const g of detailedGroups) {
      if (!g || typeof g !== 'object') continue;
      if (g.type !== undefined && g.type !== null) detailByType.set(Number(g.type), g);
      if (g.name) detailByName.set(String(g.name).trim().toLowerCase(), g);
    }

    let merged = [];
    if (liveGroups.length > 0) {
      for (const lg of liveGroups) {
        if (!lg || typeof lg !== 'object') continue;
        const t = lg.type !== undefined && lg.type !== null ? Number(lg.type) : null;
        const nm = String(lg.name || '').trim().toLowerCase();
        const dg = (t !== null && detailByType.get(t)) || detailByName.get(nm) || null;
        const tokens = toNum(lg.numTokens) || 0;
        const children = Array.isArray(lg.children) && lg.children.length ? lg.children : (Array.isArray(dg?.children) ? dg.children : []);
        merged.push({ name: String(lg.name || dg?.name || ''), type: t, tokens, children });
      }
    } else if (detailedGroups.length > 0) {
      for (const dg of detailedGroups) {
        if (!dg || typeof dg !== 'object') continue;
        merged.push({
          name: String(dg.name || ''),
          type: dg.type !== undefined && dg.type !== null ? Number(dg.type) : null,
          tokens: toNum(dg.numTokens) || 0,
          children: Array.isArray(dg.children) ? dg.children : [],
        });
      }
    }

    const segments = [];
    if (merged.length > 0) {
      const extParts = [];
      let extTokens = 0;
      let otherTokens = 0;
      const otherParts = [];

      const topChildrenSummary = (children, limit = 3) => {
        const list = (Array.isArray(children) ? children : [])
          .map((ch) => ({ name: String(ch?.name || '').trim(), tok: toNum(ch?.numTokens) || 0 }))
          .filter((x) => x.name && x.tok > 0)
          .sort((a, b) => b.tok - a.tok);
        if (!list.length) return '';
        return list.slice(0, limit).map((x) => `${x.name} ${formatTokensCompact(x.tok)}`).join(' · ');
      };

      let chatGroup = null;
      for (const g of merged) {
        if (g.tokens <= 0) continue;
        const low = g.name.toLowerCase();
        const t = g.type;

        if (t === 1 || low === 'system prompt' || low === 'system') {
          const sub = topChildrenSummary(g.children, 3);
          segments.push({
            id: 'system',
            label: '系统提示',
            colorVar: '--seg-system',
            tokens: g.tokens,
            detail: sub ? `主要组成：${sub}` : '内置系统指令与环境上下文',
          });
        } else if (t === 3 || low === 'rules' || low.includes('rule')) {
          segments.push({
            id: 'rules',
            label: '用户规则',
            colorVar: '--seg-rules',
            tokens: g.tokens,
            detail: '全局规则与工作区约束（GEMINI.md / Rules）',
          });
        } else if (t === 5 || low === 'skills' || low.includes('skill')) {
          segments.push({
            id: 'skills',
            label: '技能指令',
            colorVar: '--seg-skills',
            tokens: g.tokens,
            detail: '已加载的技能索引与触发说明',
          });
        } else if (t === 4 || t === 6 || t === 9 || low.includes('mcp') || low.includes('subagent') || low.includes('plugin')) {
          extTokens += g.tokens;
          const shortName = t === 6 || low.includes('subagent') ? '子代理' : t === 9 || low.includes('plugin') ? '插件' : 'MCP';
          extParts.push(`${shortName} ${formatTokensCompact(g.tokens)}`);
        } else if (t === 2 || low === 'tools' || low === 'tool definitions') {
          const cnt = Array.isArray(g.children) ? g.children.length : 0;
          const sub = topChildrenSummary(g.children, 3);
          segments.push({
            id: 'tools',
            label: '工具定义',
            colorVar: '--seg-tools',
            tokens: g.tokens,
            detail: cnt > 0 ? `共 ${cnt} 个工具 · 占大头：${sub}` : '内置工具声明与参数说明',
          });
        } else if (t === 7 || low === 'chat messages' || low === 'messages' || low === 'conversation') {
          chatGroup = g;
        } else {
          otherTokens += g.tokens;
          otherParts.push(`${g.name || '其他'} ${formatTokensCompact(g.tokens)}`);
        }
      }

      if (extTokens > 0) {
        segments.push({
          id: 'extensions',
          label: '扩展 / 子代理 / MCP',
          colorVar: '--seg-ext',
          tokens: extTokens,
          detail: extParts.join(' · '),
        });
      }

      if (chatGroup && chatGroup.tokens > 0) {
        const kids = Array.isArray(chatGroup.children) ? chatGroup.children : [];
        if (kids.length > 0) {
          const buckets = {
            compact: { tok: 0, count: 0 },
            user: { tok: 0, count: 0 },
            assistant: { tok: 0, count: 0 },
            toolOut: { tok: 0, count: 0 },
            sysMsg: { tok: 0, count: 0 },
          };
          let rawSum = 0;
          for (const ch of kids) {
            const tok = toNum(ch?.numTokens) || 0;
            if (tok <= 0) continue;
            rawSum += tok;
            const nm = String(ch?.name || '').toUpperCase();
            if (nm.includes('CHECKPOINT') || nm.includes('COMPACT') || nm.includes('SUMMARY')) {
              buckets.compact.tok += tok;
              buckets.compact.count++;
            } else if (nm.includes('USER_INPUT') || nm.includes('USER')) {
              buckets.user.tok += tok;
              buckets.user.count++;
            } else if (nm.includes('PLANNER_RESPONSE') || nm.includes('ASSISTANT') || nm.includes('MODEL')) {
              buckets.assistant.tok += tok;
              buckets.assistant.count++;
            } else if (nm.includes('SYSTEM_MESSAGE') || nm.includes('ERROR_MESSAGE')) {
              buckets.sysMsg.tok += tok;
              buckets.sysMsg.count++;
            } else {
              // GENERIC / VIEW_FILE / RUN_COMMAND / CODE_ACTION / INVOKE_SUBAGENT 等均为工具调用返回结果
              buckets.toolOut.tok += tok;
              buckets.toolOut.count++;
            }
          }

          // 若实时总量（liveCwu）与最近一次 LLM 调用的 children 之和有微小差值，按比例对齐到实时总量
          const scale = rawSum > 0 ? chatGroup.tokens / rawSum : 1;
          const scaled = (v) => Math.round(v * scale);

          if (buckets.compact.tok > 0) {
            segments.push({
              id: 'compact',
              label: '压缩摘要',
              colorVar: '--seg-compact',
              tokens: scaled(buckets.compact.tok),
              detail: `历史会话 /compact 压缩检查点（${buckets.compact.count} 处）`,
            });
          }
          if (buckets.user.tok > 0) {
            segments.push({
              id: 'user',
              label: '用户输入',
              colorVar: '--seg-user',
              tokens: scaled(buckets.user.tok),
              detail: `当前上下文内共 ${buckets.user.count} 条用户消息与附件`,
            });
          }
          if (buckets.assistant.tok > 0) {
            segments.push({
              id: 'assistant',
              label: 'AI 回复与思考',
              colorVar: '--seg-ai',
              tokens: scaled(buckets.assistant.tok),
              detail: `当前上下文内共 ${buckets.assistant.count} 轮回复与思考过程`,
            });
          }
          if (buckets.toolOut.tok > 0) {
            segments.push({
              id: 'tool_out',
              label: '工具执行输出',
              colorVar: '--seg-toolout',
              tokens: scaled(buckets.toolOut.tok),
              detail: `文件读取、命令执行与工具返回（共 ${buckets.toolOut.count} 步）`,
            });
          }
          if (buckets.sysMsg.tok > 0) {
            otherTokens += scaled(buckets.sysMsg.tok);
            otherParts.push(`系统通知 ${formatTokensCompact(scaled(buckets.sysMsg.tok))}（${buckets.sysMsg.count} 条）`);
          }
        } else {
          segments.push({
            id: 'chat',
            label: '会话消息',
            colorVar: '--seg-ai',
            tokens: chatGroup.tokens,
            detail: '用户提问、AI 回复与工具输出合计',
          });
        }
      }

      if (otherTokens > 0) {
        segments.push({
          id: 'other',
          label: '系统通知 / 其他',
          colorVar: '--seg-other',
          tokens: otherTokens,
          detail: otherParts.join(' · ') || '其余系统状态与杂项上下文',
        });
      }
    }

    // 兜底：若页面暂未暴露官方 tokenBreakdown，回退 3 段估算并如实标注
    if (!segments.length && Number.isFinite(usedTokens) && usedTokens > 0) {
      const usedFrac = Math.max(0, Math.min(1, usedTokens / safeMax));
      const sysTok = Math.round(safeMax * Math.min(usedFrac * 0.34, Math.max(0.02, Math.min(0.12, 14000 / safeMax))));
      const remTok = Math.max(0, usedTokens - sysTok);
      const toolShare = toolSteps + modelSteps > 0 ? Math.max(0.16, Math.min(0.42, toolSteps / (toolSteps + modelSteps))) : 0.24;
      const toolTok = Math.round(remTok * toolShare);
      const msgTok = Math.max(0, remTok - toolTok);
      if (sysTok > 0) segments.push({ id: 'system', label: '系统与规则', colorVar: '--seg-system', tokens: sysTok, detail: '估算占比（待模型首轮返回精确明细）' });
      if (msgTok > 0) segments.push({ id: 'chat', label: '对话消息', colorVar: '--seg-ai', tokens: msgTok, detail: '估算占比（待模型首轮返回精确明细）' });
      if (toolTok > 0) segments.push({ id: 'tool_out', label: '工具输出', colorVar: '--seg-toolout', tokens: toolTok, detail: '估算占比（待模型首轮返回精确明细）' });
    }

    const totalFromSegs = segments.reduce((sum, s) => sum + s.tokens, 0);
    const usedDenom = totalFromSegs > 0 ? totalFromSegs : (Number.isFinite(usedTokens) && usedTokens > 0 ? usedTokens : 1);
    return segments.map((s) => ({
      ...s,
      pctOfMax: (s.tokens / safeMax) * 100,
      pctOfUsed: (s.tokens / usedDenom) * 100,
    }));
  }

  function parseTrajectoryStats(t, liveState, domModelFallback) {
    const traj = (t && t.trajectory) || {};
    const gms = Array.isArray(traj.generatorMetadata) ? traj.generatorMetadata : [];
    const steps = Array.isArray(traj.steps) ? traj.steps : [];

    // 1. 上下文窗口占用（优先 AgentManager 实时内存态）
    let usedTokens = null;
    let maxTokens = null;
    const cwu = liveState?.contextWindowUsage || t?.contextWindowUsage || traj?.contextWindowUsage;
    if (cwu) {
      usedTokens = toNum(cwu.estimatedTokensUsed);
      maxTokens = toNum(cwu.maxContextTokens);
    }

    let modelName = '';
    let latestTtft = null;
    let latestTps = null;
    let totalOutForTps = 0;
    let totalStreamSec = 0;
    let totalCacheRead = 0;
    let totalInputAll = 0;
    let toolSteps = 0;
    let modelSteps = 0;
    let latestMetaGroups = null;

    for (const s of steps) {
      const sc = s?.step?.case || '';
      if (s?.metadata?.toolCall || /tool|command|browser/i.test(sc)) toolSteps++;
      else if (sc === 'plannerResponse') modelSteps++;
    }

    for (let i = 0; i < gms.length; i++) {
      const g = gms[i];
      const cm = (g?.metadata?.case === 'chatModel' ? g.metadata.value : null) || g?.chatModel;
      if (!cm) continue;

      const csmCw = cm.chatStartMetadata?.contextWindowMetadata;
      if (csmCw) {
        if (Array.isArray(csmCw.tokenBreakdown?.groups) && csmCw.tokenBreakdown.groups.length > 0) {
          latestMetaGroups = csmCw.tokenBreakdown.groups;
        }
        if (usedTokens === null) {
          const est = toNum(csmCw.estimatedTokensUsed ?? csmCw.tokenBreakdown?.totalTokens);
          const mx = toNum(csmCw.maxContextTokens);
          if (est !== null) usedTokens = est;
          if (mx !== null && mx > 0) maxTokens = mx;
        }
      }

      const rawModel =
        cm.modelDisplayName ||
        cm.responseModel ||
        (cm.model !== undefined ? cachedModelLabels.get(String(cm.model)) : '') ||
        '';
      if (rawModel) modelName = formatModelName(String(rawModel));

      const u = cm.usage;
      if (u) {
        const inp = toNum(u.inputTokens) || 0;
        const out = toNum(u.outputTokens) || 0;
        const cRead = toNum(u.cacheReadTokens) || 0;
        const cWrite = toNum(u.cacheWriteTokens) || 0;
        const sumInp = inp + cRead + cWrite;
        if (sumInp > 0) {
          totalInputAll += sumInp;
          totalCacheRead += cRead;
        }
        const ttft = durToSec(cm.timeToFirstToken);
        if (ttft !== null && ttft > 0) latestTtft = ttft;
        const streamDur = durToSec(cm.streamingDuration);
        if (streamDur !== null && streamDur > 0.05 && out > 0) {
          latestTps = out / streamDur;
          totalOutForTps += out;
          totalStreamSec += streamDur;
        }
      }
    }

    // 兜底读最新上下文容量
    if (!maxTokens || maxTokens <= 0) maxTokens = 512000;
    if (usedTokens === null && gms.length > 0) {
      const last = gms[gms.length - 1];
      const cm = (last?.metadata?.case === 'chatModel' ? last.metadata.value : null) || last?.chatModel;
      const u = cm?.usage;
      if (u) {
        usedTokens = (toNum(u.inputTokens) || 0) + (toNum(u.cacheReadTokens) || 0) + (toNum(u.cacheWriteTokens) || 0);
      }
    }

    const usedFraction = usedTokens !== null ? Math.max(0, Math.min(1, usedTokens / maxTokens)) : 0;
    const avgTps = totalStreamSec > 0.05 ? totalOutForTps / totalStreamSec : latestTps;
    const cacheHitRate = totalInputAll > 0 ? totalCacheRead / totalInputAll : null;
    const segments = buildContextSegments(cwu, latestMetaGroups, usedTokens, maxTokens, toolSteps, modelSteps);

    return {
      usedTokens,
      maxTokens,
      usedFraction,
      segments,
      model: modelName || domModelFallback || '—',
      ttftSeconds: latestTtft,
      tps: avgTps,
      latestTps,
      cacheHitRate,
    };
  }

  // ── 样式（Shadow DOM 完全隔离，自动深浅色跟随） ──
  const RING_CSS = `
    :host, *, *::before, *::after { box-sizing: border-box; }
    :host {
      --bg-hover: rgba(15, 23, 42, 0.06);
      --ok: #16a34a;
      --warn: #d97706;
      --err: #dc2626;
      --arc-track: #d4d4d8;
      --arc-5h: #2563eb;
      --arc-week: #10b981;
      --core-fill: #c8c8cc;
      --tip-bg: #18181b;
      --tip-fg: #fafafa;
      display: inline-flex;
      align-items: center;
      position: relative;
      flex: 0 0 auto;
      font-family: Inter, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif;
      font-size: 12px;
      line-height: 1.4;
      user-select: none;
      z-index: 40;
      margin-left: 4px;
    }
    :host([data-theme="dark"]) {
      --bg-hover: rgba(255, 255, 255, 0.08);
      --ok: #34d399;
      --warn: #f59e0b;
      --err: #f87171;
      --arc-track: rgba(148, 163, 184, 0.24);
      --arc-5h: #38bdf8;
      --arc-week: #34d399;
      --core-fill: rgba(148, 163, 184, 0.42);
      --tip-bg: #27272a;
      --tip-fg: #f4f4f5;
    }
    .mono { font-variant-numeric: tabular-nums; }
    .trigger {
      appearance: none;
      border: 0;
      background: transparent;
      width: 26px;
      height: 26px;
      padding: 0;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      position: relative;
      transition: background 0.16s ease, transform 0.12s ease;
    }
    .trigger:hover, .trigger[aria-expanded="true"] { background: var(--bg-hover); }
    .trigger:active { transform: scale(0.95); }
    .ring-svg { width: 20px; height: 20px; display: block; overflow: visible; }
    .arc-val { transition: stroke-dashoffset 0.32s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.25s ease; }
    .core-diamond { transition: opacity 0.18s ease; }
    .trigger:hover .core-diamond { opacity: 0.92; }

    .hover-tip {
      position: absolute;
      right: 0;
      bottom: calc(100% + 8px);
      background: var(--tip-bg);
      color: var(--tip-fg);
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      pointer-events: none;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
      opacity: 0;
      transform: translateY(4px);
      transition: opacity 0.15s ease, transform 0.15s ease;
      z-index: 10001;
    }
    .hover-tip.flip-left { left: 0; right: auto; }
    .hover-tip.visible { opacity: 1; transform: translateY(0); }
    .hover-tip .tip-item { display: inline-flex; align-items: center; gap: 5px; }
    .hover-tip .tip-dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; }
    .hover-tip .tip-low { color: #f87171; font-weight: 600; }
    .hover-tip .tip-warn { color: #fbbf24; font-weight: 600; }
    .hover-tip .tip-sep { opacity: 0.45; margin: 0 6px; }
  `;

  const CSS_TEXT = `
    :host, *, *::before, *::after { box-sizing: border-box; }
    :host {
      --bg-card: #ffffff;
      --bg-subtle: #f8fafc;
      --bg-chip: #f1f5f9;
      --bg-hover: rgba(15, 23, 42, 0.06);
      --border: #e2e8f0;
      --border-soft: #eef2f6;
      --fg: #0f172a;
      --fg-muted: #64748b;
      --fg-dim: #94a3b8;
      --accent: #2563eb;
      --accent-2: #0ea5e9;
      --week-bar-1: #059669;
      --week-bar-2: #10b981;
      --ok: #16a34a;
      --warn: #d97706;
      --err: #dc2626;
      --arc-track: #d4d4d8;
      --arc-5h: #2563eb;
      --arc-week: #10b981;
      --core-fill: #c8c8cc;
      --tip-bg: #18181b;
      --tip-fg: #fafafa;
      --seg-system: #4f46e5;
      --seg-rules: #7c3aed;
      --seg-skills: #a855f7;
      --seg-ext: #db2777;
      --seg-tools: #2563eb;
      --seg-compact: #d97706;
      --seg-user: #0284c7;
      --seg-ai: #0ea5e9;
      --seg-toolout: #10b981;
      --seg-other: #64748b;
      --shadow: 0 14px 36px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06);
      position: fixed;
      inset: 0;
      pointer-events: none;
      font-family: Inter, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif;
      font-size: 12px;
      line-height: 1.4;
      color: var(--fg);
      user-select: none;
      z-index: 99980;
    }
    :host([data-theme="dark"]) {
      --bg-card: #141720;
      --bg-subtle: #10131b;
      --bg-chip: rgba(148, 163, 184, 0.14);
      --bg-hover: rgba(255, 255, 255, 0.08);
      --border: rgba(148, 163, 184, 0.18);
      --border-soft: rgba(148, 163, 184, 0.11);
      --fg: #eef2f7;
      --fg-muted: #94a3b8;
      --fg-dim: #64748b;
      --accent: #3b82f6;
      --accent-2: #38bdf8;
      --week-bar-1: #10b981;
      --week-bar-2: #34d399;
      --ok: #34d399;
      --warn: #f59e0b;
      --err: #f87171;
      --arc-track: rgba(148, 163, 184, 0.24);
      --arc-5h: #38bdf8;
      --arc-week: #34d399;
      --core-fill: rgba(148, 163, 184, 0.42);
      --tip-bg: #27272a;
      --tip-fg: #f4f4f5;
      --seg-system: #6366f1;
      --seg-rules: #8b5cf6;
      --seg-skills: #c084fc;
      --seg-ext: #f472b6;
      --seg-tools: #3b82f6;
      --seg-compact: #f59e0b;
      --seg-user: #38bdf8;
      --seg-ai: #60a5fa;
      --seg-toolout: #34d399;
      --seg-other: #94a3b8;
      --shadow: 0 18px 42px rgba(0, 0, 0, 0.5), 0 2px 10px rgba(0, 0, 0, 0.32);
    }
    [hidden] { display: none !important; }
    .mono { font-variant-numeric: tabular-nums; }

    /* 聊天栏底部唯一极简双弧圆环按钮 */
    .trigger {
      appearance: none;
      border: 0;
      background: transparent;
      width: 26px;
      height: 26px;
      padding: 0;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      position: relative;
      transition: background 0.16s ease, transform 0.12s ease;
    }
    .trigger:hover, .trigger[aria-expanded="true"] {
      background: var(--bg-hover);
    }
    .trigger:active { transform: scale(0.95); }
    .ring-svg { width: 20px; height: 20px; display: block; overflow: visible; }
    .arc-val { transition: stroke-dashoffset 0.32s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.25s ease; }
    .core-diamond { transition: opacity 0.18s ease; }
    .trigger:hover .core-diamond { opacity: 0.92; }

    /* 鼠标悬停黑底白字圆角胶囊（复刻用户图 2） */
    .hover-tip {
      position: absolute;
      right: 0;
      bottom: calc(100% + 8px);
      background: var(--tip-bg);
      color: var(--tip-fg);
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      pointer-events: none;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
      opacity: 0;
      transform: translateY(4px);
      transition: opacity 0.15s ease, transform 0.15s ease;
      z-index: 10001;
    }
    .hover-tip.visible {
      opacity: 1;
      transform: translateY(0);
    }
    .hover-tip .tip-item { display: inline-flex; align-items: center; gap: 5px; }
    .hover-tip .tip-dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; }
    .hover-tip .tip-low { color: #f87171; font-weight: 600; }
    .hover-tip .tip-warn { color: #fbbf24; font-weight: 600; }
    .hover-tip .tip-sep { opacity: 0.45; margin: 0 6px; }

    /* 主弹出详细窗口（挂载于 document.body 顶层，避免被滚动到底按钮遮挡或窄侧边栏裁切） */
    .popover {
      position: fixed;
      left: 12px;
      bottom: 56px;
      width: min(408px, calc(100vw - 24px));
      max-height: calc(100vh - 64px);
      overflow-y: auto;
      pointer-events: auto;
      background: var(--bg-card);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 14px;
      box-shadow: var(--shadow);
      z-index: 99981;
      transform-origin: bottom right;
      animation: popIn 0.16s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .ctx-title-wrap {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .ctx-scope-pill {
      display: inline-flex;
      align-items: center;
      padding: 0 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      background: var(--bg-chip);
      color: var(--fg-muted);
      line-height: 1.55;
      flex: 0 0 auto;
    }
    @keyframes popIn {
      from { opacity: 0; transform: translateY(6px) scale(0.97); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    .sec { padding: 12px 14px; }
    .sec + .sec { border-top: 1px solid var(--border-soft); }

    /* 区块 1：上下文窗口 */
    .ctx-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .ctx-title { font-size: 13px; font-weight: 600; color: var(--fg); }
    .cur-user {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      max-width: 240px;
      font-size: 11.5px;
      color: var(--fg-muted);
    }
    .cur-email { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .live-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--ok);
      flex: 0 0 auto;
    }

    .ctx-big { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.25; }
    .ctx-sub { font-size: 12px; color: var(--fg-muted); margin-top: 2px; }

    .ctx-track-wrap {
      position: relative;
      margin: 9px 0 6px;
    }
    .ctx-track {
      position: relative;
      height: 9px;
      border-radius: 999px;
      background: var(--bg-chip);
      overflow: hidden;
      display: flex;
      align-items: stretch;
      gap: 1.5px;
      padding: 1px;
    }
    .ctx-seg {
      height: 100%;
      border-radius: 999px;
      flex: 0 1 auto;
      min-width: 4px;
      cursor: pointer;
      transition: width 0.28s ease, opacity 0.14s ease, filter 0.14s ease;
    }
    .ctx-free-seg {
      flex: 1 1 0;
      min-width: 0;
      height: 100%;
      border-radius: 999px;
      cursor: pointer;
    }
    .ctx-track.has-hover .ctx-seg:not(.is-hovered) { opacity: 0.42; }
    .ctx-seg.is-hovered { filter: brightness(1.12); }
    .ctx-mark85 {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 85%;
      width: 1.5px;
      background: var(--warn);
      opacity: 0.78;
      pointer-events: none;
    }
    /* 上下文细分条悬停即时明细浮层（向下方展开，避免遮挡上方总用量与邮箱标题） */
    .ctx-seg-tip {
      position: absolute;
      top: calc(100% + 7px);
      left: 0;
      background: var(--tip-bg);
      color: var(--tip-fg);
      border-radius: 9px;
      padding: 7px 10px;
      min-width: 196px;
      max-width: 356px;
      pointer-events: none;
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.26);
      opacity: 0;
      transform: translateY(-4px);
      transition: opacity 0.12s ease, transform 0.12s ease;
      z-index: 30;
    }
    .ctx-seg-tip.visible {
      opacity: 1;
      transform: translateY(0);
    }
    .ctx-seg-tip-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
    }
    .ctx-seg-tip-name {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .ctx-seg-tip-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex: 0 0 auto;
    }
    .ctx-seg-tip-val {
      opacity: 0.94;
      font-weight: 600;
    }
    .ctx-seg-tip-sub {
      margin-top: 3px;
      font-size: 10.5px;
      line-height: 1.35;
      color: rgba(250, 250, 250, 0.74);
      word-break: break-word;
    }
    .ctx-bar-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      margin-bottom: 8px;
    }
    .ctx-bar-foot .dim { color: var(--fg-muted); }

    .kv-list { display: flex; flex-direction: column; gap: 5px; }
    .kv-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; }
    .kv-k { color: var(--fg-muted); flex: 0 0 auto; }
    .kv-v { font-weight: 500; color: var(--fg); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* 区块 2：整体可点击切换块（点击即在 Gemini <-> Claude 间切换，固定宽度对齐） */
    .sec-pool-wrap { padding: 10px 12px; border-top: 1px solid var(--border-soft); }
    .pool-card {
      width: 100%;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      cursor: pointer;
      transition: background 0.16s ease, border-color 0.16s ease, transform 0.1s ease;
      text-align: left;
      font: inherit;
      color: inherit;
      display: block;
    }
    .pool-card:hover {
      background: var(--bg-hover);
      border-color: var(--accent);
    }
    .pool-card:active { transform: scale(0.992); }
    .pool-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 9px;
    }
    .pool-left { display: inline-flex; align-items: center; gap: 7px; }
    .pool-name { font-size: 13px; font-weight: 600; }
    .pace-pill {
      padding: 1px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      border: 1px solid var(--ok);
      color: var(--ok);
      line-height: 1.5;
    }
    .pace-pill[data-lvl="warn"] { border-color: var(--warn); color: var(--warn); }
    .pace-pill[data-lvl="low"] { border-color: var(--err); color: var(--err); }
    .pace-pill[data-lvl="idle"] { border-color: var(--border); color: var(--fg-muted); }

    .pool-switch-hint {
      font-size: 11px;
      color: var(--fg-muted);
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex: 0 0 auto;
    }
    .pool-card:hover .pool-switch-hint { color: var(--accent); }

    .q-rows { display: flex; flex-direction: column; gap: 7px; }
    .q-row {
      display: grid;
      grid-template-columns: 48px 1fr 94px;
      align-items: center;
      gap: 10px;
      font-size: 12px;
    }
    .q-lbl { color: var(--fg-muted); white-space: nowrap; }
    .q-bar {
      height: 6px;
      border-radius: 999px;
      background: var(--bg-chip);
      overflow: hidden;
    }
    .q-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--accent), var(--accent-2));
      transition: width 0.3s ease;
    }
    .q-fill.week-bar {
      background: linear-gradient(90deg, var(--week-bar-1), var(--week-bar-2));
    }
    .q-fill[data-lvl="warn"] { background: linear-gradient(90deg, #d97706, #f59e0b); }
    .q-fill[data-lvl="low"] { background: linear-gradient(90deg, #dc2626, #f87171); }
    .q-val {
      width: 94px;
      font-weight: 500;
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--fg);
    }
    .q-val.dim { color: var(--fg-dim); font-weight: 400; }
    .pool-note {
      margin-top: 7px;
      font-size: 11px;
      line-height: 1.4;
      color: var(--fg-muted);
      text-align: left;
    }

    /* Google 403 账号安全核验提示条 */
    .val-banner {
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px solid rgba(217, 119, 6, 0.42);
      background: rgba(217, 119, 6, 0.09);
      color: var(--warn);
      font-size: 11.5px;
      line-height: 1.45;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .val-banner-text { flex: 1 1 auto; min-width: 0; }
    .val-banner-btn {
      appearance: none;
      border: 1px solid rgba(217, 119, 6, 0.45);
      background: var(--bg-card);
      color: var(--warn);
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 6px;
      cursor: pointer;
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .val-banner-btn:hover { background: var(--bg-hover); }

    /* 区块 3：其他账号（收起左边带刷新全部，套餐分图标放邮箱前） */
    .others-wrap {
      border-top: 1px solid var(--border-soft);
      background: var(--bg-subtle);
    }
    .others-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 14px;
      font-size: 12px;
    }
    .others-meta {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--fg-muted);
      min-width: 0;
    }
    .others-sync {
      font-size: 11px;
      color: var(--fg-dim);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .others-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    }
    .btn-mini {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--fg);
      font: inherit;
      font-size: 11.5px;
      padding: 2px 8px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .btn-mini:hover:not(:disabled) { background: var(--bg-hover); }
    .btn-mini:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-toggle {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--fg-muted);
      font: inherit;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 3px;
      cursor: pointer;
    }
    .btn-toggle:hover { color: var(--fg); }
    .ico-refresh { width: 12px; height: 12px; display: block; }
    .ico-chev { width: 13px; height: 13px; display: block; transition: transform 0.18s ease; }
    .ico-chev.up { transform: rotate(180deg); }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .spinning { animation: spin 0.72s linear infinite; }

    .others-list {
      border-top: 1px solid var(--border-soft);
      max-height: 220px;
      overflow-y: auto;
    }
    .acc-row {
      padding: 8px 14px;
      border-bottom: 1px solid var(--border-soft);
      font-size: 12px;
    }
    .acc-row:last-child { border-bottom: 0; }
    .acc-main {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .acc-left {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .acc-email {
      color: var(--fg);
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .acc-flag {
      font-size: 10.5px;
      font-weight: 600;
      padding: 0 4px;
      border-radius: 4px;
      flex: 0 0 auto;
    }
    .acc-flag.err { color: var(--err); background: rgba(220, 38, 38, 0.12); }
    .acc-flag.warn { color: var(--warn); background: rgba(217, 119, 6, 0.12); }

    /* 套餐分图标徽章（置于邮箱前面） */
    .tier-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 5px;
      border-radius: 5px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.02em;
      line-height: 1.4;
      flex: 0 0 auto;
    }
    .tier-ico { width: 10px; height: 10px; display: block; flex: 0 0 auto; }
    .tier-free {
      background: rgba(100, 116, 139, 0.14);
      color: #64748b;
    }
    :host([data-theme="dark"]) .tier-free {
      background: rgba(148, 163, 184, 0.18);
      color: #cbd5e1;
    }
    .tier-pro {
      background: rgba(37, 99, 235, 0.12);
      color: #2563eb;
    }
    :host([data-theme="dark"]) .tier-pro {
      background: rgba(59, 130, 246, 0.22);
      color: #60a5fa;
    }
    .tier-ultra5x {
      background: rgba(124, 58, 237, 0.13);
      color: #7c3aed;
    }
    :host([data-theme="dark"]) .tier-ultra5x {
      background: rgba(139, 92, 246, 0.24);
      color: #c4b5fd;
    }
    .tier-ultra20x {
      background: rgba(217, 119, 6, 0.16);
      color: #b45309;
      border: 1px solid rgba(217, 119, 6, 0.32);
    }
    :host([data-theme="dark"]) .tier-ultra20x {
      background: rgba(245, 158, 11, 0.22);
      color: #fcd34d;
      border: 1px solid rgba(251, 191, 36, 0.35);
    }
    .tier-team {
      background: rgba(13, 148, 136, 0.13);
      color: #0f766e;
    }
    :host([data-theme="dark"]) .tier-team {
      background: rgba(20, 184, 166, 0.22);
      color: #5eead4;
    }
    .tier-team_premium {
      background: rgba(79, 70, 229, 0.12);
      color: #4338ca;
      border: 1px solid rgba(79, 70, 229, 0.28);
    }
    :host([data-theme="dark"]) .tier-team_premium {
      background: rgba(99, 102, 241, 0.24);
      color: #c7d2fe;
      border: 1px solid rgba(129, 140, 248, 0.35);
    }

    .acc-right {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: 0 0 auto;
    }
    /* 其他账号固定宽度双格额度块：100% 与 1% 永远对齐等长（8+54+4+50+8 = 124px） */
    .acc-q-box {
      display: inline-grid;
      grid-template-columns: 54px 50px;
      align-items: center;
      gap: 4px;
      width: 124px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border-soft);
      flex: 0 0 124px;
    }
    .acc-q {
      font-size: 11px;
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
    }
    .acc-q.ok { color: var(--ok); }
    .acc-q.warn { color: var(--warn); }
    .acc-q.low { color: var(--err); }
    .acc-q.dim { color: var(--fg-muted); }
    .acc-q-team { grid-column: 1 / -1; text-align: center; }

    .btn-ico {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--fg-muted);
      width: 22px;
      height: 22px;
      padding: 0;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .btn-ico:hover:not(:disabled) { background: var(--bg-hover); color: var(--fg); }
    .btn-ico:disabled { opacity: 0.45; cursor: not-allowed; }

    /* 切换账号行内二次确认 */
    .switch-confirm {
      margin-top: 7px;
      padding-top: 7px;
      border-top: 1px dashed var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
    }
    .switch-warn { color: var(--warn); }
    .switch-btns { display: inline-flex; gap: 6px; flex: 0 0 auto; }
    .btn-primary {
      appearance: none;
      border: 0;
      background: var(--accent);
      color: #ffffff;
      font: inherit;
      font-size: 11.5px;
      font-weight: 600;
      padding: 2px 9px;
      border-radius: 6px;
      cursor: pointer;
    }
    .btn-primary:hover { filter: brightness(1.08); }

    .hot-pill {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--fg-muted);
      font: inherit;
      font-size: 11px;
      font-weight: 500;
      padding: 1px 7px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .hot-pill:hover { background: var(--bg-hover); color: var(--fg); }
    .hot-pill[aria-pressed="true"] {
      color: var(--ok);
      border-color: color-mix(in srgb, var(--ok) 40%, var(--border));
      background: color-mix(in srgb, var(--ok) 10%, var(--bg-card));
    }
    .hot-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
      opacity: 0.45;
    }
    .hot-pill[aria-pressed="true"] .hot-dot { opacity: 1; }

    .switch-status-bar {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 7px 14px;
      border-top: 1px solid var(--border-soft);
      font-size: 11.5px;
      line-height: 1.4;
      color: var(--accent);
      background: color-mix(in srgb, var(--accent) 7%, var(--bg-card));
    }
    .switch-status-bar.err {
      color: var(--err);
      background: color-mix(in srgb, var(--err) 8%, var(--bg-card));
    }
    .switch-status-bar.ok {
      color: var(--ok);
      background: color-mix(in srgb, var(--ok) 8%, var(--bg-card));
    }
    .switch-spinner {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      border: 1.8px solid currentColor;
      border-right-color: transparent;
      flex: 0 0 auto;
      animation: agy-spin 0.75s linear infinite;
    }
    @keyframes agy-spin { to { transform: rotate(360deg); } }

    .empty-msg {
      padding: 12px 14px;
      text-align: center;
      color: var(--fg-muted);
      font-size: 11.5px;
    }
    .others-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 14px 8px;
      border-top: 1px solid var(--border-soft);
      font-size: 11px;
      color: var(--fg-dim);
    }
    .others-foot-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    }
    .btn-link {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--accent);
      font: inherit;
      font-size: 11px;
      font-weight: 500;
      padding: 1px 4px;
      border-radius: 5px;
      cursor: pointer;
    }
    .btn-link:hover { background: var(--bg-hover); }
  `;

  // ── 主题检测 ──
  function detectLightTheme() {
    const de = document.documentElement;
    const body = document.body;
    const prismAttr = de?.getAttribute?.('data-ag-cs-theme');
    if (prismAttr === 'light') return true;
    if (prismAttr === 'dark') return false;
    const cls = `${de?.className || ''} ${body?.className || ''}`;
    if (/(?:^|\s)(?:light|theme-light|light-theme|vs)(?:\s|$)/i.test(cls)) return true;
    if (/(?:^|\s)(?:dark|theme-dark|dark-theme|vs-dark)(?:\s|$)/i.test(cls)) return false;
    try {
      const bg = getComputedStyle(body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum > 140;
      }
    } catch {}
    return false;
  }

  function levelFromFraction(f) {
    if (f === null || f === undefined || !Number.isFinite(f)) return 'idle';
    if (f <= 0.15) return 'low';
    if (f <= 0.35) return 'warn';
    return 'ok';
  }

  function arcColorFromFraction(f, isWeekly) {
    const lvl = levelFromFraction(f);
    if (lvl === 'low') return 'var(--err)';
    if (lvl === 'warn') return 'var(--warn)';
    return isWeekly ? 'var(--arc-week)' : 'var(--arc-5h)';
  }

  // 上半弧：215° -> 325°（110° 顺时针，弧长 ≈ 17.28）
  // 下半弧：160° -> 20° 穿过 180°？注意极坐标 0°=正上(12点)，90°=正右(3点)，180°=正下(6点)，270°=正左(9点)
  // 复刻用户图 1：
  //   上半弧：从 305°（约 10点钟）顺时针到 55°（约 2点钟），总角 110°，r=9，弧长 = 9 * 110 * PI / 180 = 17.2788
  //   下半弧：从 268°（约 9点钟）逆时针经过 180°（6点钟）到 92°（约 3点钟），总角 176°，r=9，弧长 = 9 * 176 * PI / 180 = 27.6460
  const TOP_ARC_D = arcPath(12, 12, 9, 305, 55, 1);
  const TOP_ARC_LEN = (9 * 110 * Math.PI) / 180;
  const BOT_ARC_D = arcPath(12, 12, 9, 268, 92, 0);
  const BOT_ARC_LEN = (9 * 176 * Math.PI) / 180;

  // ── 组件控制器 ──
  function createController() {
    const state = {
      open: false,
      othersOpen: false,
      pool: 'gemini',
      userSelectedPool: false,
      liveEmail: '',
      liveName: '',
      liveTierId: '',
      liveTierName: '',
      liveTier: null,
      liveValidation: null,
      livePools: {
        gemini: { displayName: 'Gemini', fiveHour: null, weekly: null },
        claude: { displayName: 'Claude', fiveHour: null, weekly: null },
      },
      ctx: {
        usedTokens: null,
        maxTokens: 512000,
        usedFraction: 0,
        segments: [],
        model: '—',
        ttftSeconds: null,
        tps: null,
        latestTps: null,
        cacheHitRate: null,
      },
      hoveredSegId: '',
      accounts: [],
      accountsFetchedAt: 0,
      accountsError: '',
      kernelSource: '',
      refreshingAll: false,
      refreshingId: '',
      confirmSwitchId: '',
      confirmMultiWinId: '',
      confirmMultiWinCount: 0,
      switchingAccountId: '',
      switchStatusMsg: '',
      lastLiveQuotaAt: 0,
    };

    let destroyed = false;
    let popHostEl = null;
    let popShadow = null;
    let refs = null;
    let drawer = null;
    let pollTimer = null;
    let countdownTickTimer = null;
    let mountObserver = null;
    let themeObserver = null;
    let livePollSeq = 0;
    let hotReloadPollSeq = 0;
    let hotReloadPollTimer = null;
    let activeAnchorEl = null;
    let activeScope = 'main';
    let lastActiveCid = '';
    let lastCtxTrackKey = '';
    let lastOthersKey = '';
    let lastReportedLiveTierKey = '';
    let lastLiveSyncSig = '';
    let lastLiveSyncAt = 0;
    let liveSyncInFlight = false;
    let hotReloadFallback = false;
    let lastForcedLiveQuotaAt = 0;
    let forcedLiveQuotaInFlight = false;
    let lastExpiredForceSig = '';
    const ACTIVE_FORCE_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
    const OPEN_FORCE_REFRESH_COOLDOWN_MS = 5000;
    let lastExpiredForceAt = 0;
    let expiredForceAttempt = 0;
    const mounts = new Map(); // anchorEl -> { anchorEl, hostEl, shadow, trigger, hoverTip, topArcVal, botArcVal, scope }
    const cleanups = [];

    function on(target, evt, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(evt, fn, opts);
      cleanups.push(() => {
        try { target.removeEventListener(evt, fn, opts); } catch {}
      });
    }

    function getActiveMountEntry() {
      if (activeAnchorEl && mounts.has(activeAnchorEl)) {
        const entry = mounts.get(activeAnchorEl);
        if (entry?.hostEl?.isConnected) return entry;
      }
      for (const entry of mounts.values()) {
        if (entry?.hostEl?.isConnected && (entry.scope === 'main' || entry.scope === 'home')) return entry;
      }
      for (const entry of mounts.values()) {
        if (entry?.hostEl?.isConnected) return entry;
      }
      return null;
    }

    function syncTheme() {
      const theme = detectLightTheme() ? 'light' : 'dark';
      if (popHostEl) popHostEl.setAttribute('data-theme', theme);
      for (const entry of mounts.values()) {
        entry.hostEl?.setAttribute('data-theme', theme);
      }
      drawer?.syncTheme?.();
    }

    function getCurrentAccountMeta() {
      const emailLow = String(state.liveEmail || '').toLowerCase();
      if (emailLow) {
        // 严格只匹配真实当前登录邮箱；若当前账号未导入 agy-switch，绝不误拿其他 is_current 账号顶替
        return state.accounts.find((a) => a.email.toLowerCase() === emailLow) || null;
      }
      return state.accounts.find((a) => a.isCurrent) || null;
    }

    function getOtherAccounts() {
      const emailLow = String(state.liveEmail || '').toLowerCase();
      if (emailLow) {
        return state.accounts.filter((a) => a.email.toLowerCase() !== emailLow);
      }
      const cur = state.accounts.find((a) => a.isCurrent) || null;
      return cur ? state.accounts.filter((a) => a.id !== cur.id) : state.accounts.slice();
    }

    function mergePoolForDisplay(liveP, cachedP, { isTeam = false, nowMs = Date.now() } = {}) {
      const hasLive5 = Boolean(liveP?.fiveHour && Number.isFinite(liveP.fiveHour.fraction));
      const hasLiveW = Boolean(liveP?.weekly && Number.isFinite(liveP.weekly.fraction));
      const dispLive = resolveDisplayPool(liveP, { isLive: true, isTeam, nowMs });
      const dispCached = resolveDisplayPool(cachedP, { isLive: false, isTeam, nowMs });
      return {
        fiveHour: hasLive5 ? dispLive.fiveHour : dispCached.fiveHour,
        weekly: hasLiveW ? dispLive.weekly : dispCached.weekly,
        note: dispLive.note || dispCached.note || '',
      };
    }

    function getActivePoolData() {
      const curAcc = getCurrentAccountMeta();
      const liveP = state.livePools[state.pool];
      const cachedP = curAcc?.pools?.[state.pool];
      const isTeam = Boolean(state.liveTier?.isTeam || curAcc?.tier?.isTeam);
      return {
        ...mergePoolForDisplay(liveP, cachedP, { isTeam, nowMs: Date.now() }),
        isTeam,
      };
    }

    function buildHoverTipNodes(f5, fw, c5, cw) {
      const out = [];
      const parts = [];
      if (Number.isFinite(f5)) {
        const pct = Math.round(f5 * 100);
        const lvl = levelFromFraction(f5);
        const dot = el('span', { cls: 'tip-dot' });
        dot.style.background = c5;
        parts.push(el('span', { cls: 'tip-item' }, [
          dot,
          el('span', { cls: lvl === 'low' ? 'tip-low' : lvl === 'warn' ? 'tip-warn' : '', text: `5h 剩余 ${pct}%` }),
        ]));
      }
      if (Number.isFinite(fw)) {
        const pct = Math.round(fw * 100);
        const lvl = levelFromFraction(fw);
        const dot = el('span', { cls: 'tip-dot' });
        dot.style.background = cw;
        parts.push(el('span', { cls: 'tip-item' }, [
          dot,
          el('span', { cls: lvl === 'low' ? 'tip-low' : lvl === 'warn' ? 'tip-warn' : '', text: `每周剩余 ${pct}%` }),
        ]));
      }
      if (!parts.length) {
        out.push(el('span', { text: '点击查看上下文与多账号额度' }));
      } else {
        parts.forEach((node, idx) => {
          if (idx > 0) out.push(el('span', { cls: 'tip-sep', text: '·' }));
          out.push(node);
        });
      }
      return out;
    }

    function updateRingAndTooltip() {
      if (!mounts.size) return;
      const p = getActivePoolData();
      const f5 = p.fiveHour?.fraction;
      const fw = p.weekly?.fraction;

      const p5 = Number.isFinite(f5) ? Math.max(0, Math.min(1, f5)) : 0;
      const pw = Number.isFinite(fw) ? Math.max(0, Math.min(1, fw)) : 0;

      const c5 = Number.isFinite(f5) ? arcColorFromFraction(f5, false) : 'transparent';
      const cw = Number.isFinite(fw) ? arcColorFromFraction(fw, true) : 'transparent';
      const d5 = (TOP_ARC_LEN * (1 - p5)).toFixed(2);
      const dw = (BOT_ARC_LEN * (1 - pw)).toFixed(2);

      for (const entry of mounts.values()) {
        entry.topArcVal.setAttribute('stroke-dashoffset', d5);
        entry.topArcVal.setAttribute('stroke', c5);
        entry.botArcVal.setAttribute('stroke-dashoffset', dw);
        entry.botArcVal.setAttribute('stroke', cw);
        while (entry.hoverTip.firstChild) entry.hoverTip.firstChild.remove();
        for (const n of buildHoverTipNodes(f5, fw, c5, cw)) {
          entry.hoverTip.appendChild(n);
        }
      }
    }

    function positionSegTip(targetEl) {
      if (!refs || !targetEl) return;
      const wrapRect = refs.ctxTrackWrap.getBoundingClientRect();
      const segRect = targetEl.getBoundingClientRect();
      const tipW = refs.ctxSegTip.offsetWidth || 220;
      const wrapW = wrapRect.width || 380;
      const center = segRect.left + segRect.width / 2 - wrapRect.left;
      const clampedLeft = Math.max(0, Math.min(Math.max(0, wrapW - tipW), center - tipW / 2));
      refs.ctxSegTip.style.left = `${clampedLeft.toFixed(1)}px`;
    }

    function showCtxSegTip(segId, targetEl) {
      if (!refs) return;
      state.hoveredSegId = segId || '';
      const segNodes = refs.ctxTrack.querySelectorAll('.ctx-seg');
      if (!segId) {
        refs.ctxTrack.classList.remove('has-hover');
        segNodes.forEach((n) => n.classList.remove('is-hovered'));
        refs.ctxSegTip.classList.remove('visible');
        return;
      }

      const c = state.ctx;
      const safeMax = Number.isFinite(c.maxTokens) && c.maxTokens > 0 ? c.maxTokens : 512000;
      const used = Number.isFinite(c.usedTokens) ? c.usedTokens : 0;

      let dotColor = 'var(--fg-dim)';
      let titleText = '';
      let valText = '';
      let subText = '';

      if (segId === '__free__') {
        const freeTok = Math.max(0, safeMax - used);
        const freePct = (freeTok / safeMax) * 100;
        const thresh85 = Math.round(safeMax * 0.85);
        const to85 = thresh85 - used;
        dotColor = 'var(--arc-track)';
        titleText = '剩余可用空间';
        valText = `${formatTokensCompact(freeTok)} tok · ${freePct.toFixed(1)}%`;
        subText = to85 > 0
          ? `上限 ${formatTokensUpper(safeMax)} · 距 85% 压缩预警线还剩 ${formatTokensCompact(to85)} tok`
          : `已超过 85% 压缩预警线（${formatTokensCompact(thresh85)} tok），建议 /compact`;
        refs.ctxTrack.classList.remove('has-hover');
        segNodes.forEach((n) => n.classList.remove('is-hovered'));
      } else {
        const seg = (c.segments || []).find((s) => s.id === segId);
        if (!seg) return;
        dotColor = `var(${seg.colorVar})`;
        titleText = seg.label;
        valText = `${formatTokensCompact(seg.tokens)} tok · ${seg.pctOfMax.toFixed(1)}%`;
        subText = `占已用 ${seg.pctOfUsed.toFixed(1)}%${seg.detail ? ` · ${seg.detail}` : ''}`;
        refs.ctxTrack.classList.add('has-hover');
        segNodes.forEach((n) => n.classList.toggle('is-hovered', n.getAttribute('data-seg-id') === segId));
      }

      while (refs.ctxSegTip.firstChild) refs.ctxSegTip.firstChild.remove();
      const dot = el('span', { cls: 'ctx-seg-tip-dot' });
      dot.style.background = dotColor;
      refs.ctxSegTip.appendChild(
        el('div', { cls: 'ctx-seg-tip-head' }, [
          el('span', { cls: 'ctx-seg-tip-name' }, [dot, el('span', { text: titleText })]),
          el('span', { cls: 'ctx-seg-tip-val mono', text: valText }),
        ])
      );
      if (subText) {
        refs.ctxSegTip.appendChild(el('div', { cls: 'ctx-seg-tip-sub', text: subText }));
      }
      refs.ctxSegTip.classList.add('visible');
      if (targetEl) positionSegTip(targetEl);
    }

    function renderCtxTrack(c) {
      if (!refs) return;
      const segs = Array.isArray(c.segments) ? c.segments : [];
      const key = `${segs.map((s) => `${s.id}:${Math.round(s.tokens)}`).join('|')}@${c.maxTokens}@${Math.round(c.usedTokens || 0)}`;
      if (key === lastCtxTrackKey) return;
      lastCtxTrackKey = key;

      while (refs.ctxTrack.firstChild) refs.ctxTrack.firstChild.remove();
      for (const seg of segs) {
        const node = el('div', {
          cls: 'ctx-seg',
          'data-seg-id': seg.id,
          role: 'presentation',
        });
        node.style.width = `${Math.max(0.4, seg.pctOfMax).toFixed(2)}%`;
        node.style.background = `var(${seg.colorVar})`;
        node.addEventListener('pointerenter', () => showCtxSegTip(seg.id, node));
        refs.ctxTrack.appendChild(node);
      }
      const freeSeg = el('div', { cls: 'ctx-free-seg', 'data-seg-id': '__free__', role: 'presentation' });
      freeSeg.addEventListener('pointerenter', () => showCtxSegTip('__free__', freeSeg));
      refs.ctxTrack.appendChild(freeSeg);
      refs.ctxTrack.appendChild(el('div', { cls: 'ctx-mark85' }));

      if (state.hoveredSegId) {
        const match = refs.ctxTrack.querySelector(`[data-seg-id="${state.hoveredSegId}"]`);
        if (match) showCtxSegTip(state.hoveredSegId, match);
        else showCtxSegTip('', null);
      }
    }

    function positionPopover() {
      if (!refs || !state.open) return;
      const entry = getActiveMountEntry();
      if (!entry || !entry.trigger?.isConnected) return;
      const tr = entry.trigger.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const popW = Math.min(408, Math.max(240, vw - 24));
      const idealLeft = tr.right - popW;
      const clampedLeft = Math.max(12, Math.min(Math.max(12, vw - popW - 12), idealLeft));
      const popH = refs.popover.offsetHeight || 420;
      const topSafe = 54;
      const spaceAbove = tr.top - 10 - topSafe;
      const spaceBelow = vh - tr.bottom - 22;
      let idealTop;
      if (spaceAbove >= popH || spaceAbove >= spaceBelow) {
        idealTop = tr.top - 10 - popH;
      } else {
        idealTop = tr.bottom + 10;
      }
      const clampedTop = Math.max(topSafe, Math.min(Math.max(topSafe, vh - popH - 12), idealTop));
      refs.popover.style.left = `${Math.round(clampedLeft)}px`;
      refs.popover.style.top = `${Math.round(clampedTop)}px`;
      refs.popover.style.bottom = 'auto';
      refs.popover.style.maxHeight = `${Math.max(260, vh - topSafe - 16)}px`;
      refs.popover.style.overflowY = 'auto';
    }

    function renderPopover() {
      if (!refs) return;
      refs.popover.hidden = !state.open;
      for (const entry of mounts.values()) {
        const isCurrent = Boolean(state.open && activeAnchorEl === entry.anchorEl);
        entry.trigger.setAttribute('aria-expanded', String(isCurrent));
        if (state.open) entry.hoverTip.classList.remove('visible');
      }
      if (!state.open) {
        showCtxSegTip('', null);
      }

      if (refs.ctxScopePill) {
        const scopeLabel = activeScope === 'subagent'
          ? '子代理'
          : (activeScope === 'side-question' || activeScope === 'sidebar')
            ? '侧边会话'
            : activeScope === 'home'
              ? '新会话'
              : '';
        refs.ctxScopePill.textContent = scopeLabel;
        refs.ctxScopePill.hidden = !scopeLabel;
      }

      // ── 区块 1：上下文窗口 ──
      const curAcc = getCurrentAccountMeta();
      const displayEmail = state.liveEmail || curAcc?.email || '';
      const displayTier =
        (state.liveTier && !state.liveTier.unresolvedUltra)
          ? state.liveTier
          : (curAcc?.tier || state.liveTier || null);
      while (refs.curUser.firstChild) refs.curUser.firstChild.remove();
      if (displayEmail || curAcc) {
        refs.curUser.appendChild(el('span', { cls: 'live-dot', title: '本地实时读取' }));
        if (displayTier) refs.curUser.appendChild(createTierBadge(displayTier));
        refs.curUser.appendChild(el('span', { cls: 'cur-email', text: displayEmail || '当前账号', title: displayEmail }));
      } else {
        refs.curUser.appendChild(el('span', { cls: 'cur-email', text: '本地实时' }));
      }

      const c = state.ctx;
      const pct = Math.round((c.usedFraction || 0) * 100);
      const remPct = Math.max(0, 100 - pct);
      refs.ctxBig.textContent = `${pct}% 已用 · ${remPct}% 剩余`;
      refs.ctxSub.textContent = `${formatTokensUpper(c.usedTokens)} / ${formatTokensUpper(c.maxTokens)} tok`;
      renderCtxTrack(c);

      const ttftTxt = Number.isFinite(c.ttftSeconds) ? `TTFT ${c.ttftSeconds.toFixed(2)}s` : 'TTFT —';
      const tpsVal = Number.isFinite(c.tps) && c.tps > 0 ? c.tps : c.latestTps;
      const tpsTxt = Number.isFinite(tpsVal) && tpsVal > 0 ? `TPS ${tpsVal.toFixed(1)} tok/s` : 'TPS —';
      refs.ctxBarLeft.textContent = `${ttftTxt} · ${tpsTxt}`;
      refs.ctxBarRight.textContent = `${formatTokensLower(c.usedTokens)} / ${formatTokensLower(c.maxTokens)}`;

      refs.kvModel.textContent = c.model || '—';
      const speedParts = [];
      if (Number.isFinite(tpsVal) && tpsVal > 0) speedParts.push(`${tpsVal.toFixed(1)} tok/s`);
      if (Number.isFinite(c.ttftSeconds)) speedParts.push(`TTFT ${c.ttftSeconds.toFixed(2)}s`);
      refs.kvSpeed.textContent = speedParts.length ? speedParts.join(' · ') : '—';
      refs.kvCache.textContent = Number.isFinite(c.cacheHitRate) ? `${(c.cacheHitRate * 100).toFixed(1)}%` : '—';

      // ── 区块 2：整体可点击切换块（Gemini <-> Claude） ──
      const poolData = getActivePoolData();
      const isClaude = state.pool === 'claude';
      refs.poolName.textContent = isClaude ? 'Claude' : 'Gemini';
      refs.poolSwitchHint.textContent = isClaude ? '⇄ 点击切回 Gemini' : '⇄ 点击切换 Claude';
      refs.poolCard.setAttribute('title', isClaude ? '点击整个区块切换至 Gemini 额度' : '点击整个区块切换至 Claude 额度');

      const isCurTeam = Boolean(poolData.isTeam || displayTier?.isTeam);
      const minFrac = Math.min(
        Number.isFinite(poolData.fiveHour?.fraction) ? poolData.fiveHour.fraction : 2,
        Number.isFinite(poolData.weekly?.fraction) ? poolData.weekly.fraction : 2
      );
      const paceLvl = minFrac > 1 ? 'idle' : levelFromFraction(minFrac);
      refs.pacePill.setAttribute('data-lvl', paceLvl);
      refs.pacePill.textContent = paceLvl === 'low' ? '偏低' : paceLvl === 'warn' ? '偏紧' : paceLvl === 'ok' ? '充裕' : (isCurTeam ? '团队版' : '待读取');

      const applyQBar = (fillEl, valEl, b, emptyLabel = '—') => {
        if (!b || !Number.isFinite(b.fraction)) {
          fillEl.style.width = '0%';
          fillEl.setAttribute('data-lvl', 'ok');
          valEl.textContent = emptyLabel;
          valEl.classList.toggle('dim', emptyLabel !== '—');
          return;
        }
        valEl.classList.remove('dim');
        const p = Math.round(b.fraction * 100);
        const eta = formatEta(b.resetTime);
        fillEl.style.width = `${p}%`;
        fillEl.setAttribute('data-lvl', levelFromFraction(b.fraction));
        if (b.expiredRefreshing) {
          valEl.textContent = `${p}% · 刷新中`;
        } else if (b.estimatedReset) {
          valEl.textContent = `${p}% · 已重置`;
        } else {
          valEl.textContent = `${p}%${eta ? ` · ${eta}` : ''}`;
        }
      };
      applyQBar(refs.bar5h, refs.val5h, poolData.fiveHour, isCurTeam ? '不适用' : '—');
      applyQBar(refs.barWeek, refs.valWeek, poolData.weekly, '—');

      let noteTxt = '';
      if (isCurTeam && (poolData.fiveHour || poolData.weekly)) {
        noteTxt = poolData.note ? `${poolData.note} · 当前数值来自桌面端统计` : '企业团队配额 · 当前数值来自桌面端统计';
      } else if (poolData.note) {
        noteTxt = poolData.note;
      } else if (isCurTeam) {
        noteTxt = '团队配额由管理员管控（不按个人 5h/周重置）';
      }
      refs.poolNote.textContent = noteTxt;
      refs.poolNote.hidden = !noteTxt;

      const valRequired = Boolean(state.liveValidation?.required);
      refs.valBanner.hidden = !valRequired;
      if (valRequired) {
        refs.valBannerText.textContent = state.liveValidation?.message || 'Google 要求此账号完成网页安全核验，验证通过后额度将自动恢复';
        refs.valBannerBtn.hidden = !state.liveValidation?.url;
      }

      // ── 区块 3：其他账号（刷新全部在收起左侧，套餐分图标在邮箱前） ──
      const others = getOtherAccounts();
      const poolShort = isClaude ? 'Claude' : 'Gemini';
      refs.othersCount.textContent = `其他账号 (${others.length}) · ${poolShort}`;

      if (state.switchingAccountId) {
        refs.othersSync.textContent = '· 切换中';
      } else if (state.refreshingAll) {
        refs.othersSync.textContent = '· 正在刷新全部...';
      } else if (state.refreshingId) {
        refs.othersSync.textContent = '· 正在刷新单号...';
      } else if (state.switchStatusMsg && !state.othersOpen) {
        refs.othersSync.textContent = `· ${state.switchStatusMsg}`;
      } else if (state.accountsError && !state.othersOpen) {
        refs.othersSync.textContent = `· ${state.accountsError}`;
      } else {
        const latestTs = others.reduce((mx, a) => Math.max(mx, a.lastUpdated || 0), 0);
        const age = formatRelativeAge(latestTs);
        refs.othersSync.textContent = age ? `· 缓存 ${age}` : '';
      }

      const hotReloadOn = readHotReloadPref();
      refs.btnHotReload.setAttribute('aria-pressed', String(hotReloadOn));

      refs.btnRefreshAll.disabled = Boolean(state.refreshingAll || state.refreshingId || state.switchingAccountId);
      refs.iconRefreshAll.classList.toggle('spinning', state.refreshingAll);
      refs.toggleOthersText.textContent = state.othersOpen ? '收起' : '展开';
      refs.toggleOthersChev.classList.toggle('up', state.othersOpen);
      refs.othersBody.hidden = !state.othersOpen;
      refs.kernelLabelEl.textContent = state.agyCli?.quotaReady
        ? `agy ${state.agyCli.version || ''} · 凭据保险库`.trim()
        : '本地列表 · 凭据保险库';

      const statusTxt = state.switchStatusMsg || (state.accountsError && state.othersOpen ? state.accountsError : '');
      const showStatusBar = Boolean(state.switchingAccountId || state.switchStatusMsg || (state.accountsError && state.othersOpen));
      refs.switchStatusBar.hidden = !showStatusBar;
      if (showStatusBar) {
        const isErr = Boolean(!state.switchStatusMsg && state.accountsError);
        const isDoneOk = Boolean(!state.switchingAccountId && state.switchStatusMsg && /已热重启|已刷新|已完成/.test(state.switchStatusMsg));
        refs.switchStatusBar.className = `switch-status-bar${isErr ? ' err' : isDoneOk ? ' ok' : ''}`;
        refs.switchSpinner.hidden = Boolean(isErr || isDoneOk || !state.switchingAccountId);
        refs.switchStatusText.textContent = statusTxt;
      }

      if (state.othersOpen) {
        const nowMs = Date.now();
        const othersKey = JSON.stringify([
          state.pool,
          state.accountsFetchedAt,
          state.accountsError,
          state.refreshingAll,
          state.refreshingId,
          state.switchingAccountId,
          state.confirmSwitchId,
          state.confirmMultiWinId,
          state.confirmMultiWinCount,
          hotReloadOn,
          state.kernelSource,
          state.agyCli?.version || '',
          state.liveEmail,
          others.map((a) => {
            const dp = resolveDisplayPool(a.pools?.[state.pool] || a.pools?.gemini, { isLive: false, isTeam: Boolean(a.tier?.isTeam), nowMs });
            return [a.id, a.lastUpdated, a.disabled, a.isForbidden, a.validationBlocked, a.tier?.shortLabel, dp.fiveHour?.percentage, dp.weekly?.percentage, dp.fiveHour?.estimatedReset, dp.weekly?.estimatedReset, dp.note];
          }),
        ]);
        if (othersKey !== lastOthersKey) {
          lastOthersKey = othersKey;
          while (refs.othersList.firstChild) refs.othersList.firstChild.remove();
          if (!others.length) {
            refs.othersList.appendChild(
              el('div', {
                cls: 'empty-msg',
                text: state.accountsError || '暂无其他备用账号（可点击下方“管理账号”添加）',
              })
            );
          } else {
            for (const acc of others) {
              const isAccTeam = Boolean(acc.tier?.isTeam);
              const pObj = resolveDisplayPool(acc.pools?.[state.pool] || acc.pools?.gemini, { isLive: false, isTeam: isAccTeam, nowMs });
              const f5 = pObj?.fiveHour?.fraction;
              const fw = pObj?.weekly?.fraction;
              const teamNoBuckets = isAccTeam && !Number.isFinite(f5) && !Number.isFinite(fw);
              const p5Text = Number.isFinite(f5) ? `5h ${Math.round(f5 * 100)}%` : '5h —';
              const pwText = Number.isFinite(fw) ? `周 ${Math.round(fw * 100)}%` : '周 —';
              const lvl5 = levelFromFraction(f5);
              const lvlW = levelFromFraction(fw);
              const resetHint = (pObj?.fiveHour?.estimatedReset || pObj?.weekly?.estimatedReset) ? '（冷却已过，按已重置显示，点刷新可核实）' : '';

              const leftNodes = [
                createTierBadge(acc.tier),
                el('span', { cls: 'acc-email', text: acc.email, title: acc.customLabel ? `${acc.email} (${acc.customLabel})` : acc.email }),
              ];
              if (acc.disabled) leftNodes.push(el('span', { cls: 'acc-flag err', text: '已禁用' }));
              else if (acc.isForbidden) leftNodes.push(el('span', { cls: 'acc-flag err', text: '403' }));
              else if (acc.validationBlocked) leftNodes.push(el('span', { cls: 'acc-flag warn', text: '需验证' }));

              const refIcon = createRefreshSvg();
              if (state.refreshingId === acc.id) refIcon.classList.add('spinning');
              const refBtn = el('button', {
                type: 'button',
                cls: 'btn-ico',
                title: '单独联网刷新此账号额度',
              }, [refIcon]);
              refBtn.disabled = Boolean(state.refreshingAll || state.refreshingId);
              refBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                void doRefreshAccounts(acc.id);
              });

              const isThisSwitching = state.switchingAccountId === acc.id;
              const swBtn = el('button', {
                type: 'button',
                cls: 'btn-mini',
                text: isThisSwitching ? '切换中…' : '切换',
                title: hotReloadOn
                  ? '免关窗热切到此账号（仅重启后台服务）'
                  : '切换到此账号（会先二次确认，默认重启窗口）',
              });
              swBtn.disabled = Boolean(acc.disabled || state.switchingAccountId);
              swBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                state.confirmSwitchId = state.confirmSwitchId === acc.id ? '' : acc.id;
                renderPopover();
              });

              const rowChildren = [
                el('div', { cls: 'acc-main' }, [
                  el('div', { cls: 'acc-left' }, leftNodes),
                  el('div', { cls: 'acc-right' }, [
                    el('div', {
                      cls: 'acc-q-box mono',
                      title: teamNoBuckets ? `${poolShort} · ${pObj?.note || '团队配额'}` : `${poolShort} 共享池 · ${p5Text} / ${pwText}${resetHint}`,
                    }, teamNoBuckets
                      ? [el('span', { cls: 'acc-q dim acc-q-team', text: '团队配额' })]
                      : [
                          el('span', { cls: `acc-q ${lvl5 === 'idle' ? 'dim' : lvl5}`, text: p5Text }),
                          el('span', { cls: `acc-q ${lvlW === 'low' ? 'low' : lvlW === 'warn' ? 'warn' : 'dim'}`, text: pwText }),
                        ]),
                    refBtn,
                    swBtn,
                  ]),
                ]),
              ];

              if (state.confirmSwitchId === acc.id) {
                const isMultiWin = state.confirmMultiWinId === acc.id && state.confirmMultiWinCount > 1;
                const yesBtn = el('button', { type: 'button', cls: 'btn-primary', text: isMultiWin ? '确认关闭全部并切换' : '确认' });
                yesBtn.addEventListener('click', (ev) => {
                  ev.stopPropagation();
                  void doSwitchAccount(acc, isMultiWin ? { confirmMultiWindow: true } : {});
                });
                const noBtn = el('button', { type: 'button', cls: 'btn-mini', text: '取消' });
                noBtn.addEventListener('click', (ev) => {
                  ev.stopPropagation();
                  state.confirmSwitchId = '';
                  state.confirmMultiWinId = '';
                  state.confirmMultiWinCount = 0;
                  renderPopover();
                });
                rowChildren.push(
                  el('div', { cls: 'switch-confirm' }, [
                    el('span', {
                      cls: 'switch-warn',
                      text: isMultiWin
                        ? `检测到打开了 ${state.confirmMultiWinCount} 个 Antigravity 窗口，常规重启切号会关闭全部窗口并中断其中任务，确认继续？`
                        : acc.validationBlocked
                          ? '该账号曾触发 Google 安全核验，切入后可能需网页验证；确认切换？'
                          : hotReloadOn
                            ? '将写入凭据并热重启后台服务（免关窗），确认切换？'
                            : '将写入凭据并重启 Antigravity 窗口，确认切换？',
                    }),
                    el('div', { cls: 'switch-btns' }, [yesBtn, noBtn]),
                  ])
                );
              }

              refs.othersList.appendChild(el('div', { cls: 'acc-row' }, rowChildren));
            }
          }
        }
      }
      if (state.open) {
        positionPopover();
      }
    }

    function renderAll() {
      if (destroyed) return;
      syncTheme();
      updateRingAndTooltip();
      renderPopover();
      drawer?.render?.();
    }

    // ── 数据加载与刷新逻辑 ──
    async function loadCachedAccounts() {
      try {
        const res = await callDaemon('accounts:list', {}, 8000);
        if (destroyed) return;
        state.accounts = Array.isArray(res?.accounts) ? res.accounts : [];
        state.kernelSource = typeof res?.kernelSource === 'string' ? res.kernelSource : state.kernelSource;
        if (res?.agyCli) state.agyCli = res.agyCli;
        state.accountsFetchedAt = Date.now();
        state.accountsError = '';
        renderAll();
      } catch (err) {
        if (destroyed) return;
        state.accountsError = String(err?.message || '读取账号缓存失败');
        renderAll();
      }
    }

    async function doRefreshAccounts(accountId = '') {
      if (state.refreshingAll || state.refreshingId) return;
      if (accountId) state.refreshingId = accountId;
      else state.refreshingAll = true;
      state.accountsError = '';
      renderAll();
      try {
        const res = await callDaemon('accounts:refresh', accountId ? { accountId } : {}, accountId ? 30000 : 60000);
        if (destroyed) return;
        if (Array.isArray(res?.accounts)) state.accounts = res.accounts;
        if (res?.agyCli) state.agyCli = res.agyCli;
        state.accountsFetchedAt = Date.now();
        const rErrs = Array.isArray(res?.refreshErrors) ? res.refreshErrors : [];
        if (rErrs.length > 0) {
          state.accountsError = `${rErrs.length} 个账号刷新失败：${rErrs[0].email} — ${rErrs[0].message}`;
          state.switchStatusMsg = '';
        } else {
          state.switchStatusMsg = accountId ? '单号已刷新' : '全部已刷新';
        }
        setTimeout(() => {
          if (!destroyed && (state.switchStatusMsg === '单号已刷新' || state.switchStatusMsg === '全部已刷新')) {
            state.switchStatusMsg = '';
            renderAll();
          }
        }, 3500);
      } catch (err) {
        if (destroyed) return;
        state.accountsError = String(err?.message || '刷新失败');
      } finally {
        state.refreshingAll = false;
        state.refreshingId = '';
        renderAll();
      }
    }

    function buildLiveSnapshotPayload() {
      return {
        email: state.liveEmail || '',
        name: state.liveName || '',
        tierId: state.liveTierId || '',
        tierName: state.liveTierName || '',
        pools: state.livePools,
        validationRequired: state.liveValidation ? Boolean(state.liveValidation.required) : undefined,
        validationUrl: state.liveValidation?.url || '',
      };
    }

    async function syncLiveToDaemon(force = false) {
      if (destroyed || liveSyncInFlight || !state.liveEmail) return null;
      const g5 = state.livePools?.gemini?.fiveHour?.percentage ?? 'n';
      const gw = state.livePools?.gemini?.weekly?.percentage ?? 'n';
      const c5 = state.livePools?.claude?.fiveHour?.percentage ?? 'n';
      const cw = state.livePools?.claude?.weekly?.percentage ?? 'n';
      const inStore = state.accounts.some((a) => a.email.toLowerCase() === state.liveEmail.toLowerCase());
      const sig = `${state.liveEmail.toLowerCase()}|${state.liveTierId}|${g5}|${gw}|${c5}|${cw}|${Boolean(state.liveValidation?.required)}|${inStore}`;
      const now = Date.now();
      if (!force && sig === lastLiveSyncSig && now - lastLiveSyncAt < 90000) return null;

      liveSyncInFlight = true;
      try {
        const res = await callDaemon('live:sync', {
          ...buildLiveSnapshotPayload(),
          allowKeyringImport: true,
          force,
        }, 12000);
        if (destroyed) return null;
        lastLiveSyncSig = sig;
        lastLiveSyncAt = Date.now();
        if (Array.isArray(res?.accounts)) {
          state.accounts = res.accounts;
          state.accountsFetchedAt = Date.now();
          state.accountsError = '';
          renderAll();
        }
        return res;
      } catch {
        return null;
      } finally {
        liveSyncInFlight = false;
      }
    }

    async function doSyncCurrentAccountNow() {
      state.accountsError = '';
      try {
        const res = await callDaemon('accounts:sync-current', buildLiveSnapshotPayload(), 12000);
        if (destroyed) return res;
        if (Array.isArray(res?.accounts)) {
          state.accounts = res.accounts;
          state.accountsFetchedAt = Date.now();
        }
        lastLiveSyncSig = '';
        renderAll();
        return res;
      } catch (err) {
        if (!destroyed) {
          state.accountsError = String(err?.message || '同步当前账号失败');
          renderAll();
        }
        throw err;
      }
    }

    function formatHotReloadOutcome(res) {
      const status = String(res?.status || 'pending');
      if (status === 'respawned') {
        const oldStr = Array.isArray(res?.oldPids) && res.oldPids.length ? res.oldPids.join(',') : '?';
        const newStr = Array.isArray(res?.newPids) && res.newPids.length ? res.newPids.join(',') : '?';
        return { ok: true, message: `后台服务已热重启（PID ${oldStr} → ${newStr}）；若界面仍显示旧号请手动刷新页面` };
      }
      if (status === 'no_main_window') {
        return {
          ok: Boolean(res?.ok),
          message: res?.ok
            ? '未检测到运行中的主窗口，已带调试端口重新启动'
            : '未检测到运行中的主窗口，且自动启动失败（请查看 switch.log）',
        };
      }
      if (status === 'no_matching_ls') {
        return { ok: false, message: '热切未完成：未找到匹配的直属 language_server.exe（请改用重启切换）' };
      }
      if (status === 'multiple_main_windows') {
        return { ok: false, message: '热切未完成：检测到多个主窗口（已跳过防误杀，请关闭多余窗口或改用重启切换）' };
      }
      if (status === 'respawn_timeout') {
        return { ok: false, message: '热切未完成：已结束后台服务，但 10 秒内未自动拉起（建议重启 Antigravity）' };
      }
      if (status === 'fatal') {
        return { ok: false, message: `热切异常：${res?.message || '请查看 switch.log'}` };
      }
      return null;
    }

    function stopHotReloadPolling() {
      hotReloadPollSeq += 1;
      if (hotReloadPollTimer) {
        clearTimeout(hotReloadPollTimer);
        hotReloadPollTimer = null;
      }
    }
    cleanups.push(stopHotReloadPolling);

    function startHotReloadPolling(jobId, onResult) {
      stopHotReloadPolling();
      if (!jobId) return;
      const seq = hotReloadPollSeq;
      let attempts = 0;
      let lastPollError = '';
      const maxAttempts = 34; // ~20s

      const scheduleNext = () => {
        hotReloadPollTimer = setTimeout(async () => {
          hotReloadPollTimer = null;
          if (destroyed || seq !== hotReloadPollSeq) return;
          attempts += 1;
          try {
            const st = await callDaemon('accounts:hot-reload-status', { jobId }, 4000);
            if (destroyed || seq !== hotReloadPollSeq) return;
            lastPollError = '';
            const formatted = formatHotReloadOutcome(st);
            if (formatted) {
              state.switchingAccountId = '';
              if (formatted.ok) {
                state.accountsError = '';
                state.switchStatusMsg = formatted.message;
                if (st?.status === 'respawned') {
                  setTimeout(() => {
                    if (!destroyed) void pollLiveLocalTelemetry(true);
                  }, 1500);
                }
              } else {
                state.switchStatusMsg = '';
                state.accountsError = formatted.message;
              }
              renderAll();
              if (typeof onResult === 'function') onResult(formatted);
              return;
            }
          } catch (err) {
            lastPollError = String(err?.message || err || '回执读取失败');
          }
          if (attempts >= maxAttempts) {
            const reasonSuffix = lastPollError ? `（最后错误：${lastPollError}）` : '';
            const timeoutOutcome = { ok: false, message: `热切状态回执超时${reasonSuffix}，请查看 switch.log 或改用重启切换` };
            state.switchingAccountId = '';
            state.switchStatusMsg = '';
            state.accountsError = timeoutOutcome.message;
            renderAll();
            if (typeof onResult === 'function') onResult(timeoutOutcome);
            return;
          }
          scheduleNext();
        }, 600);
      };

      scheduleNext();
    }

    function readHotReloadPref() {
      try {
        return window.localStorage?.getItem('agyQuotaPill.hotReloadExp') === '1';
      } catch (err) {
        console.warn('[agy-quota-pill] localStorage read failed:', err);
        return hotReloadFallback;
      }
    }

    function writeHotReloadPref(on) {
      hotReloadFallback = Boolean(on);
      try {
        window.localStorage?.setItem('agyQuotaPill.hotReloadExp', on ? '1' : '0');
      } catch (err) {
        console.warn('[agy-quota-pill] localStorage write failed:', err);
      }
    }

    async function doSwitchAccount(acc, opts = {}) {
      stopHotReloadPolling();
      const hotReload = opts?.hotReload === undefined ? readHotReloadPref() : Boolean(opts.hotReload);
      const confirmMultiWindow = Boolean(opts?.confirmMultiWindow);
      state.confirmSwitchId = '';
      state.confirmMultiWinId = '';
      state.confirmMultiWinCount = 0;
      state.switchingAccountId = acc.id;
      state.accountsError = '';
      state.switchStatusMsg = hotReload
        ? `正在写入 ${acc.email} 凭据（免关窗热切）...`
        : `正在写入 ${acc.email} 凭据并准备重启...`;
      renderAll();
      try {
        const res = await callDaemon('accounts:switch', {
          accountId: acc.id,
          liveSnapshot: buildLiveSnapshotPayload(),
          hotReload,
          confirmMultiWindow,
        }, 45000);
        if (!destroyed) {
          if (res?.needsMultiWindowConfirm) {
            state.switchingAccountId = '';
            state.switchStatusMsg = '';
            state.confirmSwitchId = acc.id;
            state.confirmMultiWinId = acc.id;
            state.confirmMultiWinCount = Number(res.windowCount || 2);
            renderAll();
            return res;
          }
          state.switchStatusMsg = res?.hotReload
            ? '凭据已写入，正在热重启后台服务（免关窗）...'
            : '凭据已写入，正在重启 Antigravity...';
          renderAll();
          if (res?.hotReload && res?.hotReloadJobId) {
            startHotReloadPolling(res.hotReloadJobId, opts?.onHotReloadResult);
          }
        }
        return res;
      } catch (err) {
        if (!destroyed) {
          state.switchingAccountId = '';
          state.switchStatusMsg = '';
          state.accountsError = String(err?.message || '切换失败');
          renderAll();
        }
        throw err;
      }
    }

    function closePopover() {
      state.open = false;
      state.othersOpen = false;
      state.confirmSwitchId = '';
      state.confirmMultiWinId = '';
      state.confirmMultiWinCount = 0;
      renderPopover();
      schedulePoll();
    }

    async function doOpenAccountManager() {
      if (drawer) {
        closePopover();
        drawer.open();
        return;
      }
      state.accountsError = '';
      try {
        await callDaemon('accounts:manage', {}, 8000);
        if (destroyed) return;
        state.switchStatusMsg = '已打开账号管理终端';
        renderAll();
      } catch (err) {
        if (destroyed) return;
        state.accountsError = String(err?.message || '打开账号管理失败');
        renderAll();
      }
    }

    async function pollLiveLocalTelemetry(forceQuotaSnap = false, forceRemoteQuota = false) {
      if (destroyed || (document.hidden && !forceQuotaSnap && !forceRemoteQuota)) return;
      // 有强制拉取额度正在进行时，避免常规轻量轮询递增 livePollSeq 把进行中的强制刷新结果覆盖丢弃
      if (forcedLiveQuotaInFlight && !forceRemoteQuota) return;
      const seq = ++livePollSeq;
      const targetEntry = getActiveMountEntry();
      const targetAnchor = targetEntry?.anchorEl || null;
      const targetScope = targetEntry?.scope || 'main';
      try {
        const ls = findLs();
        const mgr = findAgentMgr();
        const localModelBtn = targetAnchor?.closest?.('[data-testid="agent-input-box"], [data-side-panel-composer]')?.querySelector?.('[data-testid="model-selector-trigger"]')
          || (targetScope === 'main' ? document.querySelector('[data-testid="model-selector-trigger"]') : null);
        const domModelText = localModelBtn ? String(localModelBtn.textContent || localModelBtn.getAttribute('aria-label') || '').trim() : '';

        if (ls) {
          // 1) 当前已登录账号 + 配额快照：
          //    - 常规每 10s 读取本地轻量快照，保持低开销与快速切换响应；
          //    - 活跃账号每 5 分钟自动触发一次官方 forceRefresh=true 刷新最新真实额度；
          //    - 用户点开圆环时立即触发一次 forceRefresh=true（5s 冷却防连点抖动）；
          //    - 检测到任意 5h/周冷却倒计时归零时按退避节流触发 forceRefresh=true 拉取恢复值。
          const now = Date.now();
          const expiredBefore = findExpiredLiveResetKeys(state.livePools, now);
          const expiredBeforeSig = expiredBefore.join('|');
          const backoffMs = expiredForceAttempt <= 0 ? 0 : expiredForceAttempt === 1 ? 12000 : expiredForceAttempt === 2 ? 30000 : 60000;
          const needForceForExpired = Boolean(
            expiredBefore.length > 0 &&
            (expiredBeforeSig !== lastExpiredForceSig || now - lastExpiredForceAt >= backoffMs)
          );
          const needPeriodicForce = Boolean(
            lastForcedLiveQuotaAt > 0 && now - lastForcedLiveQuotaAt >= ACTIVE_FORCE_REFRESH_INTERVAL_MS
          );
          const needOpenForce = Boolean(
            forceRemoteQuota && (!lastForcedLiveQuotaAt || now - lastForcedLiveQuotaAt >= OPEN_FORCE_REFRESH_COOLDOWN_MS)
          );
          const wantForceRemote = Boolean(!forcedLiveQuotaInFlight && (needForceForExpired || needOpenForce || needPeriodicForce));

          if (forceQuotaSnap || wantForceRemote || !state.lastLiveQuotaAt || now - state.lastLiveQuotaAt >= 10000) {
            try {
              const userRes = await ls.getUserStatus({});
              if (destroyed || seq !== livePollSeq) return;
              const us = userRes?.userStatus || {};
              if (typeof us.email === 'string' && us.email.trim()) {
                state.liveEmail = us.email.trim();
              }
              if (typeof us.name === 'string' && us.name.trim()) {
                state.liveName = us.name.trim();
              }
              const liveTierId = String(us.userTier?.id || '').trim();
              const liveTierName = String(
                us.userTier?.name ||
                us.planStatus?.planInfo?.planName ||
                ''
              ).trim();
              if (liveTierId) state.liveTierId = liveTierId;
              if (liveTierName) state.liveTierName = liveTierName;
              if (liveTierId || liveTierName) {
                state.liveTier = classifyLocalTier(liveTierName, '', liveTierId);
                if (state.liveEmail && liveTierId) {
                  const repKey = `${state.liveEmail.toLowerCase()}|${liveTierId}`;
                  if (repKey !== lastReportedLiveTierKey) {
                    lastReportedLiveTierKey = repKey;
                    void callDaemon('tier:remember', {
                      email: state.liveEmail,
                      tierId: liveTierId,
                      tierName: liveTierName,
                    }, 5000).catch(() => {});
                  }
                }
              }
              const cfgs = us.cascadeModelConfigData?.clientModelConfigs;
              if (Array.isArray(cfgs)) {
                for (const c of cfgs) {
                  if (!c?.label) continue;
                  const val = c.modelOrAlias?.choice?.value ?? c.modelOrAlias?.model;
                  if (val !== undefined && val !== null) cachedModelLabels.set(String(val), c.label);
                  if (c.modelId) cachedModelLabels.set(String(c.modelId), c.label);
                }
              }

              let pools = null;
              let didForceRefresh = false;
              if (wantForceRemote) {
                forcedLiveQuotaInFlight = true;
                lastForcedLiveQuotaAt = now;
              }
              try {
                let qOut = await fetchLiveQuotaGroups(ls, wantForceRemote);
                if (destroyed || seq !== livePollSeq) return;
                if (wantForceRemote) didForceRefresh = true;
                if (qOut?.validation) {
                  state.liveValidation = qOut.validation.required ? qOut.validation : { required: false, message: '', url: '' };
                }
                let groups = Array.isArray(qOut?.groups) ? qOut.groups : [];
                if (groups.length > 0) {
                  let parsed = normalizeHostPools(groups);
                  // 如果非强制读取回来的快照本身就带着已过期的 resetTime，立即补做一次官方强制刷新拿真实恢复后的数值与新倒计时
                  const expiredInSnap = findExpiredLiveResetKeys(parsed, Date.now());
                  if (!didForceRefresh && expiredInSnap.length > 0) {
                    const snapSig = expiredInSnap.join('|');
                    const snapBackoff = expiredForceAttempt <= 0 ? 0 : expiredForceAttempt === 1 ? 12000 : expiredForceAttempt === 2 ? 30000 : 60000;
                    if (snapSig !== lastExpiredForceSig || Date.now() - lastExpiredForceAt >= snapBackoff) {
                      didForceRefresh = true;
                      lastForcedLiveQuotaAt = Date.now();
                      const qForced = await fetchLiveQuotaGroups(ls, true);
                      if (destroyed || seq !== livePollSeq) return;
                      if (qForced?.validation) {
                        state.liveValidation = qForced.validation.required ? qForced.validation : { required: false, message: '', url: '' };
                      }
                      const fGroups = Array.isArray(qForced?.groups) ? qForced.groups : [];
                      if (fGroups.length > 0) {
                        parsed = normalizeHostPools(fGroups);
                      }
                    }
                  }
                  if (parsed.gemini.fiveHour || parsed.gemini.weekly || parsed.claude.fiveHour || parsed.claude.weekly) {
                    pools = parsed;
                  }
                }
              } catch (err) {
                console.warn('[agy-quota-pill] live quota fetch failed:', err?.message || err);
              } finally {
                if (wantForceRemote) forcedLiveQuotaInFlight = false;
              }
              if (!pools) {
                pools = fallbackPoolsFromUserStatus(us);
              }
              if (pools.gemini.fiveHour || pools.gemini.weekly || pools.claude.fiveHour || pools.claude.weekly) {
                state.livePools = pools;
              }
              if (!lastForcedLiveQuotaAt) {
                lastForcedLiveQuotaAt = now;
              }
              const expiredAfter = findExpiredLiveResetKeys(state.livePools, Date.now());
              if (expiredAfter.length > 0) {
                const afterSig = expiredAfter.join('|');
                if (didForceRefresh) {
                  if (afterSig === lastExpiredForceSig) expiredForceAttempt += 1;
                  else {
                    lastExpiredForceSig = afterSig;
                    expiredForceAttempt = 1;
                  }
                  lastExpiredForceAt = Date.now();
                }
              } else {
                lastExpiredForceSig = '';
                lastExpiredForceAt = 0;
                expiredForceAttempt = 0;
              }
              state.lastLiveQuotaAt = now;
              void syncLiveToDaemon(didForceRefresh);
            } catch {}
          }

          // 2) 当前激活聊天框对应的对话上下文、模型、吞吐速率、缓存（支持主会话 / 侧边栏会话 / 子代理会话独立隔离）
          const cid = detectActiveConversationId(targetAnchor);
          lastActiveCid = cid || '';
          if (cid) {
            let liveState = null;
            try {
              const prov = mgr?.peek?.(cid) || mgr?.peek?.(cid.toLowerCase());
              if (prov && typeof prov.getState === 'function') liveState = prov.getState();
            } catch {}

            try {
              const trajRes = await ls.getCascadeTrajectory({ cascadeId: cid });
              if (destroyed || seq !== livePollSeq) return;
              state.ctx = parseTrajectoryStats(trajRes, liveState, domModelText);
              // 根据当前模型自动选择对应配额池（仅在用户未手动切过时）
              if (!state.userSelectedPool && state.ctx.model) {
                if (/claude|anthropic|gpt|openai/i.test(state.ctx.model)) state.pool = 'claude';
                else if (/gemini|neon|carbon|hydrogen|argon/i.test(state.ctx.model)) state.pool = 'gemini';
              }
            } catch {}
          } else {
            state.ctx = {
              usedTokens: 0,
              maxTokens: 512000,
              usedFraction: 0,
              segments: [],
              model: domModelText || '—',
              ttftSeconds: null,
              tps: null,
              latestTps: null,
              cacheHitRate: null,
            };
          }
        } else if (domModelText) {
          state.ctx.model = domModelText;
        }
      } finally {
        if (!destroyed && seq === livePollSeq) {
          renderAll();
        }
      }
    }

    function scheduleCountdownTick() {
      if (countdownTickTimer) {
        clearInterval(countdownTickTimer);
        countdownTickTimer = null;
      }
      if (destroyed || document.hidden) return;
      const uiVisible = state.open || Boolean(drawer?.isOpen?.());
      if (!uiVisible) return;
      if (!hasImminentCountdown(state.livePools, state.accounts)) return;
      countdownTickTimer = setInterval(() => {
        if (destroyed || document.hidden || (!state.open && !drawer?.isOpen?.())) {
          clearInterval(countdownTickTimer);
          countdownTickTimer = null;
          return;
        }
        renderAll();
        if (findExpiredLiveResetKeys(state.livePools).length > 0) {
          void pollLiveLocalTelemetry(false);
        }
      }, 1000);
    }

    function schedulePoll() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (destroyed || document.hidden) return;
      scheduleCountdownTick();
      const delay = state.open ? 2500 : 5000;
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        ensureMounted();
        await pollLiveLocalTelemetry(false);
        schedulePoll();
      }, delay);
    }

    // ── 构建共享顶层弹出详细面板（挂在 document.body） ──
    function ensurePopoverDom() {
      if (destroyed || !document.body) return;
      if (!popHostEl) {
        popHostEl = el('div', {
          [POPOVER_HOST_ATTR]: '1',
          'data-ag-no-i18n': '',
          translate: 'no',
          'data-no-translate': 'true',
          'data-agy-no-translate': 'true',
        });
        popShadow = popHostEl.attachShadow({ mode: 'open' });
        popShadow.appendChild(el('style', { text: CSS_TEXT }));

        // 区块 1：上下文窗口（细分构成进度条 + 悬停即时浮层，去除重复的 5h/周 两行）
        const ctxScopePill = el('span', { cls: 'ctx-scope-pill', hidden: true });
        const curUser = el('div', { cls: 'cur-user' });
        const ctxBig = el('div', { cls: 'ctx-big mono', text: '0% 已用 · 100% 剩余' });
        const ctxSub = el('div', { cls: 'ctx-sub mono', text: '— / 512K tok' });
        const ctxTrack = el('div', { cls: 'ctx-track' });
        const ctxSegTip = el('div', { cls: 'ctx-seg-tip', role: 'tooltip' });
        const ctxTrackWrap = el('div', { cls: 'ctx-track-wrap' }, [ctxSegTip, ctxTrack]);
        ctxTrack.addEventListener('pointerleave', () => showCtxSegTip('', null));
        const ctxBarLeft = el('span', { cls: 'mono', text: 'TTFT — · TPS —' });
        const ctxBarRight = el('span', { cls: 'mono dim', text: '— / 512k' });
        const kvModel = el('span', { cls: 'kv-v', text: '—' });
        const kvSpeed = el('span', { cls: 'kv-v mono', text: '—' });
        const kvCache = el('span', { cls: 'kv-v mono', text: '—' });

        const secCtx = el('div', { cls: 'sec' }, [
          el('div', { cls: 'ctx-head' }, [
            el('div', { cls: 'ctx-title-wrap' }, [
              el('span', { cls: 'ctx-title', text: '上下文窗口' }),
              ctxScopePill,
            ]),
            curUser,
          ]),
          ctxBig,
          ctxSub,
          ctxTrackWrap,
          el('div', { cls: 'ctx-bar-foot' }, [ctxBarLeft, ctxBarRight]),
          el('div', { cls: 'kv-list' }, [
            el('div', { cls: 'kv-row' }, [el('span', { cls: 'kv-k', text: '当前模型' }), kvModel]),
            el('div', { cls: 'kv-row' }, [el('span', { cls: 'kv-k', text: '吞吐速率' }), kvSpeed]),
            el('div', { cls: 'kv-row' }, [el('span', { cls: 'kv-k', text: '缓存' }), kvCache]),
          ]),
        ]);

        // 区块 2：整体可点击切换块（去掉按钮点选，整块点一下即可在 Gemini <-> Claude 间切换）
        const poolName = el('span', { cls: 'pool-name', text: 'Gemini' });
        const pacePill = el('span', { cls: 'pace-pill', 'data-lvl': 'idle', text: '待读取' });
        const poolSwitchHint = el('span', { cls: 'pool-switch-hint', text: '⇄ 点击切换 Claude' });
        const bar5h = el('div', { cls: 'q-fill' });
        const val5h = el('span', { cls: 'q-val mono', text: '—' });
        const barWeek = el('div', { cls: 'q-fill week-bar' });
        const valWeek = el('span', { cls: 'q-val mono', text: '—' });
        const poolNote = el('div', { cls: 'pool-note', hidden: true });

        const poolCard = el('button', {
          type: 'button',
          cls: 'pool-card',
          title: '点击整个区块在 Gemini 与 Claude 配额之间切换',
        }, [
          el('div', { cls: 'pool-head' }, [
            el('div', { cls: 'pool-left' }, [poolName, pacePill]),
            poolSwitchHint,
          ]),
          el('div', { cls: 'q-rows' }, [
            el('div', { cls: 'q-row' }, [
              el('span', { cls: 'q-lbl', text: '5h窗口' }),
              el('div', { cls: 'q-bar' }, [bar5h]),
              val5h,
            ]),
            el('div', { cls: 'q-row' }, [
              el('span', { cls: 'q-lbl', text: '周额度' }),
              el('div', { cls: 'q-bar' }, [barWeek]),
              valWeek,
            ]),
          ]),
          poolNote,
        ]);

        const valBannerText = el('span', { cls: 'val-banner-text', text: '' });
        const valBannerBtn = el('button', { type: 'button', cls: 'val-banner-btn', text: '去 Google 验证', hidden: true });
        valBannerBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const u = state.liveValidation?.url || '';
          if (u) void callDaemon('accounts:add:openUrl', { url: u }, 5000).catch(() => {});
        });
        const valBanner = el('div', { cls: 'val-banner', hidden: true }, [valBannerText, valBannerBtn]);

        const secPool = el('div', { cls: 'sec-pool-wrap' }, [poolCard, valBanner]);

        // 区块 3：其他账号（刷新全部置于底栏“管理 / 添加账号”左侧，关闭小弹窗时自动折叠）
        const othersCount = el('span', { text: '其他账号' });
        const othersSync = el('span', { cls: 'others-sync', text: '' });
        const iconRefreshAll = createRefreshSvg();
        const btnRefreshAll = el('button', {
          type: 'button',
          cls: 'btn-mini',
          title: '手动联网刷新所有其他账号（官方 agy 隔离引擎）',
        }, [iconRefreshAll, el('span', { text: '刷新全部' })]);

        const btnHotReload = el('button', {
          type: 'button',
          cls: 'hot-pill',
          'aria-pressed': 'false',
          title: '免关窗热切：开启后切号仅重启后台语言服务，不关闭窗口（与账号管理抽屉同步）',
        }, [el('span', { cls: 'hot-dot' }), el('span', { text: '热切' })]);
        btnHotReload.addEventListener('click', (ev) => {
          ev.stopPropagation();
          writeHotReloadPref(!readHotReloadPref());
          renderPopover();
        });

        const toggleOthersText = el('span', { text: '展开' });
        const toggleOthersChev = createChevronSvg();
        const btnToggleOthers = el('button', { type: 'button', cls: 'btn-toggle' }, [toggleOthersText, toggleOthersChev]);
        const othersList = el('div', { cls: 'others-list' });
        const switchSpinner = el('span', { cls: 'switch-spinner', hidden: true });
        const switchStatusText = el('span', { text: '' });
        const switchStatusBar = el('div', { cls: 'switch-status-bar', hidden: true }, [switchSpinner, switchStatusText]);
        const kernelLabelEl = el('span', { text: '凭据保险库' });
        const manageBtn = el('button', {
          type: 'button',
          cls: 'btn-link',
          text: '+ 管理 / 添加账号',
          title: '在侧边栏打开 AGY 账号管理页（支持添加/删除账号、改备注、排序、双池对比）',
        });
        manageBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void doOpenAccountManager();
        });
        const othersFoot = el('div', { cls: 'others-foot' }, [
          kernelLabelEl,
          el('div', { cls: 'others-foot-actions' }, [btnRefreshAll, manageBtn]),
        ]);
        const othersBody = el('div', { cls: 'others-body', hidden: true }, [othersList, switchStatusBar, othersFoot]);

        const secOthers = el('div', { cls: 'others-wrap' }, [
          el('div', { cls: 'others-head' }, [
            el('div', { cls: 'others-meta' }, [othersCount, othersSync]),
            el('div', { cls: 'others-actions' }, [btnHotReload, btnToggleOthers]),
          ]),
          othersBody,
        ]);

        const popover = el('section', { cls: 'popover', hidden: true, role: 'dialog', 'aria-label': '额度与上下文详情' }, [
          secCtx,
          secPool,
          secOthers,
        ]);
        popShadow.appendChild(popover);

        refs = {
          popover,
          ctxScopePill,
          curUser,
          ctxBig,
          ctxSub,
          ctxTrackWrap,
          ctxTrack,
          ctxSegTip,
          ctxBarLeft,
          ctxBarRight,
          kvModel,
          kvSpeed,
          kvCache,
          poolCard,
          poolName,
          pacePill,
          poolSwitchHint,
          bar5h,
          val5h,
          barWeek,
          valWeek,
          poolNote,
          valBanner,
          valBannerText,
          valBannerBtn,
          othersCount,
          othersSync,
          iconRefreshAll,
          btnRefreshAll,
          btnHotReload,
          toggleOthersText,
          toggleOthersChev,
          btnToggleOthers,
          othersBody,
          othersList,
          switchStatusBar,
          switchSpinner,
          switchStatusText,
          kernelLabelEl,
        };

        popover.addEventListener('click', (ev) => ev.stopPropagation());

        poolCard.addEventListener('click', () => {
          state.pool = state.pool === 'gemini' ? 'claude' : 'gemini';
          state.userSelectedPool = true;
          renderAll();
        });

        btnRefreshAll.addEventListener('click', () => {
          void doRefreshAccounts('');
        });

        btnToggleOthers.addEventListener('click', () => {
          state.othersOpen = !state.othersOpen;
          if (state.othersOpen && !state.accounts.length) {
            void loadCachedAccounts();
          }
          renderPopover();
        });
      }

      document.querySelectorAll(`[${POPOVER_HOST_ATTR}="1"]`).forEach((n) => {
        if (n !== popHostEl) n.remove();
      });
      if (!popHostEl.isConnected) {
        document.body.appendChild(popHostEl);
      }
    }

    // ── 为单个聊天框构建轻量双弧圆环触发按钮 ──
    function createRingMount(anc) {
      const scope = detectComposerScope(anc);
      const rHost = el('div', {
        [HOST_ATTR]: '1',
        'data-agy-scope': scope,
        'data-ag-no-i18n': '',
        translate: 'no',
        'data-no-translate': 'true',
        'data-agy-no-translate': 'true',
      });
      const rShadow = rHost.attachShadow({ mode: 'open' });
      rShadow.appendChild(el('style', { text: RING_CSS }));

      const topTrack = svgEl('path', {
        d: TOP_ARC_D,
        fill: 'none',
        stroke: 'var(--arc-track)',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
      });
      const topArcVal = svgEl('path', {
        d: TOP_ARC_D,
        class: 'arc-val',
        fill: 'none',
        stroke: 'var(--arc-5h)',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
        'stroke-dasharray': TOP_ARC_LEN.toFixed(2),
        'stroke-dashoffset': TOP_ARC_LEN.toFixed(2),
      });
      const botTrack = svgEl('path', {
        d: BOT_ARC_D,
        fill: 'none',
        stroke: 'var(--arc-track)',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
      });
      const botArcVal = svgEl('path', {
        d: BOT_ARC_D,
        class: 'arc-val',
        fill: 'none',
        stroke: 'var(--arc-week)',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
        'stroke-dasharray': BOT_ARC_LEN.toFixed(2),
        'stroke-dashoffset': BOT_ARC_LEN.toFixed(2),
      });
      const coreDiamond = svgEl('g', {
        transform: 'translate(12 12) rotate(45)',
        class: 'core-diamond',
      }, [
        svgEl('rect', {
          x: '-2.65',
          y: '-2.65',
          width: '5.3',
          height: '5.3',
          rx: '1.35',
          fill: 'var(--core-fill)',
        }),
      ]);

      const ringSvg = svgEl('svg', { viewBox: '0 0 24 24', class: 'ring-svg', 'aria-hidden': 'true' }, [
        topTrack,
        topArcVal,
        botTrack,
        botArcVal,
        coreDiamond,
      ]);

      const trigger = el('button', {
        type: 'button',
        cls: 'trigger',
        'aria-label': '额度与上下文详情',
        'aria-expanded': 'false',
      }, [ringSvg]);

      const hoverTip = el('div', { cls: 'hover-tip mono', role: 'tooltip' });
      rShadow.appendChild(hoverTip);
      rShadow.appendChild(trigger);

      const entry = {
        anchorEl: anc,
        hostEl: rHost,
        shadow: rShadow,
        trigger,
        hoverTip,
        topArcVal,
        botArcVal,
        scope,
      };

      trigger.addEventListener('pointerenter', () => {
        if (!state.open) {
          const rect = trigger.getBoundingClientRect();
          hoverTip.classList.toggle('flip-left', rect.right < 230);
          hoverTip.classList.add('visible');
        }
      });
      trigger.addEventListener('pointerleave', () => {
        hoverTip.classList.remove('visible');
      });
      trigger.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (state.open && activeAnchorEl === entry.anchorEl) {
          closePopover();
          return;
        }
        const prevCid = lastActiveCid;
        activeAnchorEl = entry.anchorEl;
        activeScope = entry.scope;
        state.open = true;
        state.othersOpen = false;
        state.confirmSwitchId = '';
        const nextCid = detectActiveConversationId(entry.anchorEl) || '';
        if (nextCid !== prevCid) {
          lastCtxTrackKey = '';
        }
        ensurePopoverDom();
        renderAll();
        void pollLiveLocalTelemetry(true, true);
        void loadCachedAccounts();
        schedulePoll();
      });

      return entry;
    }

    // ── 查找全部可见聊天栏底部挂载点（支持主会话、新会话首页、侧边栏会话、子代理会话同屏共存） ──
    function findAllAnchors() {
      const excludedRe = '[data-testid="conversation-list-sidebar"], [data-agy-quota-drawer="1"], [hidden], [inert]';
      const isValid = (node) => {
        if (!node || !node.isConnected) return false;
        if (node.hidden || node.style?.display === 'none') return false;
        if (node.closest?.(excludedRe)) return false;
        try {
          const cs = getComputedStyle(node);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        } catch {}
        return true;
      };

      const composerBoxSel = '[data-testid="agent-input-box"], [data-side-panel-composer], [data-testid="subagent-tab-composer"], [data-testid="side-question-tab-composer"], #antigravity\\.agentSidePanelInputBox';
      const isPrimaryFooter = (node) => /\bagy-composer-footer\b/.test(String(node?.className || ''));
      const anchorPriority = (node) => {
        if (isPrimaryFooter(node)) return 3;
        const tid = String(node?.getAttribute?.('data-testid') || '');
        if (tid === 'composer-footer' || tid === 'agent-input-footer') return 2;
        if (tid === 'input-box-bottom-toolbar') return 1;
        return 0;
      };
      const isHomeTopLegacyToolbar = (node) => {
        if (anchorPriority(node) !== 1) return false;
        if (node.closest?.('[data-ag-cs-top-toolbar="1"]')) return true;
        // Antigravity 新建会话页顶部“此计算机 / 无项目”栏历史沿用 input-box-bottom-toolbar，
        // 当同一输入盒或同一主输入区已存在真正的底栏（.agy-composer-footer 等）时跳过顶栏
        const nodeBox = node.closest?.(composerBoxSel) || null;
        const scopeRoot = nodeBox || node.closest?.('.agy-home') || node.parentElement?.parentElement;
        if (!scopeRoot) return false;
        const primaryFooters = scopeRoot.querySelectorAll?.('.agy-composer-footer, [data-testid="composer-footer"], [data-testid="agent-input-footer"]') || [];
        for (const pf of primaryFooters) {
          if (pf === node || !isValid(pf)) continue;
          if (nodeBox) return true;
          if (!pf.closest?.('aside, [data-side-panel-composer], [data-testid="subagent-tab-composer"], [data-testid="side-question-tab-composer"]')) {
            return true;
          }
        }
        return false;
      };

      const found = [];
      const seen = new Set();
      const byBox = new Map();
      const addAnchor = (node) => {
        if (!node || seen.has(node) || !isValid(node)) return;
        if (isHomeTopLegacyToolbar(node)) return;
        const box = node.closest?.(composerBoxSel) || null;
        if (box) {
          const prev = byBox.get(box);
          if (prev) {
            if (anchorPriority(node) > anchorPriority(prev)) {
              const idx = found.indexOf(prev);
              if (idx >= 0) found[idx] = node;
              seen.delete(prev);
              seen.add(node);
              byBox.set(box, node);
            }
            return;
          }
          byBox.set(box, node);
        }
        seen.add(node);
        found.push(node);
      };

      const footers = document.querySelectorAll('.agy-composer-footer, [data-testid="input-box-bottom-toolbar"], [data-testid="composer-footer"], [data-testid="agent-input-footer"]');
      for (const ft of footers) {
        addAnchor(ft);
      }

      // 兼容尚未带有 agy-composer-footer 的侧边/子代理输入盒回退
      const inputBoxes = document.querySelectorAll('[data-testid="agent-input-box"], [data-side-panel-composer]');
      for (const box of inputBoxes) {
        if (!isValid(box)) continue;
        if (found.some((a) => box.contains(a))) continue;
        const probe = box.querySelector('[data-testid="context-usage-indicator"], [data-testid="model-selector-trigger"]');
        if (probe && probe.parentElement && isValid(probe.parentElement)) {
          addAnchor(probe.parentElement);
        }
      }

      return found;
    }

    function insertIntoAnchor(anc, rHost) {
      if (!anc || !rHost) return false;
      const nonPillKids = [...(anc.children || [])].filter((c) => c !== rHost && c.getAttribute?.(HOST_ATTR) !== '1');
      if (/\bagy-composer-footer\b/.test(String(anc.className || '')) && nonPillKids.length >= 2) {
        const last = nonPillKids[nonPillKids.length - 1];
        if (last && rHost.nextElementSibling !== last) {
          anc.insertBefore(rHost, last);
          return true;
        }
        if (rHost.parentElement === anc) return true;
      }
      if (rHost.parentElement !== anc) {
        anc.appendChild(rHost);
      }
      return true;
    }

    function ensureMounted() {
      if (destroyed) return false;
      drawer?.ensureMounted?.();
      ensurePopoverDom();

      const anchors = findAllAnchors();
      const anchorSet = new Set(anchors);
      let changed = false;

      // 卸载已关闭或不可见的聊天框实例
      for (const [anc, entry] of mounts.entries()) {
        if (!anchorSet.has(anc) || !anc.isConnected || !entry.hostEl.isConnected) {
          try { entry.hostEl.remove(); } catch {}
          mounts.delete(anc);
          if (activeAnchorEl === anc) {
            activeAnchorEl = null;
            if (state.open) closePopover();
          }
          changed = true;
        }
      }

      // 清理页面上可能残留的非受管旧圆环节点
      const managedHosts = new Set([...mounts.values()].map((e) => e.hostEl));
      document.querySelectorAll(`[${HOST_ATTR}="1"]`).forEach((n) => {
        if (!managedHosts.has(n)) n.remove();
      });

      // 为新出现的聊天框（主会话 / 侧边栏会话 / 子代理会话）挂载圆环
      for (const anc of anchors) {
        let entry = mounts.get(anc);
        if (!entry) {
          entry = createRingMount(anc);
          mounts.set(anc, entry);
          changed = true;
        } else {
          const nextScope = detectComposerScope(anc);
          if (entry.scope !== nextScope) {
            entry.scope = nextScope;
            entry.hostEl.setAttribute('data-agy-scope', nextScope);
          }
        }
        insertIntoAnchor(anc, entry.hostEl);
      }

      if (!activeAnchorEl || !mounts.has(activeAnchorEl)) {
        const fallback = getActiveMountEntry();
        activeAnchorEl = fallback?.anchorEl || null;
        activeScope = fallback?.scope || 'main';
      }

      syncTheme();
      if (changed) updateRingAndTooltip();
      return mounts.size > 0;
    }

    // 监听 SPA 对话切换 / 侧边栏与子代理面板挂载自动同步（带防抖）
    let mountDebounce = null;
    mountObserver = new MutationObserver(() => {
      if (destroyed || mountDebounce) return;
      mountDebounce = setTimeout(() => {
        mountDebounce = null;
        const prevCount = mounts.size;
        const ok = ensureMounted();
        if (ok && mounts.size !== prevCount) {
          void pollLiveLocalTelemetry(false);
        }
      }, 220);
    });
    if (document.body) {
      mountObserver.observe(document.body, { childList: true, subtree: true });
    }

    themeObserver = new MutationObserver(() => syncTheme());
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-ag-cs-theme', 'style'] });
    }

    if (typeof window.__agyQuotaDrawerFactory === 'function') {
      drawer = window.__agyQuotaDrawerFactory({
        callDaemon,
        getHostState: () => state,
        applyUpdatedAccounts: (nextAccounts) => {
          state.accounts = Array.isArray(nextAccounts) ? nextAccounts : [];
          state.accountsFetchedAt = Date.now();
          state.accountsError = '';
          renderAll();
        },
        detectLightTheme,
        createTierBadge,
        formatEta,
        formatRelativeAge,
        levelFromFraction,
        resolveDisplayPool,
        mergePoolForDisplay,
        refreshAccounts: (id) => doRefreshAccounts(id),
        switchAccount: (acc, opts) => doSwitchAccount(acc, opts),
        syncCurrentAccount: () => doSyncCurrentAccountNow(),
        reloadCachedAccounts: () => loadCachedAccounts(),
        onDrawerOpen: () => {
          if (state.open) closePopover();
          scheduleCountdownTick();
        },
      });
    }

    on(document, 'click', (ev) => {
      if (!state.open) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      if (popHostEl && (path.includes(popHostEl) || popHostEl.contains(ev.target))) return;
      for (const entry of mounts.values()) {
        if (path.includes(entry.hostEl) || entry.hostEl.contains(ev.target)) return;
      }
      closePopover();
    });

    on(window, 'resize', () => {
      if (state.open) positionPopover();
    });

    on(document, 'keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (drawer?.isOpen?.()) {
          if (drawer.getView?.() === 'add') {
            drawer.setAddViewForTest?.('list');
            return;
          }
          drawer.close();
          return;
        }
        if (state.open) {
          closePopover();
        }
      }
    });

    on(document, 'visibilitychange', () => {
      if (!document.hidden) {
        ensureMounted();
        void pollLiveLocalTelemetry(true);
        if (state.open || drawer?.isOpen?.()) void loadCachedAccounts();
        schedulePoll();
      } else if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    });

    // 从内置账号管理终端切回 Antigravity 窗口时自动重读一次本地缓存，新增/删除账号立即可见
    on(window, 'focus', () => {
      if (!destroyed && (state.open || drawer?.isOpen?.())) {
        void loadCachedAccounts();
        void pollLiveLocalTelemetry(false);
      }
    });

    ensureMounted();
    renderAll();
    void loadCachedAccounts();
    void pollLiveLocalTelemetry(true);
    schedulePoll();

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (pollTimer) clearTimeout(pollTimer);
      if (countdownTickTimer) clearInterval(countdownTickTimer);
      if (mountDebounce) clearTimeout(mountDebounce);
      try { mountObserver?.disconnect(); } catch {}
      try { themeObserver?.disconnect(); } catch {}
      try { drawer?.destroy?.(); } catch {}
      drawer = null;
      while (cleanups.length) {
        try { cleanups.pop()(); } catch {}
      }
      for (const item of rpcPending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('Widget destroyed'));
      }
      rpcPending.clear();
      for (const entry of mounts.values()) {
        try { entry.hostEl.remove(); } catch {}
      }
      mounts.clear();
      try { popHostEl?.remove(); } catch {}
      popHostEl = null;
      popShadow = null;
      activeAnchorEl = null;
      refs = null;
      if (window.__agyQuotaPill && window.__agyQuotaPill.destroy === destroy) {
        delete window.__agyQuotaPill;
      }
    }

    return {
      version: VERSION,
      ensureMounted,
      destroy,
      getDebugState: () => ({
        version: VERSION,
        mounted: mounts.size > 0,
        mountedCount: mounts.size,
        mountedScopes: [...mounts.values()].map((e) => e.scope),
        activeScope,
        activeCascadeId: lastActiveCid || null,
        navMounted: Boolean(drawer?.isNavMounted?.()),
        drawerOpen: Boolean(drawer?.isOpen?.()),
        drawerView: drawer?.getView?.() || 'list',
        open: state.open,
        othersOpen: state.othersOpen,
        pool: state.pool,
        hasLiveEmail: Boolean(state.liveEmail),
        liveTier: state.liveTier ? { id: state.liveTier.id, shortLabel: state.liveTier.shortLabel, tierId: state.liveTier.tierId || null } : null,
        accountsCount: state.accounts.length,
        otherAccountsCount: getOtherAccounts().length,
        kernelSource: state.kernelSource,
        ctxModel: state.ctx.model,
        ctxUsedFraction: state.ctx.usedFraction,
        ctxSegments: (state.ctx.segments || []).map((s) => ({
          id: s.id,
          label: s.label,
          tokens: s.tokens,
          pctOfMax: Number(s.pctOfMax.toFixed(2)),
        })),
        liveFiveHourPct: state.livePools[state.pool]?.fiveHour?.percentage ?? null,
        liveWeeklyPct: state.livePools[state.pool]?.weekly?.percentage ?? null,
        liveValidationRequired: Boolean(state.liveValidation?.required),
        activeForceRefreshIntervalMs: ACTIVE_FORCE_REFRESH_INTERVAL_MS,
        lastForcedLiveQuotaAt,
      }),
      setValidationForTest: (val) => {
        state.liveValidation = val && val.required
          ? { required: true, message: String(val.message || 'Google 要求完成网页安全核验（Verify your account），验证通过后额度将自动恢复'), url: String(val.url || '') }
          : null;
        renderAll();
      },
      resolveDisplayPoolForTest: (poolObj, opts) => resolveDisplayPool(poolObj, opts),
      formatEtaForTest: (iso, nowMs) => formatEta(iso, nowMs),
      setOpenForTest: (open, othersOpen) => {
        if (open) {
          ensureMounted();
          const entry = getActiveMountEntry();
          if (entry) {
            activeAnchorEl = entry.anchorEl;
            activeScope = entry.scope;
          }
        }
        state.open = Boolean(open);
        if (othersOpen !== undefined) state.othersOpen = Boolean(othersOpen);
        else if (!state.open) state.othersOpen = false;
        renderAll();
      },
      setDrawerOpenForTest: (open) => {
        if (open) drawer?.open?.();
        else drawer?.close?.();
      },
      setAddViewForTest: (tab) => {
        drawer?.setAddViewForTest?.(tab);
      },
      setHoverTipForTest: (visible) => {
        const entry = getActiveMountEntry();
        if (!entry) return;
        entry.hoverTip.classList.toggle('visible', Boolean(visible));
      },
      setHoverSegmentForTest: (segId) => {
        if (!refs) return;
        if (!segId) {
          showCtxSegTip('', null);
          return;
        }
        const node = refs.ctxTrack.querySelector(`[data-seg-id="${segId}"]`);
        if (node) showCtxSegTip(segId, node);
      },
      setPoolForTest: (pool) => {
        if (pool === 'gemini' || pool === 'claude') {
          state.pool = pool;
          state.userSelectedPool = true;
          renderAll();
        }
      },
    };
  }

  window.__agyQuotaPill = createController();
})();
