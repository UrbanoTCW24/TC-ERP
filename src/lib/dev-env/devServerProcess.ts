/**
 * Gestión del proceso Next en :3000 (Windows/Unix).
 * No cierra procesos ajenos a TC-ERP.
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';

export const DEV_PORT = 3000;
export const DEV_URL = 'http://localhost:3000';

export type PortOwnerKind = 'free' | 'tc-erp' | 'foreign';

export type PortInspection = {
  port: number;
  kind: PortOwnerKind;
  pids: number[];
  commandLines: Record<number, string>;
  httpLooksLikeTcErp: boolean;
};

export type DevPidRecord = {
  pid: number;
  /** En Unix, PID del grupo propio (detached spawn); usado para kill(-pgid). */
  processGroupId?: number;
  port: number;
  startedAt: string;
  cwd: string;
};

/** Next dev en Unix debe arrancar detached para que el PID sea líder de su process group. */
export function shouldSpawnDetachedDevProcess(): boolean {
  return process.platform !== 'win32';
}

export function pidFilePath(cwd: string): string {
  return join(cwd, '.local', 'dev-next.pid');
}

export function parseNetstatListenPids(netstatOutput: string, port: number): number[] {
  const pids = new Set<number>();
  const portToken = `:${port}`;
  for (const raw of netstatOutput.split(/\r?\n/)) {
    const line = raw.trim();
    if (!/LISTENING/i.test(line)) continue;
    if (!line.includes(portToken)) continue;
    const cols = line.split(/\s+/);
    const local = cols[1] ?? '';
    if (!local.endsWith(portToken) && !local.endsWith(`${portToken}]`)) continue;
    const pid = Number(cols[cols.length - 1]);
    if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids];
}

export function commandLineLooksLikeTcErp(commandLine: string, repoRoot: string): boolean {
  const cmd = commandLine.toLowerCase().replace(/\//g, '\\');
  const root = repoRoot.toLowerCase().replace(/\//g, '\\');
  if (!cmd.includes(root)) return false;
  return (
    cmd.includes('\\next\\dist\\bin\\next') ||
    cmd.includes('\\next\\dist\\server\\lib\\start-server.js') ||
    cmd.includes('next dev')
  );
}

export function classifyPortOwner(opts: {
  pids: number[];
  commandLines: Record<number, string>;
  repoRoot: string;
  httpLooksLikeTcErp: boolean;
  recordedPid?: number | null;
}): PortOwnerKind {
  if (opts.pids.length === 0) return 'free';
  if (opts.recordedPid && opts.pids.includes(opts.recordedPid)) return 'tc-erp';
  if (opts.httpLooksLikeTcErp) return 'tc-erp';
  const anyTcErp = opts.pids.some((pid) =>
    commandLineLooksLikeTcErp(opts.commandLines[pid] ?? '', opts.repoRoot),
  );
  return anyTcErp ? 'tc-erp' : 'foreign';
}

export function readPidRecord(cwd: string): DevPidRecord | null {
  const path = pidFilePath(cwd);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as DevPidRecord;
    if (!parsed?.pid) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writePidRecord(cwd: string, record: DevPidRecord): void {
  mkdirSync(join(cwd, '.local'), { recursive: true });
  writeFileSync(pidFilePath(cwd), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
}

export function clearPidRecord(cwd: string): void {
  const path = pidFilePath(cwd);
  if (existsSync(path)) unlinkSync(path);
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function listListenPids(port: number): number[] {
  if (process.platform === 'win32') {
    const out = execSync('netstat -ano -p tcp', { encoding: 'utf8' });
    return parseNetstatListenPids(out, port);
  }
  try {
    const out = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, { encoding: 'utf8' });
    return out
      .split(/\s+/)
      .map((x) => Number(x))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

export function readProcessCommandLine(pid: number): string {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
        ],
        { encoding: 'utf8', timeout: 20_000 },
      );
      return out.trim();
    }
    return execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function probePortOpen(port: number, host = '127.0.0.1', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done(true));
    socket.on('timeout', () => done(false));
    socket.on('error', () => done(false));
  });
}

async function fetchHttpBody(
  url: string,
  timeoutMs: number,
): Promise<{ responded: boolean; body: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'manual' });
    const body = await res.text();
    return { responded: true, body };
  } catch {
    return { responded: false, body: '' };
  } finally {
    clearTimeout(timer);
  }
}

