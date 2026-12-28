/**
 * RECOVERY 002 — Clasificación porcelain por worktree vs anclas Git.
 * Uso: npx tsx scripts/recovery/classify-worktrees.mts
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  statSync,
  readdirSync,
  lstatSync,
} from 'node:fs';
import { join, relative, posix } from 'node:path';

const REFS = {
  develop: 'develop',
  rc3: '5f5849eb',
  consolidated: '3987e5de',
  unified: 'recovery/tc-erp-unified-001',
} as const;

type Classification =
  | 'UNIQUE_FUNCTIONAL'
  | 'ALREADY_INTEGRATED'
  | 'PARTIALLY_INTEGRATED'
  | 'REGRESSION_RISK'
  | 'CONFLICT'
  | 'TEST_ONLY'
  | 'DOCUMENTATION'
  | 'GENERATED_ARTIFACT'
  | 'DEPENDENCY'
  | 'MIGRATION'
  | 'UNKNOWN';

type PorcelainEntry = {
  worktree: string;
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  baseline: boolean;
};

type ClassifiedEntry = PorcelainEntry & {
  classification: Classification;
  reason: string;
  matches: Partial<Record<keyof typeof REFS, 'same' | 'diff' | 'missing'>>;
};

function sh(cmd: string, cwd: string): string {
  return execSync(cmd, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function worktreePaths(repoRoot: string): { name: string; path: string }[] {
  const lines = sh('git worktree list --porcelain', repoRoot).split(/\r?\n/);
  const out: { name: string; path: string }[] = [];
  let cur = '';
  for (const line of lines) {
    if (line.startsWith('worktree ')) cur = line.slice(9).trim();
    if (line.startsWith('branch ') && cur) {
      const name = cur.split(/[/\\]/).pop() ?? cur;
      out.push({ name, path: cur.replace(/\//g, '\\') });
      cur = '';
    }
    if (line.startsWith('worktree ') && !line.includes('bare')) {
      // wait for branch or detached
    }
  }
  // Re-parse simpler
  const simple = sh('git worktree list', repoRoot).split(/\r?\n/).filter(Boolean);
  return simple.map((row) => {
    const m = row.match(/^(\S+)\s+([0-9a-f]+)/);
    const path = m?.[1] ?? row.split(/\s+/)[0];
    const name = path.split(/[/\\]/).pop() ?? path;
    return { name, path: path.replace(/\//g, '\\') };
  });
}

function parsePorcelainZ(cwd: string): PorcelainEntry[] {
  const raw = execSync('git status --porcelain=v1 -z', { cwd, encoding: 'latin1' });
  const parts = raw.split('\0').filter((p) => p.length > 0);
  const entries: PorcelainEntry[] = [];
  const wtName = cwd.split(/[/\\]/).pop() ?? cwd;
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!;
    if (line.length < 4) continue;
    const indexStatus = line.slice(0, 2);
    let path = line.slice(3);
    if (indexStatus.startsWith('R') || indexStatus.startsWith('C')) {
      const next = parts[++i];
      if (next) path = next;
    }
    entries.push({
      worktree: wtName,
      path: path.replace(/\\/g, '/'),
      indexStatus: indexStatus[0] ?? ' ',
      worktreeStatus: indexStatus[1] ?? ' ',
      baseline: false,
    });
  }
  return entries;
}

function loadBaselinePorcelain(backupBase: string): PorcelainEntry[] {
  const wtDir = join(backupBase, 'worktrees');
  if (!existsSync(wtDir)) return [];
  const all: PorcelainEntry[] = [];
  for (const name of readdirSync(wtDir)) {
    const statusFile = join(wtDir, name, 'status-sb.txt');
    if (!existsSync(statusFile)) continue;
    const lines = readFileSync(statusFile, 'utf8').split(/\r?\n/).slice(1);
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const m = t.match(/^##\s+/);
      if (m) continue;
      if (t.length < 3) continue;
      const indexStatus = t.slice(0, 2);
      const path = t.slice(3).trim().replace(/\\/g, '/');
      if (!path) continue;
      all.push({
        worktree: name,
        path,
        indexStatus: indexStatus[0] ?? ' ',
        worktreeStatus: indexStatus[1] ?? ' ',
        baseline: true,
      });
    }
  }
  return all;
}

function fileSha256(abs: string): string | null {
  if (!existsSync(abs)) return null;
  try {
    if (lstatSync(abs).isDirectory()) return null;
    const h = createHash('sha256');
    h.update(readFileSync(abs));
    return h.digest('hex');
  } catch {
    return null;
  }
}

/** Directorios untracked se dejan como una sola entrada (no expandir web/dotnet). */
function expandUntrackedDirs(_cwd: string, entries: PorcelainEntry[]): PorcelainEntry[] {
  return entries;
}

