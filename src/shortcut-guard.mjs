import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CDP_OPT_IN_FLAG = '--remote-debugging-port=0';
export const PATCHED_SHORTCUTS_FILENAME = '.patched-shortcuts.json';

/**
 * 纯线性词法切分 Windows 快捷方式参数，完整保留引号内空格与转义
 */
export function tokenizeArgs(raw) {
  const s = String(raw || '');
  const tokens = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && (s[i] === ' ' || s[i] === '\t' || s[i] === '\r' || s[i] === '\n')) i++;
    if (i >= n) break;
    const start = i;
    let quote = '';
    while (i < n) {
      const ch = s[i];
      if (quote) {
        if (ch === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = '';
        i++;
      } else {
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') break;
        if (ch === '"' || ch === "'") quote = ch;
        i++;
      }
    }
    tokens.push(s.slice(start, i));
  }
  return tokens;
}

function unquoteToken(tok) {
  if (tok.length >= 2 && ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'")))) {
    return tok.slice(1, -1);
  }
  return tok;
}

/**
 * 检查参数中是否已经包含任意形式的 --remote-debugging-port
 */
export function hasRemoteDebuggingPortFlag(rawArgs) {
  const tokens = tokenizeArgs(rawArgs);
  for (const tok of tokens) {
    const clean = unquoteToken(tok).toLowerCase();
    if (clean === '--remote-debugging-port' || clean.startsWith('--remote-debugging-port=')) {
      return true;
    }
  }
  return false;
}

/**
 * 无损追加 --remote-debugging-port=0（若已存在任何调试端口参数则原样保留，避免与 obsidian-prism 或自定义端口冲突）
 */
export function appendCdpFlag(rawArgs) {
  const orig = String(rawArgs || '');
  if (hasRemoteDebuggingPortFlag(orig)) {
    return { args: orig, changed: false };
  }
  const trimmed = orig.trim();
  if (!trimmed) {
    return { args: CDP_OPT_IN_FLAG, changed: true };
  }
  return { args: `${trimmed} ${CDP_OPT_IN_FLAG}`, changed: true };
}

/**
 * 精准剥离 --remote-debugging-port=0（完整保留用户其他参数和自定义端口）
 */
export function stripCdpFlag(rawArgs) {
  const orig = String(rawArgs || '');
  if (!orig.trim()) return { args: '', changed: false };
  const tokens = tokenizeArgs(orig);
  const kept = [];
  let changed = false;
  for (const tok of tokens) {
    if (unquoteToken(tok).toLowerCase() === CDP_OPT_IN_FLAG) {
      changed = true;
    } else {
      kept.push(tok);
    }
  }
  if (!changed) return { args: orig, changed: false };
  return { args: kept.join(' '), changed: true };
}

/**
 * 严格匹配主程序 Antigravity.exe（自动排除 agy-switch、卸载程序等无关快捷方式）
 */
export function isAntigravityExeTarget(targetPath) {
  const cleaned = String(targetPath || '').trim().replace(/^"+|"+$/g, '');
  if (!cleaned) return false;
  const parts = cleaned.split(/[\\/]/);
  const base = (parts[parts.length - 1] || '').trim().toLowerCase();
  return base === 'antigravity.exe';
}

export function readPatchedShortcutsRecord(pluginDir) {
  if (!pluginDir) return [];
  const file = path.join(pluginDir, PATCHED_SHORTCUTS_FILENAME);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed?.patchedPaths)) return [];
    return [...new Set(parsed.patchedPaths.filter((p) => typeof p === 'string' && p.trim()))];
  } catch {
    return [];
  }
}

export function writePatchedShortcutsRecord(pluginDir, patchedPaths) {
  if (!pluginDir) return;
  const file = path.join(pluginDir, PATCHED_SHORTCUTS_FILENAME);
  const dedup = [...new Set((patchedPaths || []).filter((p) => typeof p === 'string' && p.trim()))];
  try {
    if (!dedup.length) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return;
    }
    fs.writeFileSync(
      file,
      JSON.stringify({ patchedPaths: dedup, updatedAt: Date.now() }, null, 2),
      'utf8'
    );
  } catch {}
}

function resolvePowerShellExe() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

const PS_SHORTCUT_SCRIPT = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'

$reqJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:AGY_SHORTCUT_REQ_B64))
$req = $reqJson | ConvertFrom-Json
$sh = New-Object -ComObject WScript.Shell

