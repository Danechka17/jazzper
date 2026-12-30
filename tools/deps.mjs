// Which top-level names of a file a block of it uses (for moving code into a module).
// Usage: node tools/deps.mjs src/renderer.js <first line> <last line>
// A rough scan, not a parser: strings, comments and template text are stripped first; names after a
// dot (properties) and names declared inside the block are left out.
import { readFileSync } from 'node:fs';

const [file, a, b] = process.argv.slice(2);
const src = readFileSync(file, 'utf8');
const lines = src.split('\n');
const strip = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/`(?:\\.|\$\{[^}]*\}|[^`\\])*`/g, (m) => m.replace(/(^|\})[^$`]*(?=\$\{|`)/g, '$1'));
// Top-level names: function, const, let, var at the start of a line (no indent), and destructured requires.
const top = new Set();
for (const l of lines) {
    let m = l.match(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/);
    if (m) { top.add(m[1]); continue; }
    m = l.match(/^(?:const|let|var)\s+(.*)/);
    if (!m) continue;
    const rest = m[1];
    const d = rest.match(/^\{([^}]*)\}/);
    if (d) { for (const p of d[1].split(',')) { const n = p.split(':').at(-1).trim().split('=')[0].trim(); if (n) top.add(n); } continue; }
    for (const part of rest.split(/,(?![^(\[{]*[)\]}])/)) { const n = part.trim().match(/^([A-Za-z_$][\w$]*)/); if (n) top.add(n[1]); }
}
const block = strip(lines.slice(Number(a) - 1, Number(b)).join('\n'));
const own = new Set();
for (const m of block.matchAll(/(?:function\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/g)) own.add(m[1]);
for (const m of block.matchAll(/(?:const|let|var)\s+\{([^}]*)\}/g)) for (const p of m[1].split(',')) { const n = p.split(':').at(-1).trim().split('=')[0].trim(); if (n) own.add(n); }
const used = new Set();
for (const m of block.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)/g)) if (top.has(m[1]) && !own.has(m[1])) used.add(m[1]);
const lets = new Set(lines.filter((l) => /^let\s/.test(l)).flatMap((l) => l.slice(4).split(/,(?![^(\[{]*[)\]}])/).map((p) => p.trim().match(/^([A-Za-z_$][\w$]*)/)?.[1]).filter(Boolean)));
const out = [...used].sort();
console.log('uses (changing lets marked *):');
console.log(out.map((n) => (lets.has(n) ? n + '*' : n)).join(', '));
console.log('declares:', [...own].filter((n) => top.has(n)).sort().join(', '));