function gitBlobSha(repoRoot: string, ref: string, relPath: string): string | null {
  try {
    const quoted = `${ref}:${relPath.replace(/"/g, '')}`;
    const content = execSync(`git show "${quoted}"`, {
      cwd: repoRoot,
      encoding: 'buffer',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15_000,
    });
    return createHash('sha256').update(content).digest('hex');
  } catch {
    return null;
  }
}

function heuristicPath(relPath: string): Classification | null {
  const p = relPath.toLowerCase();
  if (p.includes('node_modules/') || p === 'package-lock.json' || p === 'package.json') return 'DEPENDENCY';
  if (p.startsWith('artifacts/') || p.includes('.tmp-') || p.endsWith('.log')) return 'GENERATED_ARTIFACT';
  if (p.includes('.test.') || p.includes('.spec.') || p.startsWith('scripts/qa/')) return 'TEST_ONLY';
  if (p.startsWith('docs/') || p.endsWith('.md')) return 'DOCUMENTATION';
  if (p.startsWith('supabase/migrations/') && p.endsWith('.sql')) return 'MIGRATION';
  if (p === 'web/' || p.startsWith('dotnet/') || p.startsWith('tc-erp-release-login/')) return 'UNKNOWN';
  return null;
}

function classifyEntry(
  repoRoot: string,
  worktreePath: string,
  entry: PorcelainEntry,
): ClassifiedEntry {
  const rel = entry.path;
  const abs = join(worktreePath, rel);
  const matches: ClassifiedEntry['matches'] = {};

  if (existsSync(abs) && lstatSync(abs).isDirectory()) {
    const heurDir = heuristicPath(rel) ?? 'UNKNOWN';
    return {
      ...entry,
      classification: heurDir === 'UNKNOWN' ? 'UNKNOWN' : heurDir,
      reason: 'untracked or modified directory',
      matches,
    };
  }

  const localHash = fileSha256(abs);
  const compareContent =
    rel.startsWith('src/') ||
    rel.startsWith('supabase/') ||
    rel.startsWith('scripts/') ||
    rel.startsWith('.github/');

  if (compareContent) {
    for (const [key, ref] of Object.entries(REFS)) {
      const blob = gitBlobSha(repoRoot, ref, rel);
      if (blob === null) matches[key as keyof typeof REFS] = 'missing';
      else if (localHash === null) matches[key as keyof typeof REFS] = 'missing';
      else matches[key as keyof typeof REFS] = blob === localHash ? 'same' : 'diff';
    }
  }

  const heur = heuristicPath(rel);
  let classification: Classification = heur ?? 'UNKNOWN';
  let reason = heur ? `path heuristic` : 'content compare';

  const shouldCompare =
    rel.startsWith('src/') ||
    rel.startsWith('supabase/') ||
    rel.startsWith('scripts/') ||
    rel.startsWith('.github/');
  if (!shouldCompare && heur) {
    return { ...entry, classification, reason, matches };
  }

  const sameDevelop = matches.develop === 'same';
  const sameRc3 = matches.rc3 === 'same';
  const sameUnified = matches.unified === 'same';

  if (rel.includes('integrate') || rel.includes('544c2560')) {
    classification = 'REGRESSION_RISK';
    reason = 'historical integrate/dsp-pallet conflict zone';
  } else if (sameDevelop && sameRc3) {
    classification = 'ALREADY_INTEGRATED';
    reason = 'identical to develop and RC3';
  } else if (sameUnified && !sameDevelop) {
    classification = 'UNIQUE_FUNCTIONAL';
    reason = 'differs from develop; matches unified tip';
  } else if (sameDevelop && !sameRc3) {
    classification = 'UNIQUE_FUNCTIONAL';
    reason = 'in develop but not RC3 (governance/post-RC3)';
  } else if (!sameDevelop && !sameRc3 && localHash && matches.develop === 'diff') {
    if (heur === 'DOCUMENTATION' || heur === 'GENERATED_ARTIFACT' || heur === 'TEST_ONLY') {
      classification = heur;
    } else if (rel.startsWith('src/')) {
      classification = 'PARTIALLY_INTEGRATED';
      reason = 'src delta vs anclas';
    } else {
      classification = 'UNKNOWN';
      reason = 'untracked or modified vs all refs';
    }
  }

  if (entry.indexStatus === 'U' || entry.worktreeStatus === 'U' || entry.indexStatus === 'A') {
    if (classification === 'UNKNOWN' && !existsSync(abs)) {
      classification = 'GENERATED_ARTIFACT';
      reason = 'untracked path absent on disk';
    }
  }

  return { ...entry, classification, reason, matches };
}

