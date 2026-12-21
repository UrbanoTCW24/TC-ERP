/**
 * DEV-STARTUP-001 — 5 ciclos start/ready/http/stop + duplicado + puerto ajeno + restart.
 * No imprime secretos. No toca Supabase Cloud.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEV_PORT,
  DEV_URL,
  inspectDevPort,
  listListenPids,
  waitForPortFree,
} from '../../src/lib/dev-env/devServerProcess.ts';

const cwd = process.cwd();
const OUT = join(cwd, 'artifacts', 'dev-startup-001-cert.json');

type Step = { id: string; pass: boolean; detail: string };
const steps: Step[] = [];

function record(id: string, pass: boolean, detail: string) {
  steps.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
}

function runNpm(script: string, timeoutMs: number) {
  return spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: true,
  });
}

async function waitReady(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  let buf = '';
  child.stdout?.on('data', (d) => {
    buf += String(d);
    process.stdout.write(d);
  });
  child.stderr?.on('data', (d) => {
    buf += String(d);
    process.stderr.write(d);
  });
  while (Date.now() - start < timeoutMs) {
    if (/Ready in/i.test(buf) || /✓ Ready/i.test(buf)) return true;
    const http = await httpOk();
    if (http.ok) return true;
    if (child.exitCode !== null) return false;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

async function httpOk(): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch('http://127.0.0.1:3000', {
      redirect: 'manual',
      signal: AbortSignal.timeout(300_000),
    });
    return { ok: res.status > 0 && res.status < 500, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

function startDev(): ChildProcess {
  return spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
    env: process.env,
  });
}

async function stopWithSigint(child: ChildProcess): Promise<boolean> {
  if (!child.pid) return false;
  if (process.platform === 'win32') {
    const sent = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(cwd, 'scripts', 'qa', 'send-console-ctrl-c.ps1'), '-ProcessId', String(child.pid)],
      { encoding: 'utf8' },
    );
    if (sent.status !== 0) {
      child.kill('SIGINT');
    }
  } else {
    child.kill('SIGINT');
  }
  return waitForPortFree(DEV_PORT, 25_000);
}

async function main() {
  mkdirSync(join(cwd, 'artifacts'), { recursive: true });

  const preexisting = listListenPids(DEV_PORT);
  if (preexisting.length) {
    const inspection = await inspectDevPort(cwd);
    if (inspection.kind === 'tc-erp') {
      runNpm('dev:stop', 120_000);
    } else {
      record('PRECHECK', false, `puerto ocupado por proceso ajeno PID ${preexisting[0]}`);
      writeFileSync(OUT, JSON.stringify({ verdict: 'FAIL', steps }, null, 2));
      process.exit(1);
    }
  }

  for (let i = 1; i <= 5; i++) {
    const child = startDev();
    const ready = await waitReady(child, 300_000);
    record(`C${i}-READY`, ready, ready ? 'Ready' : 'timeout/exit');
    const http = await httpOk();
    record(`C${i}-HTTP`, http.ok, `status=${http.status}`);
    const free = await stopWithSigint(child);
    record(`C${i}-CTRL-C-PORT-FREE`, free, free ? '3000 libre tras Ctrl+C/SIGINT' : `pids=${listListenPids(DEV_PORT).join(',')}`);
    if (!ready || !http.ok || !free) break;
  }

  const first = startDev();
  const readyDup = await waitReady(first, 300_000);
  record('DUP-BASE-READY', readyDup, readyDup ? 'Ready' : 'no ready');
  const dup = runNpm('dev', 120_000);
  const dupOut = `${dup.stdout ?? ''}${dup.stderr ?? ''}`;
  const dupOk =
    dup.status === 0 &&
    /ya está en ejecución/i.test(dupOut) &&
    !/EADDRINUSE/i.test(dupOut);
  record('DUP-START', dupOk, `status=${dup.status}`);
  await stopWithSigint(first);
  record('DUP-PORT-FREE', listListenPids(DEV_PORT).length === 0, 'tras stop');

  const foreign = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('foreign-app');
  });
  await new Promise<void>((resolve, reject) => {
    foreign.listen(DEV_PORT, '0.0.0.0', () => resolve());
    foreign.on('error', reject);
  });
  const blocked = runNpm('dev', 120_000);
  const blockedOut = `${blocked.stdout ?? ''}${blocked.stderr ?? ''}`;
  let stillForeign = false;
  try {
    const res = await fetch(DEV_URL);
    stillForeign = (await res.text()).includes('foreign-app');
  } catch {
    stillForeign = false;
  }
  record(
    'FOREIGN-PORT',
    blocked.status === 2 && /otra aplicación/i.test(blockedOut) && stillForeign,
    `status=${blocked.status} foreignAlive=${stillForeign}`,
  );
  await new Promise<void>((resolve) => foreign.close(() => resolve()));
  await waitForPortFree(DEV_PORT, 10_000);

  const restarted = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev:restart'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  const restartReady = await waitReady(restarted, 300_000);
  const restartHttp = await httpOk();
  record('RESTART', restartReady && restartHttp.ok, `ready=${restartReady} http=${restartHttp.status}`);
  await stopWithSigint(restarted);
  record('RESTART-PORT-FREE', listListenPids(DEV_PORT).length === 0, 'tras restart stop');

  const failed = steps.some((s) => !s.pass);
  writeFileSync(
    OUT,
    JSON.stringify({ verdict: failed ? 'FAIL' : 'PASS', steps, ts: new Date().toISOString() }, null, 2),
  );
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
