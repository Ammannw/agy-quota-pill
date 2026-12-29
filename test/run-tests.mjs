import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import {
  AgySwitchBridge,
  classifyPlanTier,
  normalizeAccountEntry,
} from '../src/agy-switch-bridge.mjs';
import { TierCacheStore, probeLoadCodeAssistTier } from '../src/tier-resolver.mjs';
import {
  SUPPRESSED_EMAILS_FILENAME,
  deleteLocalAccount,
  listLocalAccounts,
  loadSuppressedEmails,
  reorderLocalAccounts,
  updateLocalAccountLabel,
} from '../src/account-store.mjs';
import {
  ACCOUNT_VAULT_TARGET_PREFIX,
  buildAccountVaultTarget,
  createMemoryTokenVault,
  createWinCredTokenVault,
  deleteWindowsCredential,
  hasPlaintextSecrets,
  migratePlaintextAccountsToVault,
  readSwitchBatchSnapshot,
  stripTokenSecretsForFile,
  writeAndVerifyWindowsCredential,
} from '../src/token-vault.mjs';
import {
  CRED_MAX_CREDENTIAL_BLOB_SIZE,
  LEGACY_CREDENTIAL_TARGET,
  SELFTEST_TARGET_PREFIX,
  UNIFIED_CREDENTIAL_TARGET,
  UNIFIED_SESSION_MARKER,
  applyAccountCredentialsRouted,
  buildPersonalCredentialBlob,
  buildUnifiedCredentialBlob,
  deleteSelftestCredential,
  mergePoolsIntoQuota,
  pickActiveAntigravityCredential,
  readWindowsCredentialsRaw,
  syncLiveAccountFromKeyring,
  syncLiveQuotaToStore,
  writeWindowsCredential,
} from '../src/live-sync.mjs';
import {
  CLOUD_OAUTH_CLIENT_ID,
  FLEXIBLE_API_SCOPE,
  PERSONAL_OAUTH_CLIENT_ID,
  UNIFIED_OAUTH_CLIENT_KEY,
  buildIsolatedAgyEnv,
  classifyAgyError,
  compareSemver,
  extractAgyUsageResult,
  extractCompleteAgyAuthUrl,
  fetchAccountQuotaViaAgy,
  inferAuthChannelFromToken,
  normalizeAgyUsageToQuotaGroups,
  openExternalUrl,
  parseAgyStatusEmail,
  parseAgyVersion,
  sanitizeAuthCodeInput,
  upsertAccountFromAgyToken,
  verifyAgyCliLogIdentity,
} from '../src/agy-cli.mjs';
import {
  buildHotReloadStatusPath,
  buildRestartWorkerScript,
  launchDetachedViaExplorer,
  readHotReloadStatus,
  redactSensitiveText,
  resolveAntigravityExePath,
} from '../src/detached-switch.mjs';
import { CdpPageSession, isEligibleAntigravityPage } from '../src/cdp-client.mjs';
import {
  CDP_OPT_IN_FLAG,
  PATCHED_SHORTCUTS_FILENAME,
  appendCdpFlag,
  ensureShortcutsCdpFlag,
  hasRemoteDebuggingPortFlag,
  isAntigravityExeTarget,
  readPatchedShortcutsRecord,
  restoreShortcutsCdpFlag,
  stripCdpFlag,
} from '../src/shortcut-guard.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('classifyPlanTier maps free / pro / ultra5x / ultra20x accurately including official tierId', () => {
  assert.equal(classifyPlanTier('Free', '').id, 'free');
  assert.equal(classifyPlanTier('', '').id, 'free');
  assert.equal(classifyPlanTier('Google AI Pro', '').id, 'pro');
  assert.equal(classifyPlanTier('Google AI Pro', '').shortLabel, 'PRO');
  assert.equal(classifyPlanTier('Google AI Plus', '', 'g1-plus-tier').shortLabel, 'PLUS');
  // 未提供 tierId 且无手标备注时，通用 Ultra 显示 ULTRA 并标记 unresolvedUltra
  const genericUltra = classifyPlanTier('Google AI Ultra', '');
  assert.equal(genericUltra.id, 'ultra5x');
  assert.equal(genericUltra.shortLabel, 'ULTRA');
  assert.equal(genericUltra.unresolvedUltra, true);
  // Google 官方精确 tierId 识别：g1-ultra-lite-tier = U5x，g1-ultra-tier = U20x
  const lite = classifyPlanTier('Google AI Ultra', '', 'g1-ultra-lite-tier');
  assert.equal(lite.id, 'ultra5x');
  assert.equal(lite.shortLabel, 'U5x');
  assert.equal(lite.unresolvedUltra, false);
  const full = classifyPlanTier('Google AI Ultra', '', 'g1-ultra-tier');
  assert.equal(full.id, 'ultra20x');
  assert.equal(full.shortLabel, 'U20x');
  assert.equal(full.unresolvedUltra, false);
  // 用户手动备注优先级高于自动识别
  assert.equal(classifyPlanTier('Google AI Ultra', '主力 5x', 'g1-ultra-tier').shortLabel, 'U5x');
  assert.equal(classifyPlanTier('Google AI Ultra', '20x 备用', 'g1-ultra-lite-tier').shortLabel, 'U20x');
  assert.equal(classifyPlanTier('ultra20x', '').id, 'ultra20x');
  // 企业团队版（Gemini Teams Standard / Premium）识别与徽章区分
  const teamPrem = classifyPlanTier('Gemini Teams Premium', '', 'ws-gemini-teams-premium-tier');
  assert.equal(teamPrem.id, 'team_premium');
  assert.equal(teamPrem.shortLabel, 'TEAM+');
  assert.equal(teamPrem.isTeam, true);
  const teamStd = classifyPlanTier('', '', 'ws-gemini-teams-standard-tier');
  assert.equal(teamStd.id, 'team');
  assert.equal(teamStd.shortLabel, 'TEAM');
  assert.equal(teamStd.isTeam, true);
  assert.equal(classifyPlanTier('Gemini Teams Premium', '').shortLabel, 'TEAM+');
  assert.equal(classifyPlanTier('Gemini Teams Standard', '').shortLabel, 'TEAM');
  assert.equal(classifyPlanTier('Gemini Teams', '').shortLabel, 'TEAM');
});

test('Scheme B probes loadCodeAssist for Ultra accounts on refresh, caches tierId, skips Pro, and never leaks tokens', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-qp-tier-'));
  const accDir = path.join(tmpDir, 'accounts');
  const cachePath = path.join(tmpDir, '.tier-cache.json');
  fs.mkdirSync(accDir, { recursive: true });
  const ultraId = '11111111-2222-3333-4444-555555555555';
  const proId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const vault = createMemoryTokenVault();
  await vault.save(ultraId, { access_token: 'secret-ultra-tok', refresh_token: 'rt-ultra', email: 'ultra@example.com' });
  await vault.save(proId, { access_token: 'secret-pro-tok', refresh_token: 'rt-pro', email: 'pro@example.com' });
  fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
    version: '2.0',
    accounts: [
      { id: ultraId, email: 'ultra@example.com', disabled: false },
      { id: proId, email: 'pro@example.com', disabled: false },
    ],
    current_account_id: ultraId,
  }));
  fs.writeFileSync(path.join(accDir, `${ultraId}.json`), JSON.stringify({
    id: ultraId,
    email: 'ultra@example.com',
    token: stripTokenSecretsForFile({ email: 'ultra@example.com', oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY }, ultraId, 'ultra@example.com'),
    quota: { subscription_tier: 'Google AI Ultra', quota_groups: [] },
  }));
  fs.writeFileSync(path.join(accDir, `${proId}.json`), JSON.stringify({
    id: proId,
    email: 'pro@example.com',
    token: stripTokenSecretsForFile({ email: 'pro@example.com', oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY }, proId, 'pro@example.com'),
    quota: { subscription_tier: 'Google AI Pro', quota_groups: [] },
  }));

  try {
    const fetchCalls = [];
    const fakeFetch = async (url, opts) => {
      fetchCalls.push({ url, auth: opts?.headers?.Authorization });
      if (fetchCalls.length === 1) return { ok: false, status: 503 }; // 测试端点自动兜底
      return {
        ok: true,
        async json() {
          return { paidTier: { id: 'g1-ultra-lite-tier', name: 'Google AI Ultra' } };
        },
      };
    };

    const bridge = new AgySwitchBridge({
      pluginRoot: tmpDir,
      dataDir: tmpDir,
      tierCachePath: cachePath,
      tokenVault: vault,
      fetchFn: fakeFetch,
      probeAgyCliFn: async () => ({ exists: true, binPath: 'fake-agy', version: '1.6.3', quotaReady: true, unifiedReady: true }),
      fetchQuotaAgyFn: async () => ({ ok: true, authChannel: 'unified', renewed: false }),
    });

    const refreshed = await bridge.refreshAccounts('');
    assert.equal(refreshed.engine, 'agy-cli');
    const ultraAcc = refreshed.accounts.find((a) => a.id === ultraId);
    const proAcc = refreshed.accounts.find((a) => a.id === proId);
    assert.equal(ultraAcc.tier.id, 'ultra5x');
    assert.equal(ultraAcc.tier.shortLabel, 'U5x');
    assert.equal(ultraAcc.tier.tierId, 'g1-ultra-lite-tier');
    assert.equal(proAcc.tier.shortLabel, 'PRO');
    // 仅探测了 Ultra 账号（第1次503兜底第2次成功），未触碰 Pro 账号
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls.every((c) => c.auth === 'Bearer secret-ultra-tok'), true);

    // 确认落盘缓存无任何 token 泄露且重启可复读
    const cacheRaw = fs.readFileSync(cachePath, 'utf8');
    assert.equal(cacheRaw.includes('secret-ultra-tok'), false);
    const reloaded = new TierCacheStore({ cachePath });
    assert.equal(reloaded.getByEmail('ULTRA@EXAMPLE.COM')?.tierId, 'g1-ultra-lite-tier');

    // 验证独立 probeLoadCodeAssistTier 返回 null 安全容错
    const nullRes = await probeLoadCodeAssistTier({ accessToken: '', fetchFn: fakeFetch });
    assert.equal(nullRes, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('openExternalUrl enforces strict Google OAuth and signin allowlist', () => {
  assert.throws(() => openExternalUrl('https://evil.example.com/phish'), /仅允许打开官方 Google OAuth/);
  assert.throws(() => openExternalUrl('javascript:alert(1)'), /仅允许打开官方 Google OAuth/);
});

test('normalizeAccountEntry extracts pools without leaking tokens', () => {
  const entry = normalizeAccountEntry({
    id: 'acc-1',
    email: 'demo@example.com',
    custom_label: '20x',
    disabled: false,
    validation_blocked: false,
    is_current: true,
    token: { access_token: 'secret-should-never-appear' },
    quota: {
      last_updated: 1796527092,
      subscription_tier: 'Google AI Ultra',
      is_forbidden: false,
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [
            { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.94, remaining_fraction_known: true, reset_time: '2026-12-07T00:00:00Z' },
            { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.82, remaining_fraction_known: true, reset_time: '2026-12-13T00:00:00Z' },
          ],
        },
        {
          display_name: 'Claude and GPT models',
          buckets: [
            { bucket_id: '3p-5h', window: '5h', remaining_fraction: 0.5, remaining_fraction_known: true, reset_time: '' },
            { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0.07, remaining_fraction_known: true, reset_time: '' },
          ],
        },
      ],
    },
  });

  assert.equal(entry.id, 'acc-1');
  assert.equal(entry.tier.id, 'ultra20x');
  assert.equal(entry.pools.gemini.fiveHour.percentage, 94);
  assert.equal(entry.pools.gemini.weekly.percentage, 82);
  assert.equal(entry.pools.claude.fiveHour.percentage, 50);
  assert.equal(entry.pools.claude.weekly.percentage, 7);
  assert.equal(JSON.stringify(entry).includes('secret-should-never-appear'), false);
});