if ($req.mode -eq 'scan') {
  $dirs = New-Object System.Collections.Generic.List[string]
  if ($req.searchDirs -and $req.searchDirs.Count -gt 0) {
    foreach ($d in $req.searchDirs) {
      if ($d) { $dirs.Add([string]$d) }
    }
  } else {
    $candidates = @(
      [Environment]::GetFolderPath('Desktop'),
      [Environment]::GetFolderPath('CommonDesktopDirectory'),
      (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'),
      (Join-Path ([Environment]::GetFolderPath('CommonStartMenu')) 'Programs')
    )
    if ($env:USERPROFILE) {
      $candidates += (Join-Path $env:USERPROFILE 'Desktop')
    }
    foreach ($c in $candidates) {
      if ($c) { $dirs.Add([string]$c) }
    }
  }

  $seenDirs = @{}
  $seenFiles = @{}
  $lnkPaths = New-Object System.Collections.Generic.List[string]

  if ($req.extraPaths) {
    foreach ($ep in $req.extraPaths) {
      $s = [string]$ep
      if ($s -and (Test-Path -LiteralPath $s -PathType Leaf)) {
        $k = $s.ToLowerInvariant()
        if (-not $seenFiles.ContainsKey($k)) {
          $seenFiles[$k] = $true
          $lnkPaths.Add($s)
        }
      }
    }
  }

  $maxFiles = 1500
  foreach ($dir in $dirs) {
    if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
    $dk = $dir.ToLowerInvariant()
    if ($seenDirs.ContainsKey($dk)) { continue }
    $seenDirs[$dk] = $true

    $queue = New-Object System.Collections.Queue
    $queue.Enqueue(@($dir, 0))
    while ($queue.Count -gt 0 -and $lnkPaths.Count -lt $maxFiles) {
      $pair = $queue.Dequeue()
      $cur = [string]$pair[0]
      $depth = [int]$pair[1]
      try {
        foreach ($f in [System.IO.Directory]::EnumerateFiles($cur, '*.lnk')) {
          if ($lnkPaths.Count -ge $maxFiles) { break }
          $fk = $f.ToLowerInvariant()
          if (-not $seenFiles.ContainsKey($fk)) {
            $seenFiles[$fk] = $true
            $lnkPaths.Add($f)
          }
        }
        if ($depth -lt 3) {
          foreach ($sub in [System.IO.Directory]::EnumerateDirectories($cur)) {
            try {
              $attr = [System.IO.File]::GetAttributes($sub)
              if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) {
                $queue.Enqueue(@($sub, $depth + 1))
              }
            } catch {}
          }
        }
      } catch {}
    }
  }

  $entries = New-Object System.Collections.ArrayList
  foreach ($p in $lnkPaths) {
    try {
      $sc = $sh.CreateShortcut($p)
      [void]$entries.Add(@{
        lnkPath    = [string]$p
        targetPath = [string]$sc.TargetPath
        arguments  = [string]$sc.Arguments
      })
    } catch {}
  }

  $out = @{ entries = $entries.ToArray() }
  [Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 4))
  exit 0
}

