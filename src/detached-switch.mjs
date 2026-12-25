import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CDP_OPT_IN_FLAG } from './shortcut-guard.mjs';

const execFileAsync = promisify(execFile);

export function resolvePowerShellExe() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

/**
 * 统计当前运行中的 Antigravity 主窗口数量（排除渲染/工具子进程与 sidecar_sdk）
 */
export async function countAntigravityMainWindows({
  execFn = execFileAsync,
  platform = process.platform,
  timeoutMs = 6000,
} = {}) {
  if (platform !== 'win32') return { count: 0, pids: [] };
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
$procs = @(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $c = [string]$_.CommandLine
  $c -and ($c -notmatch '--type=') -and ($c -notmatch 'sidecar_sdk')
})
$pids = @($procs | ForEach-Object { [int]$_.ProcessId } | Sort-Object -Unique)
[Console]::Out.Write(($pids -join ','))
`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const { stdout } = await execFn(
    resolvePowerShellExe(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' }
  );
  const pids = String(stdout || '')
    .trim()
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return { count: pids.length, pids };
}

export function redactSensitiveText(text) {
  return String(text || '')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_AT]')
    .replace(/1\/\/[A-Za-z0-9._-]+/g, '[REDACTED_RT]')
    .replace(/eyJ[A-Za-z0-9._-]{20,}/g, '[REDACTED_JWT]')
    .replace(/(token|secret|password|authorization|bearer)\s*[:=]\s*["']?[^\s"',}]{8,}/gi, '$1=[REDACTED]');
}

export const HOT_RELOAD_STATUS_FILENAME = '.hot-reload-status.json';

export function buildSwitchLogPath(pluginRoot) {
  return path.join(pluginRoot || os.tmpdir(), 'switch.log');
}

export function buildHotReloadStatusPath(pluginRoot) {
  return path.join(pluginRoot || os.tmpdir(), HOT_RELOAD_STATUS_FILENAME);
}

function normalizePidList(val) {
  const arr = Array.isArray(val) ? val : (val === null || val === undefined || val === '' ? [] : [val]);
  return arr.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
}

export function readHotReloadStatus(statusPath, expectedJobId = '') {
  if (!statusPath || !fs.existsSync(statusPath)) {
    return { status: 'pending', ok: null, jobId: expectedJobId || '' };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, ''));
    const jobId = typeof raw?.jobId === 'string' ? raw.jobId : '';
    if (expectedJobId && jobId !== expectedJobId) {
      return { status: 'pending', ok: null, jobId: expectedJobId };
    }
    const status = typeof raw?.status === 'string' && raw.status.trim() ? raw.status.trim() : 'unknown';
    return {
      status,
      ok: typeof raw?.ok === 'boolean' ? raw.ok : null,
      jobId,
      message: typeof raw?.message === 'string' ? raw.message : '',
      oldPids: normalizePidList(raw?.oldPids),
      newPids: normalizePidList(raw?.newPids),
      ownerPids: normalizePidList(raw?.ownerPids),
      at: typeof raw?.at === 'string' ? raw.at : '',
    };
  } catch (err) {
    return {
      status: 'fatal',
      ok: false,
      jobId: expectedJobId || '',
      message: `Failed to parse hot-reload status file: ${err?.message || err}`,
      oldPids: [],
      newPids: [],
      ownerPids: [],
      at: '',
    };
  }
}

export function appendSwitchLog(logPath, message) {
  if (!logPath) return;
  const line = `[${new Date().toISOString()}] ${redactSensitiveText(message)}\n`;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) {
      fs.writeFileSync(logPath, line, 'utf8');
    } else {
      fs.appendFileSync(logPath, line, 'utf8');
    }
  } catch {}
}

/**
 * 按优先级定位 Antigravity 主程序路径（gui_config.json > LocalAppData > ProgramFiles）
 */
export function resolveAntigravityExePath({
  dataDir = '',
  env = process.env,
  existsSync = fs.existsSync,
} = {}) {
  if (dataDir) {
    try {
      const cfgPath = path.join(dataDir, 'gui_config.json');
      if (existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const manual = String(cfg?.antigravity_executable || '').trim();
        if (manual && existsSync(manual)) return manual;
      }
    } catch {}
  }

  const localAppData = env?.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const progFiles = env?.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
    path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
    path.join(progFiles, 'Antigravity', 'Antigravity.exe'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0];
}

function psSingleQuote(s) {
  return `'${String(s || '').replace(/'/g, "''")}'`;
}

