/**
 * Inventario rápido: worktrees, HEAD, rama (requiere ejecutar desde TC-ERP).
 */
import { execSync } from 'node:child_process';

function sh(cmd: string) {
  return execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

const root = process.cwd();
console.log(JSON.stringify({
  at: new Date().toISOString(),
  cwd: root,
  head: sh('git rev-parse HEAD'),
  branch: sh('git branch --show-current'),
  worktrees: sh('git worktree list'),
  remotes: sh('git remote -v'),
  tagsRc: sh('git tag -l "tc-erp*"'),
}, null, 2));