if ($req.mode -eq 'apply') {
  $applied = New-Object System.Collections.ArrayList
  $skipped = New-Object System.Collections.ArrayList
  foreach ($u in @($req.updates)) {
    $p = [string]$u.lnkPath
    if (-not $p -or -not (Test-Path -LiteralPath $p -PathType Leaf)) {
      if ($p) { [void]$skipped.Add($p) }
      continue
    }
    try {
      $sc = $sh.CreateShortcut($p)
      $tp = [string]$sc.TargetPath
      $base = [System.IO.Path]::GetFileName($tp).ToLowerInvariant()
      if ($base -ne 'antigravity.exe') {
        [void]$skipped.Add($p)
        continue
      }
      $sc.Arguments = [string]$u.arguments
      $sc.Save()
      [void]$applied.Add($p)
    } catch {
      [void]$skipped.Add($p)
    }
  }
  $out = @{
    applied = $applied.ToArray()
    skipped = $skipped.ToArray()
  }
  [Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 4))
  exit 0
}
`;

function toArray(val) {
  if (Array.isArray(val)) return val;
  return val === undefined || val === null ? [] : [val];
}

async function runPowerShellShortcutOp(payload, timeoutMs = 12000) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const encodedScript = Buffer.from(PS_SHORTCUT_SCRIPT, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    resolvePowerShellExe(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript],
    {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, AGY_SHORTCUT_REQ_B64: b64 },
    }
  );
  const text = String(stdout || '').trim();
  if (!text) return {};
  return JSON.parse(text);
}

export function createWindowsShortcutAdapter() {
  return {
    async scan(searchDirs = null, extraPaths = []) {
      const res = await runPowerShellShortcutOp({
        mode: 'scan',
        searchDirs: Array.isArray(searchDirs) ? searchDirs : [],
        extraPaths: Array.isArray(extraPaths) ? extraPaths : [],
      });
      return toArray(res.entries);
    },
    async applyUpdates(updates) {
      if (!Array.isArray(updates) || !updates.length) {
        return { applied: [], skipped: [] };
      }
      const res = await runPowerShellShortcutOp({
        mode: 'apply',
        updates,
      });
      return {
        applied: toArray(res.applied),
        skipped: toArray(res.skipped),
      };
    },
  };
}

/**
 * 只读巡检快捷方式状态（不做任何写入，供 --status 诊断用）
 */
export async function inspectShortcutsCdpFlag({
  pluginDir = '',
  searchDirs = null,
  adapter = null,
  platform = process.platform,
} = {}) {
  if (platform !== 'win32' && !adapter) {
    return { supported: false, scanned: 0, matched: 0, needsPatch: [], alreadySet: [], ownedByPlugin: [] };
  }
  const io = adapter || createWindowsShortcutAdapter();
  const owned = readPatchedShortcutsRecord(pluginDir);
  const entries = await io.scan(searchDirs, owned);
  const needsPatch = [];
  const alreadySet = [];
  let matched = 0;
  for (const item of entries) {
    if (!item || !isAntigravityExeTarget(item.targetPath)) continue;
    matched += 1;
    if (hasRemoteDebuggingPortFlag(item.arguments)) {
      alreadySet.push(item.lnkPath);
    } else {
      needsPatch.push(item.lnkPath);
    }
  }
  return {
    supported: true,
    scanned: entries.length,
    matched,
    needsPatch,
    alreadySet,
    ownedByPlugin: owned,
  };
}

/**
 * 扫描并无损为 Antigravity 快捷方式补齐 --remote-debugging-port=0
 * - 若快捷方式已带有任何 --remote-debugging-port（例如 obsidian-prism 已配置），原样保留且不抢占记录
 * - 仅将本插件实际修改过的路径写入 .patched-shortcuts.json，卸载时互不干扰
 */
export async function ensureShortcutsCdpFlag({
  pluginDir = '',
  searchDirs = null,
  adapter = null,
  platform = process.platform,
} = {}) {
  if (platform !== 'win32' && !adapter) {
    return { supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [] };
  }
  try {
    const io = adapter || createWindowsShortcutAdapter();
    const entries = await io.scan(searchDirs, []);
    const updates = [];
    const alreadySet = [];
    let matched = 0;

    for (const item of entries) {
      if (!item || !isAntigravityExeTarget(item.targetPath)) continue;
      matched += 1;
      const next = appendCdpFlag(item.arguments);
      if (next.changed) {
        updates.push({ lnkPath: item.lnkPath, arguments: next.args });
      } else {
        alreadySet.push(item.lnkPath);
      }
    }

    const writeRes = updates.length ? await io.applyUpdates(updates) : { applied: [], skipped: [] };
    if (pluginDir && writeRes.applied.length > 0) {
      const prev = readPatchedShortcutsRecord(pluginDir);
      writePatchedShortcutsRecord(pluginDir, [...prev, ...writeRes.applied]);
    }
    return {
      supported: true,
      scanned: entries.length,
      matched,
      patched: writeRes.applied,
      alreadySet,
      skipped: writeRes.skipped,
    };
  } catch (err) {
    return {
      supported: true,
      scanned: 0,
      matched: 0,
      patched: [],
      alreadySet: [],
      skipped: [],
      error: String(err?.message || err),
    };
  }
}

/**
 * 还原快捷方式参数：默认只还原由本插件修补并记录在 .patched-shortcuts.json 中的快捷方式，
 * 避免误伤 obsidian-prism 或用户手动添加的端口；传入 all=true 时扫描还原全部 --remote-debugging-port=0。
 */
export async function restoreShortcutsCdpFlag({
  pluginDir = '',
  searchDirs = null,
  adapter = null,
  platform = process.platform,
  all = false,
} = {}) {
  if (platform !== 'win32' && !adapter) {
    return { supported: false, restored: [], skipped: [] };
  }
  try {
    const recorded = pluginDir ? readPatchedShortcutsRecord(pluginDir) : [];
    const recordedSet = new Set(recorded.map((p) => p.toLowerCase()));
    if (!all && recorded.length === 0) {
      return { supported: true, restored: [], skipped: [] };
    }
    const io = adapter || createWindowsShortcutAdapter();
    const entries = await io.scan(all ? searchDirs : [], recorded);
    const updates = [];

    for (const item of entries) {
      if (!item || !isAntigravityExeTarget(item.targetPath)) continue;
      if (!all && !recordedSet.has(String(item.lnkPath || '').toLowerCase())) continue;
      const next = stripCdpFlag(item.arguments);
      if (next.changed) {
        updates.push({ lnkPath: item.lnkPath, arguments: next.args });
      }
    }

    const writeRes = updates.length ? await io.applyUpdates(updates) : { applied: [], skipped: [] };
    if (pluginDir) {
      const appliedSet = new Set(writeRes.applied.map((p) => p.toLowerCase()));
      const remaining = recorded.filter((p) => !appliedSet.has(p.toLowerCase()) && writeRes.skipped.some((s) => s.toLowerCase() === p.toLowerCase()));
      writePatchedShortcutsRecord(pluginDir, remaining);
    }
    return {
      supported: true,
      restored: writeRes.applied,
      skipped: writeRes.skipped,
    };
  } catch (err) {
    return {
      supported: true,
      restored: [],
      skipped: [],
      error: String(err?.message || err),
    };
  }
}