/**
 * 构建脱离 Antigravity 进程组后执行的独立重启/切号 PowerShell 工人脚本：
 * - mode='restart-only'：凭证已通过双通道路由同步完成，负责优雅关闭 Antigravity、等锁释放，再带上 --remote-debugging-port=0 重启；
 * - mode='hot-reload-ls'（实验）：不关闭主窗口，仅精确结束其直属 language_server.exe 子进程，等宿主守护机制自动拉起新进程重读凭据。
 */
export function buildRestartWorkerScript({
  mode = 'restart-only',
  exePath = '',
  logPath = '',
  cdpFlag = CDP_OPT_IN_FLAG,
  targetAccountId = '',
  selfScriptPath = '',
  resultPath = '',
  jobId = '',
} = {}) {
  const safeExe = psSingleQuote(exePath);
  const safeLog = psSingleQuote(logPath);
  const safeCdp = psSingleQuote(cdpFlag);
  const safeId = psSingleQuote(targetAccountId);
  const safeSelf = psSingleQuote(selfScriptPath);
  const safeMode = psSingleQuote(mode);
  const safeResultPath = psSingleQuote(resultPath);
  const safeJobId = psSingleQuote(jobId);

  return `$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$logPath = ${safeLog}
$fallbackExe = ${safeExe}
$cdpFlag = ${safeCdp}
$mode = ${safeMode}
$targetId = ${safeId}
$selfPath = ${safeSelf}
$resultPath = ${safeResultPath}
$jobId = ${safeJobId}

function Write-SwLog([string]$msg) {
  try {
    $ts = [DateTime]::UtcNow.ToString('o')
    $clean = [regex]::Replace([string]$msg, 'ya29\\.[A-Za-z0-9._-]+|1//[A-Za-z0-9._-]+|eyJ[A-Za-z0-9._-]{20,}', '[REDACTED]')
    [System.IO.File]::AppendAllText($logPath, "[$ts] [worker] $clean\`r\`n", [System.Text.UTF8Encoding]::new($false))
  } catch {}
}

function Write-HotStatus([object]$okVal, [string]$status, [string]$msg, [int[]]$oldPids = @(), [int[]]$newPids = @(), [int[]]$ownerPids = @()) {
  if (-not $resultPath) { return }
  try {
    $payload = @{
      jobId = $jobId
      ok = $okVal
      status = $status
      message = [regex]::Replace([string]$msg, 'ya29\\.[A-Za-z0-9._-]+|1//[A-Za-z0-9._-]+|eyJ[A-Za-z0-9._-]{20,}', '[REDACTED]')
      oldPids = @($oldPids)
      newPids = @($newPids)
      ownerPids = @($ownerPids)
      at = [DateTime]::UtcNow.ToString('o')
    }
    $dir = Split-Path -Parent $resultPath
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $tmp = $resultPath + '.tmp-' + $PID
    $json = $payload | ConvertTo-Json -Compress -Depth 4
    [System.IO.File]::WriteAllText($tmp, $json, [System.Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $tmp -Destination $resultPath -Force
  } catch {
    Write-SwLog ("WARN: Write-HotStatus failed: " + $_.Exception.Message)
  }
}

function Get-MainAntigravityInfo() {
  $res = @{ exe = ''; extraArgs = '' }
  try {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
      $cmd = [string]$p.CommandLine
      if (-not $cmd) { continue }
      if ($cmd -match '--type=' -or $cmd -match 'sidecar_sdk') { continue }
      if ($p.ExecutablePath -and (Test-Path -LiteralPath $p.ExecutablePath)) {
        $res.exe = [string]$p.ExecutablePath
      }
      # 去掉首段可执行文件路径，提取用户原有附加参数
      if ($cmd.StartsWith('"')) {
        $endQ = $cmd.IndexOf('"', 1)
        if ($endQ -gt 0) { $res.extraArgs = $cmd.Substring($endQ + 1).Trim() }
      } else {
        $sp = $cmd.IndexOf(' ')
        if ($sp -gt 0) { $res.extraArgs = $cmd.Substring($sp + 1).Trim() }
      }
      break
    }
  } catch {}
  return $res
}

function Ensure-CdpArg([string]$rawArgs) {
  $a = [string]$rawArgs
  if ($a -match '(?i)(^|\\s)--remote-debugging-port(=|\\s|$)') { return $a.Trim() }
  if (-not $a.Trim()) { return $cdpFlag }
  return ($a.Trim() + ' ' + $cdpFlag)
}

function Start-AntigravityWindow([string]$exe, [string]$argLine) {
  if (-not $exe -or -not (Test-Path -LiteralPath $exe)) {
    Write-SwLog "ERROR: Antigravity executable not found: $exe"
    return $false
  }
  $wd = Split-Path -Parent $exe
  Write-SwLog "Launching Antigravity: $exe $argLine"
  $proc = Start-Process -FilePath $exe -ArgumentList $argLine -WorkingDirectory $wd -WindowStyle Normal -PassThru
  Start-Sleep -Milliseconds 600
  $proc.Refresh()
  if ($proc.HasExited) {
    Write-SwLog ("WARN: Launched Antigravity exited early (exitCode=" + $proc.ExitCode + ")")
    return $false
  }
  Write-SwLog ("Launched Antigravity successfully (pid=" + $proc.Id + ")")
  return $true
}

try {
  Write-SwLog "Worker started (pid=$PID, mode=$mode, target=$targetId)"
  $info = Get-MainAntigravityInfo
  $exe = if ($info.exe) { $info.exe } else { $fallbackExe }
  $argLine = Ensure-CdpArg $info.extraArgs

  if ($mode -eq 'hot-reload-ls') {
    Write-HotStatus $null 'running' 'Locating Antigravity main window and direct hub language_server.exe...' @() @() @()
    Write-SwLog "Hot-reload mode (job=$jobId): locating Antigravity main window(s) and direct language_server.exe..."
    Start-Sleep -Milliseconds 300
    $mainProcs = @(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue | Where-Object {
      $c = [string]$_.CommandLine
      $c -and ($c -notmatch '--type=') -and ($c -notmatch 'sidecar_sdk')
    })
    if ($mainProcs.Count -eq 0) {
      Write-SwLog "Hot-reload: no running Antigravity main window found; launching with CDP flag."
      $launched = Start-AntigravityWindow $exe $argLine
      Write-HotStatus $launched 'no_main_window' $(if ($launched) { 'No running window found; relaunched with CDP flag.' } else { 'No running window found and relaunch failed.' }) @() @() @()
      exit 0
    }
    $ownerPids = @($mainProcs | ForEach-Object { [int]$_.ProcessId } | Sort-Object -Unique)
    function Get-OwnedHubLs([int[]]$candidateOwners) {
      return @(Get-CimInstance Win32_Process -Filter "Name='language_server.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $c = [string]$_.CommandLine
        ($candidateOwners -contains [int]$_.ParentProcessId) -and
        $c -match '(^|\\s)--standalone(\\s|$)' -and
        $c -match '--subclient_type(=|\\s+)hub(\\s|$)' -and
        $c -match '--app_data_dir(=|\\s+)antigravity(\\s|$)' -and
        $c -notmatch '(^|\\s)--persistent_mode(\\s|$)' -and
        $c -notmatch '(^|\\s)--headless(\\s|$)'
      })
    }
    $targets = Get-OwnedHubLs $ownerPids
    if ($targets.Count -eq 0) {
      $ownerText = ($ownerPids -join ',')
      Write-SwLog "Hot-reload: no matching direct language_server.exe found under candidate mainPid(s)=$ownerText; skipping kill."
      Write-HotStatus $false 'no_matching_ls' ("No matching direct hub language_server.exe found under mainPid(s)=" + $ownerText) @() @() $ownerPids
      exit 0
    }
    $matchedOwners = @($targets | ForEach-Object { [int]$_.ParentProcessId } | Sort-Object -Unique)
    if ($matchedOwners.Count -gt 1) {
      $multiText = ($matchedOwners -join ',')
      Write-SwLog "Hot-reload: multiple Antigravity main windows own hub language_server.exe ($multiText); skipping kill to avoid disrupting other windows."
      Write-HotStatus $false 'multiple_main_windows' ("Multiple main windows own hub language_server.exe: " + $multiText) @() @() $matchedOwners
      exit 0
    }
    $targetOwnerPid = [int]$matchedOwners[0]
    $oldPids = @($targets | ForEach-Object { [int]$_.ProcessId })
    Write-SwLog ("Hot-reload: stopping language_server.exe pid(s)=" + ($oldPids -join ',') + " under mainPid=$targetOwnerPid (candidates=" + ($ownerPids -join ',') + ")")
    foreach ($op in $oldPids) {
      try { Stop-Process -Id $op -Force -ErrorAction SilentlyContinue } catch {}
    }
    $respawned = @()
    for ($r = 0; $r -lt 25; $r++) {
      Start-Sleep -Milliseconds 400
      $nowLs = Get-OwnedHubLs @($targetOwnerPid)
      $fresh = @($nowLs | Where-Object { $oldPids -notcontains [int]$_.ProcessId })
      if ($fresh.Count -ge $oldPids.Count) {
        $respawned = @($fresh | ForEach-Object { [int]$_.ProcessId })
        break
      }
    }
    if ($respawned.Count -gt 0) {
      $msg = "old=" + ($oldPids -join ',') + " new=" + ($respawned -join ',')
      Write-SwLog ("Hot-reload succeeded: " + $msg)
      Write-HotStatus $true 'respawned' $msg $oldPids $respawned @($targetOwnerPid)
    } else {
      Write-SwLog "Hot-reload timeout: Antigravity supervisor did not respawn language_server.exe within 10s (window kept open)."
      Write-HotStatus $false 'respawn_timeout' 'Supervisor did not respawn language_server.exe within 10s.' $oldPids @() @($targetOwnerPid)
    }
    exit 0
  }

  # 默认主模式：restart-only（凭据已同步成功，温和关闭 -> 等锁释放 -> 带 CDP 重启）
  Start-Sleep -Milliseconds 350
  $guiProcs = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  Write-SwLog ("Requesting graceful close on " + $guiProcs.Count + " Antigravity GUI window(s)...")
  foreach ($gp in $guiProcs) {
    try { [void]$gp.CloseMainWindow() } catch {}
  }

  $closedGracefully = $false
  for ($i = 0; $i -lt 20; $i++) {
    $alive = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
    if ($alive.Count -eq 0) {
      $closedGracefully = $true
      break
    }
    Start-Sleep -Milliseconds 250
  }

  if (-not $closedGracefully) {
    $rem = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
    Write-SwLog ("Force-closing " + $rem.Count + " remaining Antigravity process(es)...")
    foreach ($rp in $rem) {
      try { Stop-Process -Id $rp.Id -Force -ErrorAction SilentlyContinue } catch {}
    }
    try {
      $hubLs = @(Get-CimInstance Win32_Process -Filter "Name='language_server.exe'" -ErrorAction SilentlyContinue | Where-Object { [string]$_.CommandLine -match '--subclient_type(=|\\s+)hub(\\s|$)' })
      foreach ($lsProc in $hubLs) {
        try { Stop-Process -Id $lsProc.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
      }
    } catch {}
    for ($j = 0; $j -lt 12; $j++) {
      if (@(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue).Count -eq 0) { break }
      Start-Sleep -Milliseconds 250
    }
  } else {
    Write-SwLog "Antigravity closed gracefully."
  }

  # 等待 lockfile 释放与磁盘落盘，避免新实例被旧锁误拒
  $lockPath = Join-Path $env:APPDATA 'Antigravity\\lockfile'
  Start-Sleep -Milliseconds 650
  for ($k = 0; $k -lt 10; $k++) {
    if (-not (Test-Path -LiteralPath $lockPath)) { break }
    try {
      $fs = [System.IO.File]::Open($lockPath, 'Open', 'ReadWrite', 'None')
      $fs.Close()
      break
    } catch {
      Start-Sleep -Milliseconds 250
    }
  }

  [void](Start-AntigravityWindow $exe $argLine)
} catch {
  Write-SwLog ("FATAL: " + $_.Exception.Message)
  if ($mode -eq 'hot-reload-ls') {
    Write-HotStatus $false 'fatal' $_.Exception.Message @() @() @()
  }
} finally {
  if ($selfPath -and (Test-Path -LiteralPath $selfPath)) {
    try { Remove-Item -LiteralPath $selfPath -Force -ErrorAction SilentlyContinue } catch {}
  }
}
`;
}

