// Developer autopilot: drive a Jazzper window over the Chrome DevTools Protocol.
// Usage: node tools/drive.mjs <port> <script.json>   (script = [{eval|wait|log|key: 'Space'|shot}])
const [port, scriptPath] = process.argv.slice(2);
const fs = await import('node:fs');
const steps = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'));
if (!page) { console.error(`No Jazzper window on port ${port}`); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
for (const st of steps) {
    if (st.wait) await new Promise((r) => setTimeout(r, st.wait * 1000));
    if (st.key === 'Space') { // a real key press (the page's own default actions run too)
        await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Space', key: ' ', windowsVirtualKeyCode: 32, text: ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    }
    if (st.eval) { const v = await ev(st.eval); if (st.log !== false) console.log(`[${st.label || 'eval'}]`, typeof v === 'string' ? v : JSON.stringify(v)); }
    if (st.shot) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(st.shot, Buffer.from(r.result.data, 'base64')); console.log('[shot]', st.shot); }
}
ws.close();