test('AgySwitchBridge uses pure agy CLI + vault, warns on multi-window restart, and keeps window open on failure', async () => {
  const restarts = [];
  const appliedCreds = [];
  let credMode = 'ok';
  let agyCliReady = true;
  let windowCount = 1;
  const vault = createMemoryTokenVault();
  const fakeApplyCreds = async (opts) => {
    appliedCreds.push(opts);
    if (credMode === 'fail') throw new Error('readback mismatch');
    return { ok: true, authChannel: opts.authChannel || 'unified', target: opts.authChannel === 'personal' ? LEGACY_CREDENTIAL_TARGET : UNIFIED_CREDENTIAL_TARGET, keptWriterId: true, touchedFiles: 2 };
  };
  const fakeRestart = async (opts) => {
    restarts.push({ ...opts, credsBefore: appliedCreds.length });
    return { launched: true, via: 'explorer', logPath: 'fake-switch.log' };
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sw-bridge-'));

  try {
    fs.mkdirSync(path.join(tmpDir, 'accounts'), { recursive: true });
    await vault.save('known-11111111', {
      access_token: 'at-valid',
      refresh_token: 'rt-valid',
      expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
      oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY,
      email: 'a@example.com',
    });
    fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
      version: '2.0',
      accounts: [{ id: 'known-11111111', email: 'a@example.com', disabled: false }],
      current_account_id: 'known-11111111',
      current_target_ide: 'app',
    }));
    fs.writeFileSync(path.join(tmpDir, 'accounts', 'known-11111111.json'), JSON.stringify({
      id: 'known-11111111',
      email: 'a@example.com',
      token: stripTokenSecretsForFile({
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY,
        email: 'a@example.com',
      }, 'known-11111111', 'a@example.com'),
      quota: { subscription_tier: 'Google AI Pro', quota_groups: [] },
    }));
    const bridge = new AgySwitchBridge({
      pluginRoot: tmpDir,
      dataDir: tmpDir,
      tokenVault: vault,
      platform: 'win32',
      readCredentialFn: async () => null,
      dispatchRestartFn: fakeRestart,
      applyCredentialsFn: fakeApplyCreds,
      countMainWindowsFn: async () => ({ count: windowCount, pids: windowCount > 1 ? [100, 200] : [100] }),
      probeAgyCliFn: async () => ({ exists: agyCliReady, binPath: 'fake-agy', version: '1.6.3', quotaReady: agyCliReady, unifiedReady: agyCliReady }),
      fetchQuotaAgyFn: async () => ({ ok: true, authChannel: 'unified', renewed: true }),
    });
    const list = await bridge.listAccountsCached();
    assert.equal(list.kernelSource, 'native');
    assert.equal(list.accounts.length, 1);
    assert.equal(list.accounts[0].authChannel, 'unified');

    await assert.rejects(() => bridge.refreshAccounts('unknown-evil'), /未找到指定账号/);
    await assert.rejects(() => bridge.switchAccount('unknown-evil'), /目标账号不在已知列表中/);
    await assert.rejects(() => bridge.openAccountManager(), /已停用旧版终端管理工具/);

    // 0) 常规重启检测到多个主窗口时：未确认前不写凭据、不关窗
    windowCount = 2;
    const warnMulti = await bridge.switchAccount('known-11111111');
    assert.equal(warnMulti.ok, false);
    assert.equal(warnMulti.needsMultiWindowConfirm, true);
    assert.equal(warnMulti.windowCount, 2);
    assert.equal(appliedCreds.length, 0);
    assert.equal(restarts.length, 0);

    // 用户确认关闭全部窗口后可正常继续
    const confirmedMulti = await bridge.switchAccount('known-11111111', null, { confirmMultiWindow: true });
    assert.equal(confirmedMulti.ok, true);
    assert.equal(restarts.length, 1);
    windowCount = 1;

    // 1) agy 主路径：单窗口常规重启无缝通过
    bridge._switchInFlight = false;
    const swPrimary = await bridge.switchAccount('known-11111111');
    assert.equal(swPrimary.ok, true);
    assert.equal(swPrimary.mode, 'agy-routed+restart');
    assert.equal(swPrimary.authChannel, 'unified');
    assert.equal(restarts.length, 2);
    assert.equal(restarts[1].mode, 'restart-only');
    assert.equal(restarts[1].credsBefore, 2);

    // 2) agy 主路径：免关窗热切（hot-reload-ls）
    bridge._switchInFlight = false;
    const swHot = await bridge.switchAccount('known-11111111', null, { hotReload: true });
    assert.equal(swHot.ok, true);
    assert.equal(swHot.mode, 'agy-routed+hot-reload-ls');
    assert.equal(swHot.hotReload, true);
    assert.ok(swHot.hotReloadJobId, 'hot-reload should return a tracking jobId');
    assert.equal(restarts[2].mode, 'hot-reload-ls');
    assert.equal(restarts[2].jobId, swHot.hotReloadJobId);
    assert.equal(bridge.getHotReloadStatus(swHot.hotReloadJobId).status, 'pending');
    fs.writeFileSync(
      restarts[2].resultPath,
      JSON.stringify({ jobId: swHot.hotReloadJobId, ok: true, status: 'respawned', oldPids: 101, newPids: 202, ownerPids: 99, message: 'old=101 new=202' }),
      'utf8'
    );
    const st = bridge.getHotReloadStatus(swHot.hotReloadJobId);
    assert.equal(st.status, 'respawned');
    assert.equal(st.ok, true);
    assert.deepEqual(st.oldPids, [101]);
    assert.deepEqual(st.newPids, [202]);
    assert.equal(bridge.getHotReloadStatus('other-job-id').status, 'pending');

    // 3) 凭据写入失败时不重启、不关窗
    bridge._switchInFlight = false;
    credMode = 'fail';
    await assert.rejects(() => bridge.switchAccount('known-11111111'), /写入登录凭据失败（未关闭窗口）/);
    assert.equal(restarts.length, 3);
    credMode = 'ok';

    // 4) agy CLI 缺失时：刷新/导入 Token 显式报错；已验 unified 且有双令牌的过期号支持快速切号，未知通道/强制续期则拦截不关窗
    agyCliReady = false;
    await assert.rejects(() => bridge.refreshAccounts(''), /未检测到可用官方 agy CLI/);
    await assert.rejects(() => bridge.submitAddAccountToken('1//dummy-token-0123456789'), /未检测到可用官方 agy CLI/);

    // 已确认 unified 通道且保险库仍有 access_token + refresh_token，即使过期也跳过 agy usage 直接快切
    fs.writeFileSync(path.join(tmpDir, 'accounts', 'known-11111111.json'), JSON.stringify({
      id: 'known-11111111',
      email: 'a@example.com',
      token: stripTokenSecretsForFile({ expiry_timestamp: 100, oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY, email: 'a@example.com' }, 'known-11111111', 'a@example.com'),
    }));
    bridge._switchInFlight = false;
    const swExpiredFast = await bridge.switchAccount('known-11111111');
    assert.equal(swExpiredFast.ok, true);
    assert.equal(restarts.length, 4);

    // 显式要求 forceRenew 或通道未知且无 agy CLI 时，显式报错且不关窗
    bridge._switchInFlight = false;
    await assert.rejects(() => bridge.switchAccount('known-11111111', null, { forceRenew: true }), /官方 agy CLI/);
    assert.equal(restarts.length, 4);
    fs.writeFileSync(path.join(tmpDir, 'accounts', 'known-11111111.json'), JSON.stringify({
      id: 'known-11111111',
      email: 'a@example.com',
      token: stripTokenSecretsForFile({ expiry_timestamp: 100, email: 'a@example.com' }, 'known-11111111', 'a@example.com'),
    }));
    bridge._switchInFlight = false;
    await assert.rejects(() => bridge.switchAccount('known-11111111'), /官方 agy CLI/);
    assert.equal(restarts.length, 4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shortcut flag helpers preserve user args and match only Antigravity.exe', () => {
  assert.equal(isAntigravityExeTarget('C:\\Users\\Admin\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe'), true);
  assert.equal(isAntigravityExeTarget('C:\\Users\\Admin\\AppData\\Local\\agy-switch\\agy-switch-desktop.exe'), false);
  assert.equal(isAntigravityExeTarget('C:\\Users\\Admin\\Uninstall Antigravity.exe'), false);

  assert.equal(hasRemoteDebuggingPortFlag('--remote-debugging-port=0'), true);
  assert.equal(hasRemoteDebuggingPortFlag('--foo "a b" --remote-debugging-port=9222'), true);
  assert.equal(hasRemoteDebuggingPortFlag('--user-data-dir="C:\\My Path"'), false);

  const a1 = appendCdpFlag('');
  assert.deepEqual(a1, { args: CDP_OPT_IN_FLAG, changed: true });
  const a2 = appendCdpFlag('--user-data-dir="C:\\My Path"');
  assert.deepEqual(a2, { args: '--user-data-dir="C:\\My Path" --remote-debugging-port=0', changed: true });
  const a3 = appendCdpFlag('--remote-debugging-port=9222');
  assert.deepEqual(a3, { args: '--remote-debugging-port=9222', changed: false });

  const s1 = stripCdpFlag('--user-data-dir="C:\\My Path" --remote-debugging-port=0 --extra');
  assert.deepEqual(s1, { args: '--user-data-dir="C:\\My Path" --extra', changed: true });
  const s2 = stripCdpFlag('--remote-debugging-port=9222');
  assert.deepEqual(s2, { args: '--remote-debugging-port=9222', changed: false });
});