/**
 * 通过系统桌面进程 explorer.exe（ShellWindows COM -> IShellDispatch2.ShellExecute）在交互式 Session 1 中拉起工人脚本，
 * 使其完全脱离 Antigravity 的 Windows Job Object（inJob=False, parent=explorer.exe）；
 * 若桌面 COM 不可用，自动兜底到交互式 Task Scheduler（Schedule.Service，立即运行并自清理）。
 */
export async function launchDetachedViaExplorer({
  scriptPath,
  execFn = execFileAsync,
  platform = process.platform,
  timeoutMs = 10000,
} = {}) {
  if (platform !== 'win32') {
    throw new Error('当前脱离进程组重启仅支持 Windows');
  }
  const cleanScript = String(scriptPath || '').trim();
  if (!cleanScript) throw new Error('缺少脱离重启脚本路径');

  const psExe = resolvePowerShellExe();
  const launcherPs = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
$psExe = [string]$env:AGY_DETACH_PSEXE
$targetScript = [string]$env:AGY_DETACH_SCRIPT
$argLine = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $targetScript + '"'

try {
  $shellApp = New-Object -ComObject Shell.Application
  $wins = $shellApp.Windows()
  $hwnd = 0
  $desktop = $wins.FindWindowSW(0, [Type]::Missing, 8, [ref]$hwnd, 1)
  if ($desktop -and $desktop.Document -and $desktop.Document.Application) {
    $desktop.Document.Application.ShellExecute($psExe, $argLine, '', 'open', 0)
    [Console]::Out.Write('explorer')
    exit 0
  }
} catch {}

# 兜底：交互式 Session 1 一次性计划任务（不落留任务）
$ts = New-Object -ComObject Schedule.Service
$ts.Connect()
$root = $ts.GetFolder('\\')
$td = $ts.NewTask(0)
$td.Settings.Enabled = $true
$td.Settings.Hidden = $true
$td.Settings.AllowDemandStart = $true
$td.Settings.ExecutionTimeLimit = 'PT5M'
$td.Principal.LogonType = 3
$act = $td.Actions.Create(0)
$act.Path = $psExe
$act.Arguments = $argLine
$taskName = 'AgyQuotaPillRestart_' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$reg = $root.RegisterTaskDefinition($taskName, $td, 6, $null, $null, 3)
$reg.Run($null) | Out-Null
Start-Sleep -Milliseconds 300
try { $root.DeleteTask($taskName, 0) } catch {}
[Console]::Out.Write('scheduler')
`;

  const encoded = Buffer.from(launcherPs, 'utf16le').toString('base64');
  const { stdout } = await execFn(
    psExe,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
      env: {
        ...process.env,
        AGY_DETACH_PSEXE: psExe,
        AGY_DETACH_SCRIPT: cleanScript,
      },
    }
  );
  const via = String(stdout || '').trim();
  if (via !== 'explorer' && via !== 'scheduler') {
    throw new Error('未能确认脱离宿主进程组的重启任务已派发');
  }
  return { launched: true, via };
}

/**
 * 写入临时工人脚本并立即通过 Explorer COM 脱离派发执行
 */
export async function dispatchDetachedRestart({
  mode = 'restart-only',
  pluginRoot = '',
  dataDir = '',
  targetAccountId = '',
  jobId = '',
  resultPath = '',
  execFn = execFileAsync,
  platform = process.platform,
  tempDir = os.tmpdir(),
} = {}) {
  const logPath = buildSwitchLogPath(pluginRoot || tempDir);
  const resolvedResultPath = mode === 'hot-reload-ls'
    ? (resultPath || buildHotReloadStatusPath(pluginRoot || tempDir))
    : '';
  const exePath = resolveAntigravityExePath({ dataDir });
  const scriptName = `agy-quota-pill-worker-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.ps1`;
  const scriptPath = path.join(tempDir, scriptName);
  const body = buildRestartWorkerScript({
    mode,
    exePath,
    logPath,
    cdpFlag: CDP_OPT_IN_FLAG,
    targetAccountId,
    selfScriptPath: scriptPath,
    resultPath: resolvedResultPath,
    jobId,
  });
  fs.writeFileSync(scriptPath, body, 'utf8');
  try {
    const res = await launchDetachedViaExplorer({ scriptPath, execFn, platform });
    appendSwitchLog(logPath, `Dispatched detached worker (mode=${mode}, via=${res.via}, target=${targetAccountId || 'none'}${jobId ? `, job=${jobId}` : ''})`);
    return { ...res, logPath, scriptPath, resultPath: resolvedResultPath, jobId };
  } catch (err) {
    try { fs.unlinkSync(scriptPath); } catch {}
    appendSwitchLog(logPath, `Failed to dispatch detached worker: ${err?.message || err}`);
    throw err;
  }
}
