import fs from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'scripts');

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else if (/\.(mts|ts)$/.test(ent.name)) acc.push(p);
  }
  return acc;
}

const re = /from\s+(['"])([^'"]+)\.(mts|ts)\1/g;

let files = 0;
let repl = 0;
for (const file of walk(root)) {
  const src = fs.readFileSync(file, 'utf8');
  const next = src.replace(re, (m, q, base) => {
    repl++;
    return `from ${q}${base}${q}`;
  });
  if (next !== src) {
    fs.writeFileSync(file, next);
    files++;
  }
}

console.log(JSON.stringify({ filesPatched: files, importsFixed: repl }));