test('real Windows .lnk shortcut guard patches cleanly, coexists with pre-patched links, and restores only owned links', async () => {
  if (process.platform !== 'win32') return;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-qp-lnk-'));
  const scanDir = path.join(tmpDir, 'shortcuts');
  const pluginDir = path.join(tmpDir, 'plugin');
  fs.mkdirSync(scanDir, { recursive: true });
  fs.mkdirSync(pluginDir, { recursive: true });

  const lnkFresh = path.join(scanDir, 'Antigravity-Fresh.lnk');
  const lnkPrePatched = path.join(scanDir, 'Antigravity-Prism.lnk');
  const lnkOther = path.join(scanDir, 'OtherTool.lnk');

  try {
    const createScript = `
$sh = New-Object -ComObject WScript.Shell
$s1 = $sh.CreateShortcut($env:LNK1); $s1.TargetPath = 'C:\\Fake\\Antigravity.exe'; $s1.Arguments = '--existing-arg'; $s1.Save()
$s2 = $sh.CreateShortcut($env:LNK2); $s2.TargetPath = 'C:\\Fake\\Antigravity.exe'; $s2.Arguments = '--remote-debugging-port=0'; $s2.Save()
$s3 = $sh.CreateShortcut($env:LNK3); $s3.TargetPath = 'C:\\Fake\\agy-switch-desktop.exe'; $s3.Arguments = ''; $s3.Save()
`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', createScript], {
      windowsHide: true,
      env: { ...process.env, LNK1: lnkFresh, LNK2: lnkPrePatched, LNK3: lnkOther },
    });

    const patchedRes = await ensureShortcutsCdpFlag({ pluginDir, searchDirs: [scanDir] });
    assert.equal(patchedRes.supported, true);
    assert.equal(patchedRes.matched, 2);
    assert.deepEqual(patchedRes.patched.map((p) => path.basename(p)), ['Antigravity-Fresh.lnk']);
    assert.deepEqual(patchedRes.alreadySet.map((p) => path.basename(p)), ['Antigravity-Prism.lnk']);
    assert.deepEqual(readPatchedShortcutsRecord(pluginDir).map((p) => path.basename(p)), ['Antigravity-Fresh.lnk']);

    // 二次运行幂等：不再修改任何文件
    const secondRun = await ensureShortcutsCdpFlag({ pluginDir, searchDirs: [scanDir] });
    assert.equal(secondRun.patched.length, 0);
    assert.equal(secondRun.alreadySet.length, 2);

    // 还原时仅撤回本插件自己补过的 Fresh 快捷方式，保留 Prism 的预置参数
    const restoredRes = await restoreShortcutsCdpFlag({ pluginDir, searchDirs: [scanDir] });
    assert.deepEqual(restoredRes.restored.map((p) => path.basename(p)), ['Antigravity-Fresh.lnk']);
    assert.equal(fs.existsSync(path.join(pluginDir, PATCHED_SHORTCUTS_FILENAME)), false);

    // 读回核实实际 .lnk 参数内容
    const readScript = `
$sh = New-Object -ComObject WScript.Shell
[PSCustomObject]@{
  fresh = $sh.CreateShortcut($env:LNK1).Arguments
  prism = $sh.CreateShortcut($env:LNK2).Arguments
  other = $sh.CreateShortcut($env:LNK3).Arguments
} | ConvertTo-Json -Compress
`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', readScript], {
      windowsHide: true,
      env: { ...process.env, LNK1: lnkFresh, LNK2: lnkPrePatched, LNK3: lnkOther },
    });
    const after = JSON.parse(stdout.trim());
    assert.equal(after.fresh, '--existing-arg');
    assert.equal(after.prism, '--remote-debugging-port=0');
    assert.equal(after.other, '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('token-vault migrates plaintext JSON safely after readback verification, rejects oversize/mismatch, guards delete whitelist, and round-trips real Windows CredWrite', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-vault-mig-'));
  const accDir = path.join(tmpDir, 'accounts');
  fs.mkdirSync(accDir, { recursive: true });
  const okId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const bigId = '22222222-aaaa-4bbb-8ccc-222222222222';
  const badId = '33333333-aaaa-4bbb-8ccc-333333333333';
  fs.writeFileSync(path.join(accDir, `${okId}.json`), JSON.stringify({
    id: okId,
    email: 'ok@example.com',
    token: { access_token: 'at-ok', refresh_token: 'rt-ok', oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY, email: 'ok@example.com' },
  }));
  fs.writeFileSync(path.join(accDir, `${bigId}.json`), JSON.stringify({
    id: bigId,
    email: 'big@example.com',
    token: { access_token: 'x'.repeat(CRED_MAX_CREDENTIAL_BLOB_SIZE), refresh_token: 'rt-big', email: 'big@example.com' },
  }));
  fs.writeFileSync(path.join(accDir, `${badId}.json`), JSON.stringify({
    id: badId,
    email: 'bad@example.com',
    token: { access_token: 'at-bad', refresh_token: 'rt-bad', email: 'bad@example.com' },
  }));

  try {
    // 1) 回读不一致时绝不清空原文件
    const mismatchVault = createWinCredTokenVault({
      platform: 'win32',
      writeFn: async () => {},
      readRawFn: async () => [{ target: buildAccountVaultTarget(badId), data: { email: 'bad@example.com', access_token: 'WRONG', refresh_token: 'rt-bad' } }],
    });
    const mBad = await migratePlaintextAccountsToVault({ dataDir: tmpDir, tokenVault: mismatchVault });
    assert.equal(mBad.migrated.length, 0);
    assert.equal(mBad.errors.length, 3);
    assert.equal(hasPlaintextSecrets(JSON.parse(fs.readFileSync(path.join(accDir, `${badId}.json`), 'utf8')).token), true);

    // 2) 正常账号（含刚才保留未清的 badId）迁入后清空 JSON 明文；超限账号保留原文件并报错
    const mem = createMemoryTokenVault();
    const mig = await migratePlaintextAccountsToVault({ dataDir: tmpDir, tokenVault: mem });
    assert.deepEqual(mig.migrated.sort(), [badId, okId].sort());
    assert.equal(mig.errors.length, 1);
    assert.equal(mig.errors[0].id, bigId);

    const okFile = JSON.parse(fs.readFileSync(path.join(accDir, `${okId}.json`), 'utf8'));
    assert.equal(hasPlaintextSecrets(okFile.token), false);
    assert.equal(okFile.token.storage, 'wincred');
    assert.equal(okFile.token.vault_target, `${ACCOUNT_VAULT_TARGET_PREFIX}${okId}`);
    assert.equal((await mem.load(okId)).refresh_token, 'rt-ok');
    assert.equal(hasPlaintextSecrets(JSON.parse(fs.readFileSync(path.join(accDir, `${bigId}.json`), 'utf8')).token), true);

    // 3) 拒绝删除桌面主凭据
    await assert.rejects(() => deleteWindowsCredential({ target: UNIFIED_CREDENTIAL_TARGET, platform: 'win32' }), /拒绝删除非白名单凭据/);
    await assert.rejects(() => deleteWindowsCredential({ target: LEGACY_CREDENTIAL_TARGET, platform: 'win32' }), /拒绝删除非白名单凭据/);

    // 4) 真实 Windows 凭据管理器保险库读写回读与清理
    if (process.platform === 'win32') {
      const realId = `selftest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const realVault = createWinCredTokenVault({ platform: 'win32' });
      try {
        const saved = await realVault.save(realId, {
          access_token: 'dummy-vault-at',
          refresh_token: 'dummy-vault-rt',
          email: 'vault@example.com',
          oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY,
        });
        assert.ok(saved.bytes < CRED_MAX_CREDENTIAL_BLOB_SIZE);
        const loaded = await realVault.load(realId);
        assert.equal(loaded.refresh_token, 'dummy-vault-rt');
        assert.equal(loaded.email, 'vault@example.com');

        // 单次 PowerShell 批量快照 + 写入回读一体化验证
        const snap = await readSwitchBatchSnapshot({
          targets: [buildAccountVaultTarget(realId)],
          includeWindowCount: true,
        });
        assert.ok(Array.isArray(snap.windowPids));
        assert.equal(snap.entries.length, 1);
        assert.equal(snap.entries[0].data.refresh_token, 'dummy-vault-rt');

        const wv = await writeAndVerifyWindowsCredential({
          target: buildAccountVaultTarget(realId),
          user: 'account',
          data: { access_token: 'wv-at', refresh_token: 'wv-rt', email: 'vault@example.com' },
        });
        assert.equal(wv.data.refresh_token, 'wv-rt');
      } finally {
        await realVault.delete(realId);
      }
      assert.equal(await realVault.load(realId), null);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isEligibleAntigravityPage and CdpPageSession enforce tight matching and fail-closed context check', async () => {
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'https://127.0.0.1:43210/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), true);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'http://127.0.0.1:43273/?project=abc', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), true);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'https://127.0.0.1:43210/', title: '', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), false);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'app://other-app/index.html', title: 'Other', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), false);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'vscode-file://vscode-app/workbench.html', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), true);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'devtools://devtools/bundled/inspector.html', title: 'DevTools', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), false);
  assert.equal(isEligibleAntigravityPage({ type: 'page', url: 'plugin://swarm/', title: 'Swarm', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), false);
  assert.equal(isEligibleAntigravityPage({ type: 'iframe', url: 'https://127.0.0.1:43210/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }), false);

  const calls = [];
  const sess = new CdpPageSession('ws://127.0.0.1:1/x', { onBindingCall: (p) => calls.push(p) });
  sess.mainFrameId = 'main-frame';
  // 未收到 executionContextCreated 前必须 fail-closed 拒绝调用
  sess._handleMessage(JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: '__agyQuotaPillRpc', payload: 'early', executionContextId: 1 } }));
  assert.equal(calls.length, 0);
  // 子 iframe 默认上下文拒绝
  sess._handleMessage(JSON.stringify({ method: 'Runtime.executionContextCreated', params: { context: { id: 9, auxData: { isDefault: true, frameId: 'sub-frame' } } } }));
  sess._handleMessage(JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: '__agyQuotaPillRpc', payload: 'iframe', executionContextId: 9 } }));
  assert.equal(calls.length, 0);
  // 主帧默认上下文放行
  sess._handleMessage(JSON.stringify({ method: 'Runtime.executionContextCreated', params: { context: { id: 2, auxData: { isDefault: true, frameId: 'main-frame' } } } }));
  sess._handleMessage(JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: '__agyQuotaPillRpc', payload: 'main-ok', executionContextId: 2 } }));
  assert.deepEqual(calls, ['main-ok']);
  // executionContextsCleared 后再次 fail-closed
  sess._handleMessage(JSON.stringify({ method: 'Runtime.executionContextsCleared' }));
  sess._handleMessage(JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: '__agyQuotaPillRpc', payload: 'after-clear', executionContextId: 2 } }));
  assert.equal(calls.length, 1);
});

test('client-widget.js contains zero innerHTML and passes syntax check', () => {
  const widgetSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-widget.js'), 'utf8');
  assert.equal(/\binnerHTML\b/.test(widgetSrc), false, 'Must never use innerHTML');
  assert.equal(/\bouterHTML\b/.test(widgetSrc), false, 'Must never use outerHTML');
  assert.equal(widgetSrc.includes('5h 配额'), false, 'Should not duplicate 5h quota in context KV list');
  assert.equal(widgetSrc.includes('周配额'), false, 'Should not duplicate weekly quota in context KV list');
  assert.equal(widgetSrc.includes('translate(12 12) rotate(45)'), true, 'Center diamond must be centered via SVG group translate');
  assert.equal(widgetSrc.includes('hasPrimaryGeminiBucket'), true, 'Gemini pool must not be dropped when description mentions Argon');
  assert.equal(widgetSrc.includes('--arc-5h:') && widgetSrc.includes('--arc-week:'), true, '5h and weekly arcs must have distinct colors');
  assert.equal(widgetSrc.includes('pool-tabs'), false, 'Separate Gemini/Claude tab buttons should be removed in favor of clickable pool card');
  assert.equal(widgetSrc.includes('grid-template-columns: 48px 1fr 94px'), true, 'Quota rows must use fixed right-column width');
  assert.equal(widgetSrc.includes('grid-template-columns: 54px 50px'), true, 'Other-account quota box must use fixed two-column widths');
  assert.equal(widgetSrc.includes('confirmMultiWinCount'), true, 'Widget must confirm multi-window restart');
  assert.equal(widgetSrc.includes('switchingAccountId'), true, 'Widget must show in-row switching state');
  assert.equal(widgetSrc.includes('switch-status-bar'), true, 'Widget must render dedicated switch status bar');
  assert.equal(widgetSrc.includes('hot-pill'), true, 'Widget must expose compact hot-reload toggle synced with drawer');
  assert.equal(widgetSrc.includes('buildContextSegments'), true, 'Widget must compute fine-grained context segments');
  assert.equal(widgetSrc.includes('ctx-seg-tip'), true, 'Widget must render instant segment hover tooltip');
  assert.equal(widgetSrc.includes('lastOthersKey'), true, 'Widget must avoid rebuilding others list unnecessarily every poll tick');
  assert.doesNotThrow(() => new Function(widgetSrc));

  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-drawer.js'), 'utf8');
  assert.equal(/\binnerHTML\b/.test(drawerSrc), false, 'Drawer must never use innerHTML');
  assert.equal(/\bouterHTML\b/.test(drawerSrc), false, 'Drawer must never use outerHTML');
  assert.equal(drawerSrc.includes('sidebar-search-button'), true, 'Drawer nav shortcut must mount next to top-left search button');
  assert.doesNotThrow(() => new Function(drawerSrc));
});

test('account-store updates labels atomically, rolls back transactional deletes, cleans vault, and persists suppressed emails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-qp-store-'));
  const accDir = path.join(tmpDir, 'accounts');
  fs.mkdirSync(accDir, { recursive: true });
  const id1 = '11111111-aaaa-bbbb-cccc-111111111111';
  const id2 = '22222222-aaaa-bbbb-cccc-222222222222';
  fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
    version: '2.0',
    accounts: [
      { id: id1, email: 'one@example.com', name: 'One', disabled: false },
      { id: id2, email: 'two@example.com', name: 'Two', disabled: false },
    ],
    current_account_id: id1,
  }));
  fs.writeFileSync(path.join(accDir, `${id1}.json`), JSON.stringify({
    id: id1,
    email: 'one@example.com',
    token: { access_token: 'keep-me-intact' },
    quota: { subscription_tier: 'Google AI Ultra' },
  }));
  fs.writeFileSync(path.join(accDir, `${id2}.json`), JSON.stringify({
    id: id2,
    email: 'two@example.com',
    token: { access_token: 'keep-two' },
  }));

  try {
    assert.throws(() => updateLocalAccountLabel({ dataDir: tmpDir, accountId: '../evil', customLabel: 'x' }), /无效的账号 ID/);

    const u = updateLocalAccountLabel({ dataDir: tmpDir, accountId: id1, customLabel: '主力 20x' });
    assert.equal(u.customLabel, '主力 20x');
    const saved1 = JSON.parse(fs.readFileSync(path.join(accDir, `${id1}.json`), 'utf8'));
    assert.equal(saved1.custom_label, '主力 20x');
    assert.equal(saved1.token.access_token, 'keep-me-intact');
    const idxAfterLbl = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'));
    assert.equal(idxAfterLbl.accounts[0].custom_label, '主力 20x');

    // 索引写入失败时必须恢复暂存文件，账密不丢失
    await assert.rejects(
      () => deleteLocalAccount({
        dataDir: tmpDir,
        accountId: id1,
        writeIndexFn: () => { throw new Error('disk full'); },
      }),
      /disk full/
    );
    assert.equal(fs.existsSync(path.join(accDir, `${id1}.json`)), true);

    // 暂存删除失败时必须同时回滚索引并恢复账号文件
    await assert.rejects(
      () => deleteLocalAccount({
        dataDir: tmpDir,
        accountId: id1,
        unlinkFn: () => { throw new Error('file locked'); },
      }),
      /file locked/
    );
    assert.equal(fs.existsSync(path.join(accDir, `${id1}.json`)), true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8')).accounts.length, 2);

    // 正常删除清理文件、索引与保险库；若保险库清理失败须显式返回 vaultWarning
    const vault = createMemoryTokenVault();
    await vault.save(id1, { access_token: 'a1', refresh_token: 'r1', email: 'one@example.com' });
    const d = await deleteLocalAccount({ dataDir: tmpDir, accountId: id1, tokenVault: vault });
    assert.equal(d.deleted, true);
    assert.equal(d.email, 'one@example.com');
    assert.equal(fs.existsSync(path.join(accDir, `${id1}.json`)), false);
    assert.equal(await vault.load(id1), null);
    const idxAfterDel = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'));
    assert.equal(idxAfterDel.accounts.length, 1);
    assert.equal(idxAfterDel.current_account_id, id2);

    const warnDel = await deleteLocalAccount({
      dataDir: tmpDir,
      accountId: id2,
      tokenVault: { async delete() { throw new Error('vault locked'); } },
    });
    assert.match(warnDel.vaultWarning, /vault locked/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pure Node reorderLocalAccounts and AgySwitchBridge persist suppressed auto-import emails across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-suppress-'));
  fs.mkdirSync(path.join(tmpDir, 'accounts'), { recursive: true });
  const id1 = 'acc-alpha-01';
  const id2 = 'acc-beta-02';
  fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
    version: '2.0',
    accounts: [
      { id: id1, email: 'a@example.com', disabled: false },
      { id: id2, email: 'b@example.com', disabled: false },
    ],
    current_account_id: id1,
  }));
  fs.writeFileSync(path.join(tmpDir, 'accounts', `${id1}.json`), JSON.stringify({
    id: id1, email: 'a@example.com', token: stripTokenSecretsForFile({ email: 'a@example.com' }, id1, 'a@example.com'), quota: { subscription_tier: 'Google AI Pro', quota_groups: [] },
  }));
  fs.writeFileSync(path.join(tmpDir, 'accounts', `${id2}.json`), JSON.stringify({
    id: id2, email: 'b@example.com', token: stripTokenSecretsForFile({ email: 'b@example.com' }, id2, 'b@example.com'), quota: { subscription_tier: 'Google AI Pro', quota_groups: [] },
  }));
  try {
    const vault = createMemoryTokenVault();
    const bridge1 = new AgySwitchBridge({ pluginRoot: tmpDir, dataDir: tmpDir, tokenVault: vault, platform: 'win32' });
    await bridge1.listAccountsCached();
    await assert.rejects(() => bridge1.reorderAccounts(['acc-alpha-01']), /数量不一致/);
    await assert.rejects(() => bridge1.reorderAccounts(['acc-alpha-01', 'unknown-99']), /未知账号/);
    const reordered = await bridge1.reorderAccounts(['acc-beta-02', 'acc-alpha-01']);
    assert.deepEqual(reordered.accounts.map((a) => a.id), ['acc-beta-02', 'acc-alpha-01']);
    assert.deepEqual(listLocalAccounts({ dataDir: tmpDir }).accounts.map((a) => a.id), ['acc-beta-02', 'acc-alpha-01']);
    reorderLocalAccounts({ dataDir: tmpDir, orderedIds: ['acc-alpha-01', 'acc-beta-02'] });

    // 删除账号后抑制名单持久化到磁盘，新建 bridge 实例重启后仍阻止自动回导
    await bridge1.deleteAccount(id1);
    assert.equal(fs.existsSync(path.join(tmpDir, SUPPRESSED_EMAILS_FILENAME)), true);
    assert.equal(loadSuppressedEmails(tmpDir).has('a@example.com'), true);

    const bridge2 = new AgySwitchBridge({
      pluginRoot: tmpDir,
      dataDir: tmpDir,
      tokenVault: vault,
      platform: 'win32',
      readCredentialFn: async () => ({
        email: 'a@example.com',
        accessToken: 'at-reimport',
        refreshToken: 'rt-reimport',
        expiryTimestamp: Math.floor(Date.now() / 1000) + 3600,
        lastWrittenMs: Date.now(),
      }),
    });
    const syncRes = await bridge2.syncLiveTelemetry({ email: 'a@example.com', allowKeyringImport: true });
    assert.equal(syncRes.action, 'suppressed');
    assert.equal(listLocalAccounts({ dataDir: tmpDir }).accounts.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client-drawer uses in-drawer graphical add flow without calling terminal popup', () => {
  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-drawer.js'), 'utf8');
  assert.ok(!drawerSrc.includes('accounts:manage'), 'drawer must not invoke terminal popup');
  assert.ok(drawerSrc.includes('accounts:add:start'), 'drawer should start graphical OAuth');
  assert.ok(drawerSrc.includes('accounts:add:code'), 'drawer should submit agy auth code');
  assert.ok(drawerSrc.includes('accounts:add:token'), 'drawer should support Refresh Token form');
  assert.ok(drawerSrc.includes('hotReloadExp'), 'drawer should expose experimental hot-reload toggle');
  assert.ok(!/\.innerHTML\s*=|\.outerHTML\s*=/.test(drawerSrc), 'drawer must not use innerHTML/outerHTML');
  assert.ok(drawerSrc.includes('app-region: no-drag'), 'top-left nav shortcut must opt out of Electron titlebar drag region');
});

test('client-widget supports multi-composer mounting for sidebar and subagent chats', () => {
  const widgetSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-widget.js'), 'utf8');
  assert.ok(widgetSrc.includes('findAllAnchors'), 'must mount across all visible composer footers');
  assert.ok(widgetSrc.includes('subagent-tab-composer'), 'must recognize subagent composer');
  assert.ok(widgetSrc.includes('side-question-tab-composer'), 'must recognize side-question composer');
  assert.ok(widgetSrc.includes('effectiveCascadeId'), 'must read per-composer cascadeId from fiber');
  assert.ok(widgetSrc.includes('data-agy-quota-popover'), 'must hoist shared popover to top-level body');
  assert.ok(!/\.agy-home,\s*aside\b/.test(widgetSrc), 'must not exclude aside sidebar composers');
  const ringCssMatch = widgetSrc.match(/const RING_CSS = `([\s\S]*?)`;/);
  assert.ok(ringCssMatch, 'RING_CSS block must exist');
  for (const v of ['--arc-5h:', '--arc-week:', '--warn:', '--err:', '--ok:']) {
    assert.ok(ringCssMatch[1].includes(v), `RING_CSS must define ${v} for all quota states`);
  }
  assert.ok(widgetSrc.includes('cloudCodeService'), 'must support new Antigravity core.cloudCodeService');
  assert.ok(widgetSrc.includes('fetchLiveQuotaGroups'), 'must adapt boolean/object retrieveUserQuotaSummary signatures');
  assert.ok(widgetSrc.includes('parseValidationRequiredError'), 'must detect 403 VALIDATION_REQUIRED');
  assert.ok(widgetSrc.includes('val-banner'), 'must render Google verification banner in popover');
  assert.ok(widgetSrc.includes("'live:sync'"), 'must trigger live bidirectional sync');
  assert.ok(widgetSrc.includes('liveSnapshot'), 'must send live snapshot before switching');
  // v1.6.1：新会话窗口（.agy-home）必须允许挂载，且支持冷却倒计时归零自动强制刷新与缓存重置展示
  const exclMatch = widgetSrc.match(/const excludedRe = '([^']+)';/);
  assert.ok(exclMatch, 'excludedRe must exist');
  assert.equal(exclMatch[1].includes('.agy-home'), false, 'must NOT exclude .agy-home new chat window');
  assert.equal(exclMatch[1].includes('prism-live-chat-home'), false, 'must NOT exclude prism-live-chat-home');
  assert.ok(widgetSrc.includes("return 'home';"), 'detectComposerScope must classify new chat window as home');
  assert.ok(widgetSrc.includes('findExpiredLiveResetKeys'), 'must detect expired live resetTime');
  assert.ok(widgetSrc.includes('fetchLiveQuotaGroups(ls, true)'), 'must force refresh official quota summary on expired cooldown');
  assert.ok(widgetSrc.includes('resolveDisplayPool'), 'must resolve expired display state cleanly');
  assert.ok(!widgetSrc.includes('if (!b || b.disabled) continue;'), 'must preserve valid remainingFraction on disabled 5h bucket');
  // v1.8.2：点开圆环立即强制刷新活跃账号额度，常态每 5 分钟轮询一次，且强制刷新中不被常规轮询抢占取消
  assert.ok(widgetSrc.includes('const ACTIVE_FORCE_REFRESH_INTERVAL_MS = 5 * 60 * 1000;'), 'must define 5-minute active account force refresh interval');
  assert.ok(widgetSrc.includes('void pollLiveLocalTelemetry(true, true);'), 'clicking ring must force remote quota refresh');
  assert.ok(widgetSrc.includes('if (forcedLiveQuotaInFlight && !forceRemoteQuota) return;'), 'non-forced poll must not cancel in-flight forced quota refresh');
});

test('findAllAnchors deduplicates new-chat top toolbar vs .agy-composer-footer while preserving multi-composer and legacy fallback', () => {
  const widgetSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-widget.js'), 'utf8');
  const startIdx = widgetSrc.indexOf('function findAllAnchors() {');
  const endIdx = widgetSrc.indexOf('\n    function insertIntoAnchor(', startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx, 'must locate findAllAnchors function body');
  const fnCode = widgetSrc.slice(startIdx, endIdx);

  function makeEl({ tag = 'DIV', id = '', className = '', attrs = {} } = {}) {
    const node = {
      tagName: tag.toUpperCase(),
      id,
      className,
      attrs: { ...attrs },
      hidden: false,
      style: {},
      isConnected: true,
      parentElement: null,
      children: [],
      append(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
      matches(selectorList) {
        return selectorList.split(',').map((s) => s.trim()).filter(Boolean).some((sel) => {
          if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
          if (sel.startsWith('#')) return this.id === sel.slice(1).replace(/\\\./g, '.');
          const attrEq = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
          if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
          const attrHas = sel.match(/^\[([^\]]+)\]$/);
          if (attrHas) return this.getAttribute(attrHas[1]) !== null;
          return this.tagName === sel.toUpperCase();
        });
      },
      closest(selectorList) {
        let cur = this;
        while (cur) {
          if (cur.matches(selectorList)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(selectorList) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches(selectorList)) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(selectorList) {
        return this.querySelectorAll(selectorList)[0] || null;
      },
    };
    return node;
  }

  function runFind(root) {
    const sandbox = {
      document: root,
      getComputedStyle: () => ({ display: 'flex', visibility: 'visible' }),
    };
    return Array.from(vm.runInNewContext(`(() => { ${fnCode}\n return findAllAnchors(); })()`, sandbox));
  }

  // 场景 1：新建会话页同一个 agent-input-box 内同时含顶部 input-box-bottom-toolbar 与底部 .agy-composer-footer
  {
    const doc = makeEl({ tag: 'BODY' });
    const home = doc.append(makeEl({ className: 'agy-home' }));
    const box = home.append(makeEl({ attrs: { 'data-testid': 'agent-input-box' } }));
    const topBar = box.append(makeEl({ attrs: { 'data-testid': 'input-box-bottom-toolbar' } }));
    const card = box.append(makeEl({ className: 'surface-composer-card' }));
    const footer = card.append(makeEl({ className: 'agy-composer-footer flex' }));
    const anchors = runFind(doc);
    assert.deepEqual(anchors, [footer], 'new-chat same input box must mount only on .agy-composer-footer, not top bar');
    assert.notEqual(anchors[0], topBar);
  }

  // 场景 2：顶部 input-box-bottom-toolbar 位于 agent-input-box 外部的 .agy-home 兄弟节点，同时侧边栏另有独立输入盒
  {
    const doc = makeEl({ tag: 'BODY' });
    const home = doc.append(makeEl({ className: 'agy-home' }));
    home.append(makeEl({ attrs: { 'data-testid': 'input-box-bottom-toolbar' } }));
    const mainBox = home.append(makeEl({ attrs: { 'data-testid': 'agent-input-box' } }));
    const mainFooter = mainBox.append(makeEl({ className: 'agy-composer-footer' }));
    const sidePanel = doc.append(makeEl({ attrs: { 'data-side-panel-composer': 'true' } }));
    const sideFooter = sidePanel.append(makeEl({ className: 'agy-composer-footer' }));
    const anchors = runFind(doc);
    assert.deepEqual(anchors, [mainFooter, sideFooter], 'must skip home top bar while keeping both main and sidebar composers');
  }

  // 场景 3：旧版页面仅存在 input-box-bottom-toolbar 且没有 .agy-composer-footer 时仍正常兜底挂载
  {
    const doc = makeEl({ tag: 'BODY' });
    const box = doc.append(makeEl({ attrs: { 'data-testid': 'agent-input-box' } }));
    const legacyBar = box.append(makeEl({ attrs: { 'data-testid': 'input-box-bottom-toolbar' } }));
    const anchors = runFind(doc);
    assert.deepEqual(anchors, [legacyBar], 'legacy fallback input-box-bottom-toolbar must still work when no .agy-composer-footer exists');
  }
});

test('live-sync writes back live quotas without touching tokens, imports new keyring accounts compatibly with bundled agy-switch, and guards mismatches', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-live-sync-'));
  const accDir = path.join(tmpDir, 'accounts');
  fs.mkdirSync(accDir, { recursive: true });
  const id1 = '33333333-4444-5555-6666-777777777777';
  const oldTs = Math.floor(Date.now() / 1000) - 3600;
  fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
    version: '2.0',
    accounts: [{ id: id1, email: 'exist@example.com', name: 'Exist', disabled: false, created_at: oldTs, last_used: oldTs }],
    current_account_id: id1,
    current_target_ide: 'app',
  }, null, 2));
  fs.writeFileSync(path.join(accDir, `${id1}.json`), JSON.stringify({
    id: id1,
    email: 'exist@example.com',
    name: 'Exist',
    custom_label: '主力 20x',
    token: {
      access_token: 'old-access-token',
      refresh_token: 'old-refresh-token',
      expires_in: 3599,
      expiry_timestamp: oldTs,
      token_type: 'Bearer',
      email: 'exist@example.com',
      project_id: 'aicode-consumers',
      oauth_client_key: 'antigravity_enterprise',
      is_gcp_tos: false,
      id_token: null,
    },
    device_profile: { machine_id: 'keep-device', mac_machine_id: 'm1', dev_device_id: 'd1', sqm_id: 's1' },
    quota: {
      last_updated: oldTs,
      subscription_tier: 'Google AI Ultra',
      is_forbidden: false,
      forbidden_reason: null,
      model_forwarding_rules: {},
      models: [{ name: 'gemini-4-neon-high', percentage: 90, reset_time: '' }],
      quota_groups: [
        { display_name: 'Gemini Models', buckets: [{ bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1, remaining_fraction_known: true, reset_time: '' }] },
      ],
    },
    disabled: false,
    validation_blocked: false,
    created_at: oldTs,
    last_used: oldTs,
  }, null, 2));

  try {
    // 1) 纯额度回写不碰 token / device_profile / custom_label / models
    const qRes = syncLiveQuotaToStore({
      dataDir: tmpDir,
      email: 'exist@example.com',
      tierId: 'g1-ultra-tier',
      tierName: 'Google AI Ultra',
      pools: {
        gemini: {
          fiveHour: { fraction: 0.65, resetTime: '2026-12-11T01:00:00Z' },
          weekly: { fraction: 0.42, resetTime: '2026-12-16T01:00:00Z' },
        },
        claude: {
          fiveHour: { fraction: 0.8, resetTime: '' },
          weekly: { fraction: 0.55, resetTime: '2026-12-15T00:00:00Z' },
        },
      },
      validationRequired: true,
      validationUrl: 'https://accounts.google.com/v3/signin/continue?foo=1',
    });
    assert.equal(qRes.synced, true);
    assert.equal(qRes.changed, true);

    const savedExist = JSON.parse(fs.readFileSync(path.join(accDir, `${id1}.json`), 'utf8'));
    assert.equal(savedExist.token.access_token, 'old-access-token');
    assert.equal(savedExist.custom_label, '主力 20x');
    assert.equal(savedExist.device_profile.machine_id, 'keep-device');
    assert.equal(savedExist.quota.models.length, 1);
    assert.equal(savedExist.validation_blocked, true);
    const gGroup = savedExist.quota.quota_groups.find((g) => /gemini/i.test(g.display_name));
    assert.equal(gGroup.buckets.find((b) => b.window === '5h').remaining_fraction, 0.65);
    assert.equal(gGroup.buckets.find((b) => b.window === 'weekly').remaining_fraction, 0.42);

    const vault = createMemoryTokenVault();
    // 2) 邮箱不匹配时严禁写入
    const mis = await syncLiveAccountFromKeyring({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'other@example.com',
      readCredentialFn: async () => ({
        email: 'newlive@example.com',
        accessToken: 'ya29.secret-new',
        refreshToken: '1//secret-rt-new',
        tokenType: 'Bearer',
        expiryTimestamp: oldTs + 7200,
        lastWrittenMs: Date.now(),
      }),
    });
    assert.equal(mis.reason, 'email_mismatch');

    // 3) 网页直登新账号自动入库（令牌进保险库、JSON 无明文），并被删除抑制规则尊重
    const suppressed = new Set(['newlive@example.com']);
    const supRes = await syncLiveAccountFromKeyring({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'newlive@example.com',
      suppressedEmails: suppressed,
      readCredentialFn: async () => ({
        email: 'newlive@example.com',
        accessToken: 'ya29.secret-new',
        refreshToken: '1//secret-rt-new',
        tokenType: 'Bearer',
        expiryTimestamp: oldTs + 7200,
        lastWrittenMs: Date.now(),
      }),
    });
    assert.equal(supRes.action, 'suppressed');

    const impRes = await syncLiveAccountFromKeyring({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'newlive@example.com',
      name: 'New Live',
      tierId: 'g1-ultra-tier',
      tierName: 'Google AI Ultra',
      pools: {
        gemini: { fiveHour: { fraction: 0.91, resetTime: '2026-12-11T02:00:00Z' }, weekly: { fraction: 0.77, resetTime: '2026-12-16T02:00:00Z' } },
        claude: { fiveHour: { fraction: 1, resetTime: '' }, weekly: { fraction: 0.88, resetTime: '' } },
      },
      readCredentialFn: async () => ({
        email: 'newlive@example.com',
        accessToken: 'ya29.secret-new',
        refreshToken: '1//secret-rt-new',
        tokenType: 'Bearer',
        expiryTimestamp: oldTs + 7200,
        lastWrittenMs: Date.now(),
      }),
    });
    assert.equal(impRes.ok, true);
    assert.equal(impRes.action, 'imported');
    assert.equal(JSON.stringify(impRes).includes('secret-new'), false, 'must never return secret token');
    assert.equal(JSON.stringify(impRes).includes('secret-rt-new'), false, 'must never return refresh token');
    const impJson = JSON.parse(fs.readFileSync(path.join(accDir, `${impRes.accountId}.json`), 'utf8'));
    assert.equal(hasPlaintextSecrets(impJson.token), false, 'imported account JSON must store zero plaintext tokens');
    assert.equal((await vault.load(impRes.accountId)).refresh_token, '1//secret-rt-new');

    // 4) 已入库账号重登后（keyring 更新过）同步新 token 至保险库、清除 JSON 明文与 403 标志
    const updRes = await syncLiveAccountFromKeyring({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'exist@example.com',
      validationRequired: false,
      readCredentialFn: async () => ({
        email: 'exist@example.com',
        accessToken: 'ya29.fresh-after-verify',
        refreshToken: '1//fresh-rt-after-verify',
        tokenType: 'Bearer',
        expiryTimestamp: Math.floor(Date.now() / 1000) + 3500,
        lastWrittenMs: Date.now() + 60000,
      }),
    });
    assert.equal(updRes.action, 'updated_token');
    const savedAfterUpd = JSON.parse(fs.readFileSync(path.join(accDir, `${id1}.json`), 'utf8'));
    assert.equal(hasPlaintextSecrets(savedAfterUpd.token), false);
    assert.equal((await vault.load(id1)).refresh_token, '1//fresh-rt-after-verify');
    assert.equal(savedAfterUpd.token.oauth_client_key, null);
    assert.equal(savedAfterUpd.validation_blocked, false);

    // 5) 纯 Node 读取账号列表应完整列出自动入库账号与双池额度（无 agy-switch.exe）
    const bridge = new AgySwitchBridge({ pluginRoot: ROOT, dataDir: tmpDir, tokenVault: vault });
    const listed = await bridge.listAccountsCached();
    assert.equal(listed.accounts.length, 2);
    const imported = listed.accounts.find((a) => a.email === 'newlive@example.com');
    assert.ok(imported, 'native listAccountsCached must list auto-imported account');
    assert.equal(imported.pools.gemini.fiveHour.percentage, 91);
    assert.equal(imported.pools.gemini.weekly.percentage, 77);
    assert.equal(imported.pools.claude.weekly.percentage, 88);

    // 6) mergePoolsIntoQuota 边界兜底
    const m = mergePoolsIntoQuota(null, null, { tierId: 'g1-pro-tier' });
    assert.equal(m.quota.subscription_tier, 'Google AI Pro');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('agy-cli helpers: channel inference, URL completion, error redaction, quota parsing, and in-place account upgrade', async () => {
  const mkJwt = (claims) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const personalJwt = mkJwt({ azp: PERSONAL_OAUTH_CLIENT_ID, email: 'p@example.com', email_verified: true });
  const cloudJwt = mkJwt({ aud: CLOUD_OAUTH_CLIENT_ID, email: 'c@example.com', email_verified: true });

  assert.equal(inferAuthChannelFromToken({ oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY, id_token: personalJwt }), 'unified');
  assert.equal(inferAuthChannelFromToken({ granted_scopes: FLEXIBLE_API_SCOPE }), 'unified');
  assert.equal(inferAuthChannelFromToken({ id_token: cloudJwt }), 'unified');
  assert.equal(inferAuthChannelFromToken({ id_token: personalJwt }), 'personal');
  assert.equal(inferAuthChannelFromToken({}), 'unknown');

  assert.deepEqual(parseAgyVersion('agy 1.6.1-rc.1'), { text: '1.6.1', parts: [1, 6, 1] });
  assert.equal(compareSemver([1, 6, 1], [1, 5, 28]), 1);
  assert.equal(compareSemver([1, 5, 27], [1, 5, 28]), -1);

  const isoEnv = buildIsolatedAgyEnv('C:\\iso', { GEMINI_API_KEY: 'secret', HTTPS_PROXY: 'http://127.0.0.1:7890' });
  assert.equal(isoEnv.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1');
  assert.equal(isoEnv.GEMINI_API_KEY, undefined);
  assert.equal(isoEnv.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(isoEnv.USERPROFILE, 'C:\\iso');

  const partialUrl = 'Open:\n  https://accounts.google.com/o/oauth2/auth?client_id=884354919052';
  assert.equal(extractCompleteAgyAuthUrl(partialUrl, false), '');
  assert.equal(extractCompleteAgyAuthUrl(partialUrl, true), 'https://accounts.google.com/o/oauth2/auth?client_id=884354919052');
  assert.equal(extractCompleteAgyAuthUrl(`${partialUrl}&state=xyz\n\nPaste code:`, false), 'https://accounts.google.com/o/oauth2/auth?client_id=884354919052&state=xyz');

  assert.equal(sanitizeAuthCodeInput('  4/abc123  '), '4/abc123');
  assert.throws(() => sanitizeAuthCodeInput('abc\nrm'));
  assert.equal(parseAgyStatusEmail('Signed in as Test@Example.com (Google OAuth).\n'), 'Test@Example.com');
  assert.equal(parseAgyStatusEmail('not logged in'), '');

  const logOk = 'I1221 composite_token_storage.go:261] Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set\nI1221 server_oauth.go:385] applyAuthResult: email=u@example.com, authMethod=consumer';
  assert.equal(verifyAgyCliLogIdentity(logOk, 'U@example.com'), true);
  assert.equal(verifyAgyCliLogIdentity(logOk, 'other@example.com'), false);

  const errBad = classifyAgyError('', 'oauth2: "invalid_grant" ya29.secret_tok');
  assert.equal(errBad.code, 'invalid_grant');
  assert.ok(!errBad.message.includes('ya29'));
  assert.equal(classifyAgyError('', 'oauth2: "unauthorized_client"').code, 'unauthorized_client');

  const groups = normalizeAgyUsageToQuotaGroups(JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 1, disabled: true }, { id: '3p-weekly', window: 'weekly', remaining_fraction: 0, disabled: false }] },
        ],
      },
    },
  }));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].buckets[0].remaining_fraction, 1);
  assert.equal(groups[0].buckets[1].remaining_fraction, 0);
  // 对齐 agy-switch Rust serde：reset_time 必须为字符串，且不得包含未知字段
  assert.equal(groups[0].buckets[0].reset_time, '');
  assert.equal('disabled' in groups[0].buckets[0], false);
  assert.equal('remaining_fraction_known' in groups[0].buckets[0], false);

  // upsertAccountFromAgyToken：令牌存入保险库，JSON 无明文；原地升级保留 id / custom_label / created_at
  const vault = createMemoryTokenVault();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-upsert-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'accounts'), { recursive: true });
    const added = await upsertAccountFromAgyToken({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'compat@example.com',
      token: { accessToken: 'dummy-at', refreshToken: 'dummy-rt', tokenType: 'Bearer', expiryTimestamp: 1800000000, isUnified: true, scope: FLEXIBLE_API_SCOPE, idToken: null },
      quotaGroups: groups,
    });
    assert.equal(added.action, 'added');
    const addedFile = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts', `${added.accountId}.json`), 'utf8'));
    assert.equal(hasPlaintextSecrets(addedFile.token), false);
    assert.equal((await vault.load(added.accountId)).refresh_token, 'dummy-rt');

    const oldId = 'old-acc-1234';
    const curIdx = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'));
    curIdx.accounts.push({ id: oldId, email: 'up@example.com', created_at: 100 });
    fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify(curIdx));
    fs.writeFileSync(path.join(tmpDir, 'accounts', `${oldId}.json`), JSON.stringify({
      id: oldId, email: 'up@example.com', custom_label: '主力 20x', created_at: 100,
      token: { access_token: 'old-at', refresh_token: 'old-rt', id_token: personalJwt },
    }));
    const up = await upsertAccountFromAgyToken({
      dataDir: tmpDir,
      tokenVault: vault,
      email: 'up@example.com',
      token: { accessToken: 'new-at', refreshToken: 'new-rt', tokenType: 'Bearer', expiryTimestamp: 1800000000, isUnified: true, scope: FLEXIBLE_API_SCOPE, idToken: null },
    });
    assert.equal(up.action, 'upgraded');
    assert.equal(up.accountId, oldId);
    const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts', `${oldId}.json`), 'utf8'));
    assert.equal(saved.custom_label, '主力 20x');
    assert.equal(saved.created_at, 100);
    assert.equal(saved.token.oauth_client_key, UNIFIED_OAUTH_CLIENT_KEY);
    assert.equal(hasPlaintextSecrets(saved.token), false);
    const vaultTok = await vault.load(oldId);
    assert.equal(vaultTok.id_token, null);
    assert.equal(vaultTok.refresh_token, 'new-rt');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('dual-channel routed credential switching: isolates unified vs personal, syncs markers & scope, rolls back safely, and round-trips real Windows CredWrite', async () => {
  const mk = (target, lw, email, rt = 'rt-' + target) => ({
    target,
    lastWrittenMs: lw,
    data: { token: { access_token: 'at-' + target, refresh_token: rt, token_type: 'Bearer', expiry: '2026-12-20T16:00:00Z' }, id_token_email: email },
  });
  // 1) 无路由标记时按最近写入；有 unified-session 标记时优先 unified（匹配 Antigravity 2.42+）
  let best = pickActiveAntigravityCredential([mk(UNIFIED_CREDENTIAL_TARGET, 1000, 'u@example.com'), mk(LEGACY_CREDENTIAL_TARGET, 5000, undefined)]);
  assert.equal(best.email, 'u@example.com');
  best = pickActiveAntigravityCredential([mk(UNIFIED_CREDENTIAL_TARGET, 1000, 'u@example.com'), mk(LEGACY_CREDENTIAL_TARGET, 5000, 'l@example.com')]);
  assert.equal(best.email, 'l@example.com');
  best = pickActiveAntigravityCredential([mk(UNIFIED_CREDENTIAL_TARGET, 1000, 'u@example.com'), mk(LEGACY_CREDENTIAL_TARGET, 5000, 'l@example.com')], { unifiedMarkerExists: true });
  assert.equal(best.email, 'u@example.com');
  assert.equal(pickActiveAntigravityCredential([]), null);

  const blob = buildUnifiedCredentialBlob({ email: 'a@example.com', accessToken: 'at', refreshToken: 'rt', expiryIso: '2026-12-20T16:00:00Z', writerId: 'w1' });
  assert.deepEqual(Object.keys(blob), ['token', 'auth_method', 'unified', 'id_token_email', 'writer_id']);
  assert.equal(blob.unified, true);
  assert.equal(buildPersonalCredentialBlob({ email: 'p@example.com', accessToken: 'at', refreshToken: 'rt', expiryIso: '2026-12-20T16:00:00Z' }).unified, undefined);

  // 2) 模拟双通道路由切号 + marker / credential-user-scope / CLI 文件同步 + 回滚保护外部新登录
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-routed-'));
  try {
    const dataDir = path.join(tmpRoot, 'data');
    const geminiDir = path.join(tmpRoot, '.gemini');
    const cliDir = path.join(geminiDir, 'antigravity-cli');
    const appDataDir = path.join(tmpRoot, 'appdata');
    fs.mkdirSync(path.join(dataDir, 'accounts'), { recursive: true });
    fs.mkdirSync(cliDir, { recursive: true });
    fs.mkdirSync(appDataDir, { recursive: true });

    const uId = 'uni-11111111';
    const pId = 'per-22222222';
    fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ version: '2.0', accounts: [{ id: uId, email: 'uni@example.com' }, { id: pId, email: 'per@example.com' }], current_account_id: pId }));
    fs.writeFileSync(path.join(dataDir, 'accounts', `${uId}.json`), JSON.stringify({
      id: uId, email: 'uni@example.com',
      token: { access_token: 'uni-at', refresh_token: 'uni-rt', token_type: 'Bearer', expiry_timestamp: 1800000000, oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY },
    }));
    fs.writeFileSync(path.join(dataDir, 'accounts', `${pId}.json`), JSON.stringify({
      id: pId, email: 'per@example.com',
      token: { access_token: 'per-at', refresh_token: 'per-rt', token_type: 'Bearer', expiry_timestamp: 1800000000, oauth_client_key: 'antigravity_enterprise' },
    }));
    fs.writeFileSync(path.join(appDataDir, 'credential-user-scope'), 'old-scope');

    const store = new Map();
    store.set(UNIFIED_CREDENTIAL_TARGET, { lastWrittenMs: 100, data: { token: { refresh_token: 'orig-u' }, id_token_email: 'orig-u@example.com', writer_id: 'WID', auth_method: 'consumer', unified: true } });
    store.set(LEGACY_CREDENTIAL_TARGET, { lastWrittenMs: 100, data: { token: { refresh_token: 'orig-p' }, id_token_email: 'orig-p@example.com', auth_method: 'consumer' } });
    const readRawFn = async ({ targets } = {}) =>
      [...store.entries()].filter(([t]) => !targets || targets.includes(t)).map(([target, v]) => ({ target, ...v }));
    const writeFn = async ({ target, data }) => { store.set(target, { lastWrittenMs: Date.now(), data }); };

    // 2a) 切到 unified：建 antigravity-unified-session、删 credential-user-scope、写 unified 槽位且保留 writer_id
    const ru = await applyAccountCredentialsRouted({ dataDir, accountId: uId, geminiDir, appDataDir, readRawFn, writeFn });
    assert.equal(ru.target, UNIFIED_CREDENTIAL_TARGET);
    assert.equal(ru.keptWriterId, true);
    assert.equal(fs.existsSync(path.join(geminiDir, UNIFIED_SESSION_MARKER)), true);
    assert.equal(fs.existsSync(path.join(appDataDir, 'credential-user-scope')), false);
    assert.equal(fs.existsSync(path.join(cliDir, 'antigravity-oauth-token-unified-session')), true);
    assert.equal(store.get(UNIFIED_CREDENTIAL_TARGET).data.unified, true);
    assert.equal(store.get(UNIFIED_CREDENTIAL_TARGET).data.writer_id, 'WID');

    // 2b) 切到 personal：移掉 unified-session 标记、写 legacy 槽位（不带 unified:true），且绝不覆盖 unified 槽位！
    fs.writeFileSync(path.join(appDataDir, 'credential-user-scope'), 'scope-2');
    const rp = await applyAccountCredentialsRouted({ dataDir, accountId: pId, geminiDir, appDataDir, readRawFn, writeFn });
    assert.equal(rp.target, LEGACY_CREDENTIAL_TARGET);
    assert.equal(fs.existsSync(path.join(geminiDir, UNIFIED_SESSION_MARKER)), false);
    assert.equal(fs.existsSync(path.join(appDataDir, 'credential-user-scope')), false);
    assert.equal(fs.existsSync(path.join(cliDir, 'antigravity-oauth-token-unified-session')), false);
    assert.equal(store.get(LEGACY_CREDENTIAL_TARGET).data.unified, undefined);
    assert.equal(store.get(UNIFIED_CREDENTIAL_TARGET).data.id_token_email, 'uni@example.com');

    // 2c) 回读失败时回滚 marker 与 credential-user-scope，且绝不覆盖外部并发新登录
    store.set(UNIFIED_CREDENTIAL_TARGET, { lastWrittenMs: 100, data: { token: { refresh_token: 'old-u' }, id_token_email: 'old-u@example.com', writer_id: 'WID', auth_method: 'consumer', unified: true } });
    fs.writeFileSync(path.join(appDataDir, 'credential-user-scope'), 'scope-before-fail');
    await assert.rejects(
      () => applyAccountCredentialsRouted({ dataDir, accountId: uId, geminiDir, appDataDir, readRawFn, writeFn: async () => {} }),
      /回读校验不一致/
    );
    assert.equal(fs.readFileSync(path.join(appDataDir, 'credential-user-scope'), 'utf8'), 'scope-before-fail');
    assert.equal(fs.existsSync(path.join(geminiDir, UNIFIED_SESSION_MARKER)), false);

    // 2c-2) 回滚前发现外部已完成新登录 → 保留外部新登录，绝不覆盖
    await assert.rejects(
      () => applyAccountCredentialsRouted({
        dataDir,
        accountId: uId,
        geminiDir,
        appDataDir,
        readRawFn,
        writeFn: async ({ target }) => {
          store.set(target, { lastWrittenMs: Date.now(), data: { token: { refresh_token: 'external-login-rt' }, id_token_email: 'ext@example.com', unified: true } });
        },
      }),
      /回读校验不一致/
    );
    assert.equal(store.get(UNIFIED_CREDENTIAL_TARGET).data.id_token_email, 'ext@example.com');

    // 2d) 未知通道拒绝盲写 + 路径穿越拦截 + 超出 Windows 2560B 上限拒绝
    await assert.rejects(() => applyAccountCredentialsRouted({ dataDir, accountId: '../evil', geminiDir, appDataDir, readRawFn, writeFn }), /无效的账号 ID/);
    const bigId = 'big-33333333';
    fs.writeFileSync(path.join(dataDir, 'accounts', `${bigId}.json`), JSON.stringify({
      id: bigId, email: 'big@example.com',
      token: { access_token: 'x'.repeat(CRED_MAX_CREDENTIAL_BLOB_SIZE), refresh_token: 'rt', oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY },
    }));
    await assert.rejects(() => applyAccountCredentialsRouted({ dataDir, accountId: bigId, geminiDir, appDataDir, readRawFn, writeFn }), /上限/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 3) 白名单：拒绝写无关凭据
  await assert.rejects(() => writeWindowsCredential({ target: 'other:secret', user: 'x', data: {}, platform: 'win32' }), /拒绝写入非白名单凭据/);

  // 4) 真实 Windows 凭据管理器往返（仅自测前缀，用后删除）
  if (process.platform === 'win32') {
    const target = `${SELFTEST_TARGET_PREFIX}${process.pid}-${Date.now()}`;
    const data = buildUnifiedCredentialBlob({ email: 'selftest@example.com', accessToken: 'dummy-at', refreshToken: 'dummy-rt', expiryIso: '2026-12-20T16:00:00Z', writerId: 'W' });
    try {
      await writeWindowsCredential({ target, user: 'selftest', data });
      const back = await readWindowsCredentialsRaw({ targets: [target] });
      assert.equal(back.length, 1);
      assert.deepEqual(back[0].data, data);
      assert.ok(Math.abs(back[0].lastWrittenMs - Date.now()) < 60_000);
    } finally {
      await deleteSelftestCredential({ target });
    }
    assert.equal((await readWindowsCredentialsRaw({ targets: [target] })).length, 0);
  }
});

test('detached-switch redacts secrets, generates CDP-preserving worker script, and launches truly outside Job Object via explorer.exe on Windows', async () => {
  assert.equal(
    redactSensitiveText('err ya29.abc123456789 1//rt999999999 token=supersecretvalue'),
    'err [REDACTED_AT] [REDACTED_RT] token=[REDACTED]'
  );

  const script = buildRestartWorkerScript({
    mode: 'restart-only',
    exePath: 'C:\\Fake\\Antigravity.exe',
    logPath: 'C:\\Fake\\switch.log',
    targetAccountId: 'acc-12345678',
    selfScriptPath: 'C:\\Temp\\w.ps1',
  });
  assert.ok(script.includes('--remote-debugging-port=0'), 'worker script must enforce CDP flag');
  assert.ok(script.includes('CloseMainWindow'), 'worker script must close gracefully first');
  assert.ok(script.includes('Remove-Item'), 'worker script must self-clean temp ps1');
  const hotScript = buildRestartWorkerScript({
    mode: 'hot-reload-ls',
    exePath: 'C:\\Fake\\Antigravity.exe',
    logPath: 'C:\\Fake\\switch.log',
    targetAccountId: 'acc-12345678',
    selfScriptPath: 'C:\\Temp\\hot.ps1',
    resultPath: 'C:\\Temp\\.hot-reload-status.json',
    jobId: 'job-test-1',
  });
  assert.ok(hotScript.includes('ParentProcessId'), 'hot-reload must scope strictly to direct child of main window');
  assert.ok(hotScript.includes('--subclient_type'), 'hot-reload must match hub language_server only');
  assert.ok(hotScript.includes('--persistent_mode'), 'hot-reload must exclude persistent/headless servers');
  assert.ok(hotScript.includes('Write-HotStatus'), 'hot-reload must emit structured receipt');
  assert.ok(!hotScript.includes("(^|s)--standalone(s|$)"), 'regex backslashes must not be eaten by JS template literal');
  assert.ok(hotScript.includes("(^|\\s)--standalone(\\s|$)"), 'hot-reload standalone regex must keep \\s');
  assert.ok(hotScript.includes("'--subclient_type(=|\\s+)hub(\\s|$)'"), 'hot-reload subclient regex must keep \\s');
  assert.ok(script.includes("'--subclient_type(=|\\s+)hub(\\s|$)'"), 'restart-only fallback regex must keep \\s');

  const stTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hot-status-'));
  try {
    const statusPath = buildHotReloadStatusPath(stTmp);
    assert.equal(readHotReloadStatus(statusPath, 'j1').status, 'pending');
    fs.writeFileSync(statusPath, JSON.stringify({ jobId: 'j1', ok: false, status: 'no_matching_ls', oldPids: [], newPids: [], ownerPids: 42, message: 'none' }), 'utf8');
    const parsed = readHotReloadStatus(statusPath, 'j1');
    assert.equal(parsed.status, 'no_matching_ls');
    assert.deepEqual(parsed.ownerPids, [42]);
    assert.equal(readHotReloadStatus(statusPath, 'j2').status, 'pending');
  } finally {
    fs.rmSync(stTmp, { recursive: true, force: true });
  }

  assert.ok(resolveAntigravityExePath({ existsSync: () => false }).endsWith('Antigravity.exe'));

  if (process.platform === 'win32') {
    const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const parseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ps-verify-'));
    try {
      const hotPsPath = path.join(parseTmp, 'hot.ps1');
      fs.writeFileSync(hotPsPath, hotScript, 'utf8');
      const hubFnMatch = hotScript.match(/function Get-OwnedHubLs[\s\S]*?\n    \}/);
      assert.ok(hubFnMatch, 'expected Get-OwnedHubLs function in hot-reload script');
      const condMatches = hubFnMatch[0].match(/\$c -(?:not)?match '[^']+'/g) || [];
      assert.equal(condMatches.length, 5, 'expected 5 language_server filter regex expressions in Get-OwnedHubLs');
      const restartMatch = script.match(/\[string\]\$_\.CommandLine -match '([^']+)'/);
      assert.ok(restartMatch && restartMatch[1], 'expected restart-only hub regex expression');
      const verifierPs = `
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile('${hotPsPath.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors)
if ($errors.Count -gt 0) { throw ("PS syntax error: " + ($errors[0].Message)) }
function Test-Hub([string]$c) { return (${condMatches.join(' -and ')}) }
$okSpace = Test-Hub 'C:\\App\\language_server.exe --standalone --override_ide_name antigravity --subclient_type hub --app_data_dir antigravity --enable_sidecars'
$okEq = Test-Hub 'C:\\App\\language_server.exe --standalone --subclient_type=hub --app_data_dir=antigravity'
$noPersist = Test-Hub 'C:\\App\\language_server.exe --standalone --subclient_type hub --app_data_dir antigravity --persistent_mode'
$noHeadless = Test-Hub 'C:\\App\\language_server.exe --standalone --subclient_type hub --app_data_dir antigravity --headless'
$noOther = Test-Hub 'C:\\App\\language_server.exe --standalone --subclient_type worker --app_data_dir antigravity'
$noDir = Test-Hub 'C:\\App\\language_server.exe --standalone --subclient_type hub --app_data_dir other_app'
$okRestart = ('C:\\App\\language_server.exe --standalone --subclient_type hub --override_ide_version 2.43.1' -match '${restartMatch[1].replace(/'/g, "''")}')
$okRestartEq = ('C:\\App\\language_server.exe --standalone --subclient_type=hub --override_ide_version 2.43.1' -match '${restartMatch[1].replace(/'/g, "''")}')
if (-not ($okSpace -and $okEq -and (-not $noPersist) -and (-not $noHeadless) -and (-not $noOther) -and (-not $noDir) -and $okRestart -and $okRestartEq)) {
  throw "Regex check failed: space=$okSpace eq=$okEq persist=$noPersist headless=$noHeadless other=$noOther dir=$noDir r=$okRestart req=$okRestartEq"
}
[Console]::Out.Write('PS_REGEX_OK')
`;
      const encoded = Buffer.from(verifierPs, 'utf16le').toString('base64');
      const vRes = execFileSync(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true });
      assert.equal(vRes.trim(), 'PS_REGEX_OK');
    } finally {
      fs.rmSync(parseTmp, { recursive: true, force: true });
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-detach-unit-'));
    const ps1 = path.join(tmpDir, 'probe.ps1');
    const outFile = path.join(tmpDir, 'out.txt');
    const psBody = [
      'Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public class AgyJobProbe { [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess(); [DllImport("kernel32.dll")] public static extern bool IsProcessInJob(IntPtr h, IntPtr j, out bool r); public static bool InJob() { bool r = false; IsProcessInJob(GetCurrentProcess(), IntPtr.Zero, out r); return r; } }\'',
      '$ppid = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId',
      '$pname = (Get-CimInstance Win32_Process -Filter "ProcessId=$ppid").Name',
      '$inJob = [AgyJobProbe]::InJob()',
      '$sess = [Diagnostics.Process]::GetCurrentProcess().SessionId',
      `[System.IO.File]::WriteAllText('${outFile.replace(/'/g, "''")}', "pname=$pname|inJob=$inJob|sess=$sess")`,
    ].join('\r\n');
    fs.writeFileSync(ps1, psBody, 'utf8');
    try {
      const res = await launchDetachedViaExplorer({ scriptPath: ps1 });
      assert.equal(res.launched, true);
      assert.ok(res.via === 'explorer' || res.via === 'scheduler');
      let result = '';
      for (let i = 0; i < 40; i++) {
        if (fs.existsSync(outFile)) {
          result = fs.readFileSync(outFile, 'utf8').trim();
          if (result) break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.ok(result.includes('sess='), `detached worker must execute in user session, got: ${result}`);
      assert.ok(!result.includes('sess=0'), `detached worker must not run in Session 0, got: ${result}`);
      if (res.via === 'explorer') {
        assert.ok(result.includes('pname=explorer.exe'), `expected explorer.exe parent, got: ${result}`);
        assert.ok(result.includes('inJob=False'), `expected completely outside Job Object, got: ${result}`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('team plans: empty agy usage succeeds without losing desktop buckets, disabled zero placeholders are suppressed, and agy-switch serde stays compatible', async () => {
  // 1) extractAgyUsageResult 识别团队版空桶成功响应，同时保留 normalizeAgyUsageToQuotaGroups 向后兼容返回 null
  const teamStdout = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Your Gemini usage draws from your quota, with optional pay-as-you-go overages managed by your administrator. Contact your administrator for usage details.',
            buckets: [],
          },
          {
            name: 'Third-Party Models',
            description: 'Not included in base quota. Usage is billed pay-as-you-go. Contact your administrator for access.',
            buckets: [],
          },
        ],
      },
    },
  });
  assert.equal(normalizeAgyUsageToQuotaGroups(teamStdout), null);
  const parsedUsage = extractAgyUsageResult(teamStdout);
  assert.equal(parsedUsage.hasBuckets, false);
  assert.equal(parsedUsage.hasInfoOnly, true);
  assert.equal(parsedUsage.infoGroups.length, 2);

  // 2) fetchAccountQuotaViaAgy 刷新团队版号时不得报错、不得清空桌面端已有的周额度，且能补齐第三方说明文案
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-team-'));
  try {
    const accId = 'team-acc-0001';
    fs.mkdirSync(path.join(tmpDir, 'accounts'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify({
      version: '2.0',
      accounts: [{ id: accId, email: 'team@example.org', disabled: false }],
      current_account_id: accId,
    }));
    fs.writeFileSync(path.join(tmpDir, 'accounts', `${accId}.json`), JSON.stringify({
      id: accId,
      email: 'team@example.org',
      token: {
        access_token: 'dummy-at',
        refresh_token: 'dummy-rt',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        oauth_client_key: UNIFIED_OAUTH_CLIENT_KEY,
        granted_scopes: FLEXIBLE_API_SCOPE,
      },
      quota: {
        models: [],
        subscription_tier: 'Gemini Teams Premium',
        is_forbidden: false,
        last_updated: 1700000000,
        quota_groups: [
          {
            display_name: 'Gemini Models',
            description: 'Models within this group: Gemini',
            buckets: [
              { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: '', display_name: 'Five Hour Limit Remaining' },
              { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9494, reset_time: '2026-12-28T12:09:16.000Z', display_name: 'Weekly Limit Remaining' },
            ],
          },
        ],
      },
    }));

    const fakeSpawn = () => {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = () => {};
      setImmediate(() => {
        proc.stdout.emit('data', Buffer.from(teamStdout, 'utf8'));
        proc.emit('close', 0);
      });
      return proc;
    };

    const vault = createMemoryTokenVault();
    const res = await fetchAccountQuotaViaAgy({
      dataDir: tmpDir,
      accountId: accId,
      agyBin: 'fake-agy',
      tokenVault: vault,
      spawnFn: fakeSpawn,
    });
    assert.equal(res.ok, true);
    assert.equal(res.infoOnly, true);

    const updated = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts', `${accId}.json`), 'utf8'));
    assert.equal(hasPlaintextSecrets(updated.token), false, 'fetchAccountQuotaViaAgy must migrate token to vault');
    assert.equal((await vault.load(accId)).refresh_token, 'dummy-rt');
    const entry = normalizeAccountEntry(updated, 'ws-gemini-teams-premium-tier', 'unified');
    assert.equal(entry.tier.id, 'team_premium');
    assert.equal(entry.tier.shortLabel, 'TEAM+');
    assert.equal(entry.tier.isTeam, true);
    assert.equal(entry.pools.gemini.weekly.percentage, 95);
    assert.ok(entry.pools.gemini.note.includes('团队配额'));
    assert.ok(entry.pools.claude.note.includes('基础配额不含第三方模型'));

    // 3) 纯 Node 桥接直接从账号文件读取并保留 description 说明文案
    const bridge = new AgySwitchBridge({
      pluginRoot: tmpDir,
      dataDir: tmpDir,
      tokenVault: vault,
      tierCachePath: path.join(tmpDir, '.tier-cache.json'),
    });
    const cached = await bridge.listAccountsCached();
    assert.equal(cached.accounts.length, 1);
    assert.ok(cached.accounts[0].pools.gemini.note.includes('团队配额'));
    assert.ok(cached.accounts[0].pools.claude.note.includes('基础配额不含第三方模型'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) live-sync mergePoolsIntoQuota：团队版跳过无倒计时的 0% 占位桶，已确认 disabled 的旧 0% 占位桶直接清除
  const mergedNew = mergePoolsIntoQuota(null, {
    gemini: {
      fiveHour: { fraction: 0, resetTime: '', disabled: true },
      weekly: { fraction: 0.95, resetTime: '2026-12-28T12:09:16.000Z' },
    },
  }, { tierId: 'ws-gemini-teams-premium-tier', tierName: 'Gemini Teams Premium' });
  assert.equal(mergedNew.quota.subscription_tier, 'Gemini Teams Premium');
  const gBuckets = mergedNew.quota.quota_groups[0].buckets;
  assert.equal(gBuckets.length, 1);
  assert.equal(gBuckets[0].bucket_id, 'gemini-weekly');
  assert.equal('disabled' in gBuckets[0], false);

  const mergedClean = mergePoolsIntoQuota({
    subscription_tier: 'Gemini Teams Premium',
    quota_groups: [{
      display_name: 'Gemini Models',
      buckets: [{ bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: '' }],
    }],
  }, {
    gemini: {
      fiveHour: { fraction: 0, resetTime: '', disabled: true },
    },
  }, { tierId: 'ws-gemini-teams-premium-tier' });
  assert.equal(mergedClean.quota.quota_groups[0].buckets.length, 0);
  assert.equal(mergedClean.changed, true);

  // 5) widget/drawer 静态契约：屏蔽禁用/团队占位 0% 桶，支持 TEAM/TEAM+ 徽章与说明文字，无 innerHTML/outerHTML
  const widgetSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-widget.js'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'client-drawer.js'), 'utf8');
  assert.ok(widgetSrc.includes("bucket.fraction === 0 && !bucket.resetTime && (bucket.disabled === true || isTeam)"));
  assert.ok(widgetSrc.includes("shortLabel: 'TEAM+'"));
  assert.ok(widgetSrc.includes("shortLabel: 'TEAM'"));
  assert.ok(widgetSrc.includes('pool-note'));
  assert.ok(widgetSrc.includes("isCurTeam ? '团队版' : '待读取'"));
  assert.ok(drawerSrc.includes("['team', 'Team']"));
  assert.ok(drawerSrc.includes('pool-note'));
  assert.ok(!/\b(?:innerHTML|outerHTML)\b/.test(widgetSrc));
  assert.ok(!/\b(?:innerHTML|outerHTML)\b/.test(drawerSrc));
});
