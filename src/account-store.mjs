import fs from 'node:fs';
import path from 'node:path';
import {
  assertValidAccountId,
  resolveAccountFilePath,
} from './token-vault.mjs';

export const SUPPRESSED_EMAILS_FILENAME = '.suppressed-emails.json';

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function restoreRawFile(filePath, content) {
  const tmp = `${filePath}.restore-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function resolveSuppressedFile(dataDir) {
  return path.resolve(dataDir, SUPPRESSED_EMAILS_FILENAME);
}

/**
 * 读取已删除账号的自动导入抑制名单（持久化在数据目录，重启插件不丢失）
 */
export function loadSuppressedEmails(dataDir) {
  const out = new Set();
  if (!dataDir) return out;
  const fp = resolveSuppressedFile(dataDir);
  if (!fs.existsSync(fp)) return out;
  const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const list = Array.isArray(parsed?.emails) ? parsed.emails : (Array.isArray(parsed) ? parsed : []);
  for (const e of list) {
    const clean = String(e || '').trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

export function saveSuppressedEmails(dataDir, emailSet) {
  if (!dataDir) return;
  const fp = resolveSuppressedFile(dataDir);
  const emails = [...(emailSet || [])]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean)
    .sort();
  writeJsonAtomic(fp, { schemaVersion: 1, emails, updatedAt: new Date().toISOString() });
}

/**
 * 纯 Node 读取本地账号列表（零外部可执行文件依赖，完整保留 quota_groups.description）
 */
export function listLocalAccounts({ dataDir }) {
  const indexFile = path.resolve(dataDir, 'accounts.json');
  if (!fs.existsSync(indexFile)) {
    return { accounts: [], current_target: 'app', current_account_id: null, warnings: [] };
  }
  const idxObj = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const indexList = Array.isArray(idxObj?.accounts) ? idxObj.accounts : [];
  const currentId = idxObj?.current_account_id || null;
  const currentTarget = String(idxObj?.current_target_ide || 'app');
  const accounts = [];
  const warnings = [];

  for (const item of indexList) {
    const id = String(item?.id || '').trim();
    if (!id) continue;
    let accObj = null;
    try {
      const accFile = resolveAccountFilePath(dataDir, id);
      if (fs.existsSync(accFile)) {
        accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
      } else {
        warnings.push(`账号索引 ${id} 对应的本地文件不存在`);
      }
    } catch (err) {
      warnings.push(`读取账号 ${id} 文件失败：${err?.message || err}`);
    }
    const base = accObj && typeof accObj === 'object' ? accObj : item;
    accounts.push({
      ...base,
      id,
      email: String(base?.email || item?.email || '').trim(),
      name: typeof base?.name === 'string' ? base.name : (typeof item?.name === 'string' ? item.name : ''),
      custom_label: typeof base?.custom_label === 'string' ? base.custom_label : (typeof item?.custom_label === 'string' ? item.custom_label : ''),
      disabled: Boolean(base?.disabled ?? item?.disabled),
      is_current: id === currentId,
    });
  }

  return { accounts, current_target: currentTarget, current_account_id: currentId, warnings };
}

/**
 * 纯 Node 原子调整 accounts.json 展示顺序（校验完整排列）
 */
export function reorderLocalAccounts({ dataDir, orderedIds = [] }) {
  const indexFile = path.resolve(dataDir, 'accounts.json');
  if (!fs.existsSync(indexFile)) {
    throw new Error('账号索引文件不存在');
  }
  const idxObj = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const list = Array.isArray(idxObj?.accounts) ? idxObj.accounts : [];
  const byId = new Map();
  for (const item of list) {
    const id = String(item?.id || '').trim();
    if (id) byId.set(id, item);
  }
  const cleanIds = (Array.isArray(orderedIds) ? orderedIds : []).map((x) => String(x || '').trim()).filter(Boolean);
  const uniq = new Set(cleanIds);
  if (uniq.size !== byId.size || cleanIds.length !== byId.size) {
    throw new Error('排序列表与当前账号数量不一致');
  }
  const nextAccounts = [];
  for (const id of cleanIds) {
    if (!byId.has(id)) {
      throw new Error('排序列表中包含未知账号 ID');
    }
    nextAccounts.push(byId.get(id));
  }
  idxObj.accounts = nextAccounts;
  writeJsonAtomic(indexFile, idxObj);
  return { ok: true, count: nextAccounts.length };
}

/**
 * 原子更新单个账号的自定义备注（custom_label），同时同步 accounts/<id>.json 与 accounts.json 索引。
 * 保留所有原有字段原封不动，绝不泄露任何令牌。
 */
export function updateLocalAccountLabel({ dataDir, accountId, customLabel = '' }) {
  const cleanId = assertValidAccountId(accountId);
  const label = String(customLabel || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 64);
  const accFile = resolveAccountFilePath(dataDir, cleanId);
  const indexFile = path.resolve(dataDir, 'accounts.json');

  if (!fs.existsSync(accFile)) {
    throw new Error('未找到对应的本地账号文件');
  }

  const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  if (label) accObj.custom_label = label;
  else delete accObj.custom_label;
  writeJsonAtomic(accFile, accObj);

  if (fs.existsSync(indexFile)) {
    const idxObj = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    if (Array.isArray(idxObj?.accounts)) {
      for (const item of idxObj.accounts) {
        if (item && item.id === cleanId) {
          if (label) item.custom_label = label;
          else delete item.custom_label;
        }
      }
      writeJsonAtomic(indexFile, idxObj);
    }
  }

  return { id: cleanId, email: String(accObj.email || ''), customLabel: label };
}

/**
 * 事务式删除本地账号并清理系统凭据保险库条目：
 * 1. 先暂存重命名 accounts/<id>.json -> .deleting-*（可逆）；
 * 2. 再原子更新 accounts.json 索引；若失败立即把暂存文件恢复原位；
 * 3. 再彻底删除暂存文件；若失败同时回滚索引并恢复暂存文件；
 * 4. 最后删除系统凭据保险库对应条目（若失败在 vaultWarning 中显式上报，绝不静默吞错）。
 */
export async function deleteLocalAccount({
  dataDir,
  accountId,
  tokenVault = null,
  unlinkFn = fs.unlinkSync,
  renameFn = fs.renameSync,
  writeIndexFn = writeJsonAtomic,
}) {
  const cleanId = assertValidAccountId(accountId);
  const accFile = resolveAccountFilePath(dataDir, cleanId);
  const indexFile = path.resolve(dataDir, 'accounts.json');

  let removedEmail = '';
  const hasAccFile = fs.existsSync(accFile);
  if (hasAccFile) {
    const accObj = JSON.parse(fs.readFileSync(accFile, 'utf8'));
    removedEmail = String(accObj?.email || '');
  }

  const hasIndexFile = fs.existsSync(indexFile);
  const prevIndexRaw = hasIndexFile ? fs.readFileSync(indexFile, 'utf8') : null;
  let nextIndexObj = null;
  let indexChanged = false;
  if (prevIndexRaw !== null) {
    const idxObj = JSON.parse(prevIndexRaw);
    if (Array.isArray(idxObj?.accounts)) {
      const before = idxObj.accounts.length;
      idxObj.accounts = idxObj.accounts.filter((a) => {
        if (a && a.id === cleanId) {
          if (!removedEmail && a.email) removedEmail = String(a.email);
          return false;
        }
        return true;
      });
      if (idxObj.current_account_id === cleanId) {
        idxObj.current_account_id = idxObj.accounts[0]?.id || null;
        indexChanged = true;
      }
      if (idxObj.current_ide_account_id === cleanId) {
        idxObj.current_ide_account_id = idxObj.accounts[0]?.id || null;
        indexChanged = true;
      }
      if (idxObj.accounts.length !== before) {
        indexChanged = true;
      }
      nextIndexObj = idxObj;
    }
  }

  let stagedFile = '';
  if (hasAccFile) {
    stagedFile = `${accFile}.deleting-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    renameFn(accFile, stagedFile);
  }

  let indexCommitted = false;
  try {
    if (nextIndexObj && indexChanged) {
      writeIndexFn(indexFile, nextIndexObj);
      indexCommitted = true;
    }
  } catch (err) {
    if (stagedFile && fs.existsSync(stagedFile)) {
      renameFn(stagedFile, accFile);
    }
    throw err;
  }

  if (stagedFile) {
    try {
      unlinkFn(stagedFile);
    } catch (err) {
      // 回滚索引与账号文件，保持两处状态严格一致
      if (indexCommitted && prevIndexRaw !== null) {
        restoreRawFile(indexFile, prevIndexRaw);
      }
      if (fs.existsSync(stagedFile)) {
        renameFn(stagedFile, accFile);
      }
      throw err;
    }
  }

  let vaultWarning = '';
  if (tokenVault && typeof tokenVault.delete === 'function') {
    try {
      await tokenVault.delete(cleanId);
    } catch (err) {
      vaultWarning = `账号列表已移除，但清理系统凭据失败：${err?.message || err}`;
    }
  }

  return {
    id: cleanId,
    email: removedEmail,
    deleted: true,
    ...(vaultWarning ? { vaultWarning } : {}),
  };
}
