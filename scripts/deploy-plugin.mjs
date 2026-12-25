#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.resolve(__dirname, '..');
const DEST_ROOT = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-quota-pill');
const PID_FILE = path.join(DEST_ROOT, '.daemon.pid');

const FILES_TO_COPY = [
  'LICENSE',
  'plugin.json',
  'package.json',
  'README.md',
  'sidecars/daemon/sidecar.json',
  'sidecars/daemon/main.mjs',
  'src/account-store.mjs',
  'src/agy-cli.mjs',
  'src/agy-switch-bridge.mjs',
  'src/cdp-client.mjs',
  'src/detached-switch.mjs',
  'src/live-sync.mjs',
  'src/shortcut-guard.mjs',
  'src/tier-resolver.mjs',
  'src/token-vault.mjs',
  'src/client-drawer.js',
  'src/client-widget.js',
];

const OBSOLETE_DEPLOY_FILES = [
  'manage-accounts.cmd',
  'src/conpty-auth.mjs',
  'src/conpty-worker.ps1',
  'vendor/agy-switch.exe',
];

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function readExistingPid() {
  try {
    if (!fs.existsSync(PID_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
    const pid = Number(data?.pid);
    return isPidAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

function copyFiles() {
  fs.mkdirSync(DEST_ROOT, { recursive: true });
  for (const rel of FILES_TO_COPY) {
    const src = path.join(SRC_ROOT, rel);
    const dest = path.join(DEST_ROOT, rel);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing source file: ${src}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  const removed = [];
  for (const rel of OBSOLETE_DEPLOY_FILES) {
    const stale = path.join(DEST_ROOT, rel);
    if (fs.existsSync(stale)) {
      fs.unlinkSync(stale);
      removed.push(rel);
      const parent = path.dirname(stale);
      if (parent !== DEST_ROOT && fs.existsSync(parent) && fs.readdirSync(parent).length === 0) {
        fs.rmdirSync(parent);
      }
    }
  }
  return { count: FILES_TO_COPY.length, removed };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const res = copyFiles();
  console.log(
    `Deployed ${res.count} runtime files to ${DEST_ROOT}${res.removed.length ? ` (removed obsolete: ${res.removed.join(', ')})` : ''}`
  );

  if (process.argv.includes('--no-start')) return;

  // 若旧守护进程存活，先温和终止它（若是 Antigravity sidecar 托管，1秒内会自动用新代码拉起单一新进程）
  const oldPid = readExistingPid();
  if (oldPid) {
    try {
      process.kill(oldPid, 'SIGTERM');
      console.log(`Signaled previous daemon (pid=${oldPid}) to reload.`);
    } catch {}
    await sleep(1600);
    const respawnedPid = readExistingPid();
    if (respawnedPid && respawnedPid !== oldPid) {
      console.log(`Antigravity sidecar auto-restarted daemon (pid=${respawnedPid}).`);
      return;
    }
  }

  // 未被宿主自动拉起时，回退手动后台拉起
  const entry = path.join(DEST_ROOT, 'sidecars', 'daemon', 'main.mjs');
  const child = spawn(process.execPath, [entry, '--replace'], {
    cwd: path.dirname(entry),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  console.log(`Started background daemon (pid=${child.pid})`);
}

void main();
