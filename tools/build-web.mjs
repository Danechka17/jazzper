// Builds the browser web demo into web-demo/ (static files for GitHub Pages):
// the renderer with src/web-shim.js in place of the Electron preload, fake signals only.
// Usage: npm run build:web   (then e.g. npx http-server web-demo -p 8090)
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'web-demo');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'dist'), { recursive: true });

await build({
    entryPoints: [path.join(root, 'src/web-entry.js')],
    bundle: true, minify: true, platform: 'browser', format: 'iife', logLevel: 'warning',
    outfile: path.join(out, 'dist/renderer.bundle.js'),
});

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const must = (re, what) => { if (!re.test(html)) throw new Error(`index.html changed: no ${what}`); };
must(/<\/head>/, '</head>'); must(/id="btn-privacy"/, 'privacy button'); must(/<script src="\.\/dist\/renderer\.bundle\.js"><\/script>/, 'bundle script');
html = html
    .replace('<title>Jazzper</title>', '<title>Jazzper · web demo</title>\n    <meta name="viewport" content="width=device-width, initial-scale=1">\n    <meta name="description" content="Jazzper web demo: singing practice with your breath and your voice on one timeline. Simulated signals.">')
    .replace('</head>', '    <link rel="stylesheet" href="./web.css">\n    <link rel="icon" href="./favicon.svg" type="image/svg+xml">\n</head>')
    .replace(/(<button id="btn-privacy"[\s\S]*?<\/button>)/, '$1\n                <button id="web-reset" class="ghost"><span class="lbl">Reset demo</span></button>')
    .replace('<script src="./dist/renderer.bundle.js"></script>',
        '<footer class="web-foot">Web demo · simulated signals · the desktop app uses your camera and microphone</footer>\n<script src="./dist/renderer.bundle.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(root, 'styles.css'), path.join(out, 'styles.css'));
for (const f of ['web.css', 'favicon.svg']) fs.copyFileSync(path.join(root, 'web', f), path.join(out, f));
const seed = path.join(root, 'web/seed.json');
if (fs.existsSync(seed)) fs.copyFileSync(seed, path.join(out, 'seed.json'));
else console.warn('no web/seed.json: the demo starts empty (run node tools/web-seed.mjs)');
fs.writeFileSync(path.join(out, '.nojekyll'), '');
const kb = (f) => Math.round(fs.statSync(path.join(out, f)).size / 1024);
console.log(`web-demo/: bundle ${kb('dist/renderer.bundle.js')} KB${fs.existsSync(path.join(out, 'seed.json')) ? `, seed ${kb('seed.json')} KB` : ''}`);