function bodyLooksLikeTcErp(body: string): boolean {
  return /TC-ERP|Bienvenido de nuevo|Tech Corps Multimedia/i.test(body);
}

export async function httpLooksLikeTcErp(url = DEV_URL, timeoutMs = 2500): Promise<boolean> {
  const first = await fetchHttpBody(url, timeoutMs);
  if (first.responded && bodyLooksLikeTcErp(first.body)) return true;
  if (url !== 'http://127.0.0.1:3000') {
    const second = await fetchHttpBody('http://127.0.0.1:3000', timeoutMs);
    return second.responded && bodyLooksLikeTcErp(second.body);
  }
  return false;
}

async function httpRespondedWithoutTcErp(timeoutMs = 2500): Promise<boolean> {
  const first = await fetchHttpBody(DEV_URL, timeoutMs);
  if (first.responded) return !bodyLooksLikeTcErp(first.body);
  const second = await fetchHttpBody('http://127.0.0.1:3000', timeoutMs);
  return second.responded && !bodyLooksLikeTcErp(second.body);
}

export async function inspectDevPort(cwd: string, port = DEV_PORT): Promise<PortInspection> {
  const pids = listListenPids(port);
  const commandLines: Record<number, string> = {};
  const recorded = readPidRecord(cwd);
  const recordedPid = recorded && isPidAlive(recorded.pid) ? recorded.pid : null;
  if (pids.length === 0) {
    return {
      port,
      pids,
      commandLines,
      httpLooksLikeTcErp: false,
      kind: 'free',
    };
  }

  const http = await httpLooksLikeTcErp();
  if (http) {
    return {
      port,
      pids,
      commandLines,
      httpLooksLikeTcErp: true,
      kind: 'tc-erp',
    };
  }

  if (!recordedPid && (await httpRespondedWithoutTcErp())) {
    return {
      port,
      pids,
      commandLines,
      httpLooksLikeTcErp: false,
      kind: 'foreign',
    };
  }

  for (const pid of pids) {
    commandLines[pid] = readProcessCommandLine(pid);
  }
  return {
    port,
    pids,
    commandLines,
    httpLooksLikeTcErp: http,
    kind: classifyPortOwner({
      pids,
      commandLines,
      repoRoot: cwd,
      httpLooksLikeTcErp: http,
      recordedPid,
    }),
  };
}

export async function stopTcErpDevServer(cwd: string, port = DEV_PORT): Promise<{
  ok: boolean;
  code: number;
  message: string;
}> {
  const inspection = await inspectDevPort(cwd, port);

  if (inspection.kind === 'free') {
    clearPidRecord(cwd);
    return { ok: true, code: 0, message: `Puerto ${port} ya está libre.` };
  }

  if (inspection.kind === 'foreign') {
    return {
      ok: false,
      code: 2,
      message: `Puerto ${port} ocupado por otra aplicación (PID ${inspection.pids[0]}). No se cerró ningún proceso ajeno.`,
    };
  }

  const recorded = readPidRecord(cwd);
  const listenPid = inspection.pids[0];
  const target = recorded?.pid && isPidAlive(recorded.pid) ? recorded.pid : listenPid;
  if (target) {
    killOwnedDevProcess(
      target,
      recorded?.processGroupId && recorded.processGroupId === target
        ? recorded.processGroupId
        : undefined,
    );
  }
  if (listenPid && listenPid !== target) killOwnedDevProcess(listenPid);
  clearPidRecord(cwd);
  const free = await waitForPortFree(port, 15_000);
  if (!free) {
    return {
      ok: false,
      code: 1,
      message: `El puerto ${port} sigue ocupado tras detener TC-ERP.`,
    };
  }
  return { ok: true, code: 0, message: `Puerto ${port} liberado.` };
}

export function killProcessTree(pid: number): void {
  killOwnedDevProcess(pid);
}

/**
 * Termina el árbol del proceso Next que lanzó `npm run dev`.
 * En Unix usa `-processGroupId` solo cuando es el grupo creado por spawn detached.
 */
export function killOwnedDevProcess(pid: number, processGroupId?: number): void {
  if (!pid || pid === process.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
    return;
  }
  const pgid = processGroupId ?? pid;
  try {
    process.kill(-pgid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

export async function waitForPortFree(port = DEV_PORT, timeoutMs = 15_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const open = await probePortOpen(port);
    if (!open && listListenPids(port).length === 0) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return listListenPids(port).length === 0;
}