function main() {
  const repoRoot = process.cwd();
  const backupBase =
    process.env.RECOVERY_BACKUP_BASE ??
    'C:\\Users\\Usuario01\\TC-ERP-recovery-backups\\RECOVERY-001-2026-12-28';

  const baseline = loadBaselinePorcelain(backupBase);
  const baselineKeys = new Set(baseline.map((e) => `${e.worktree}:${e.path}`));

  const trees = worktreePaths(repoRoot).filter((t) => !t.name.includes('recovery-unified'));
  const current: PorcelainEntry[] = [];
  for (const { name, path } of trees) {
    if (!existsSync(path)) continue;
    const raw = parsePorcelainZ(path);
    const expanded = expandUntrackedDirs(path, raw);
    for (const e of expanded) {
      e.baseline = baselineKeys.has(`${name}:${e.path}`);
      current.push(e);
    }
  }

  const classified = current.map((e) => {
    const wtPath = trees.find((t) => t.name === e.worktree)?.path ?? repoRoot;
    return classifyEntry(repoRoot, wtPath, e);
  });

  const posterior = classified.filter((e) => !e.baseline);
  const counts: Record<string, number> = {};
  for (const c of classified) counts[c.classification] = (counts[c.classification] ?? 0) + 1;

  const outDir = join(repoRoot, 'docs/recovery');
  const jsonPath = join(outDir, 'PORCELAIN-CLASSIFICATION.json');
  const mdPath = join(outDir, 'PORCELAIN-CLASSIFICATION.md');

  const payload = {
    generatedAt: new Date().toISOString(),
    refs: REFS,
    baselineCount: baseline.length,
    currentCount: classified.length,
    posteriorCount: posterior.length,
    counts,
    baseline,
    classified,
    posterior,
  };
  writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');

  const lines = [
    '# Porcelain classification (RECOVERY 002)',
    '',
    `Generated: ${payload.generatedAt}`,
    '',
    `| Métrica | Valor |`,
    `|---------|-------|`,
    `| Baseline (snapshot backup 001) | ${baseline.length} |`,
    `| Actual (worktrees originales) | ${classified.length} |`,
    `| Posterior al baseline | ${posterior.length} |`,
    '',
    '## Conteo por clase',
    '',
    ...Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `- **${k}**: ${v}`),
    '',
    '## Detalle (muestra primeras 80 entradas)',
    '',
    '| WT | Ruta | Clase | Razón |',
    '|----|------|-------|-------|',
    ...classified.slice(0, 80).map(
      (c) => `| ${c.worktree} | \`${c.path}\` | ${c.classification} | ${c.reason} |`,
    ),
  ];
  writeFileSync(mdPath, lines.join('\n'), 'utf8');

  const unique = classified.filter((c) => c.classification === 'UNIQUE_FUNCTIONAL');
  const risks = classified.filter((c) =>
    ['REGRESSION_RISK', 'CONFLICT'].includes(c.classification),
  );

  writeFileSync(
    join(outDir, 'UNIQUE-FUNCTIONAL.md'),
    [
      '# UNIQUE_FUNCTIONAL entries',
      '',
      ...unique.map((c) => `- **${c.worktree}** \`${c.path}\` — ${c.reason}`),
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, 'REGRESSION-RISKS.md'),
    [
      '# Regression risks',
      '',
      ...risks.map((c) => `- **${c.worktree}** \`${c.path}\` — ${c.classification}: ${c.reason}`),
    ].join('\n'),
    'utf8',
  );

  console.log(JSON.stringify({ baseline: baseline.length, classified: classified.length, counts }, null, 2));
}

main();