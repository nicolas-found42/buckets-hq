// Minimal Chrome driver over the DevTools protocol. No dependencies.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CANDIDATES = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);

export async function openChrome() {
  const bin = CANDIDATES.find(existsSync);
  if (!bin) throw new Error('Google Chrome was not found. Install it, or set CHROME_PATH.');
  const dir = await mkdtemp(path.join(tmpdir(), 'hq-chrome-'));
  // A disposable renderer never needs the Mac user's login keychain.
  const isolated = process.platform === 'darwin' ? ['--use-mock-keychain', '--password-store=basic'] : [];
  const proc = spawn(bin, ['--headless=new', ...isolated, '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', '--allow-file-access-from-files', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((ok, no) => {
    let buf = ''; const t = setTimeout(() => no(new Error('Chrome did not start within 20 seconds.')), 20000);
    proc.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
    proc.on('exit', c => { clearTimeout(t); no(new Error(`Chrome exited with code ${c}`)); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Could not connect to Chrome.')); });
  let id = 0; const waiting = new Map(), events = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.no(new Error(d.error.message)) : w.ok(d.result); } else for (const e of [...events]) if (e.method === d.method) { events.splice(events.indexOf(e), 1); e.ok(d.params); } };
  let sessionId;
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })); });
  const once = method => new Promise(ok => events.push({ method, ok }));
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Page.enable');
  let n = 0;
  return {
    async shot(html, { width, height, transparent = false }) {
      const file = path.join(dir, `slide-${n++}.html`);
      await writeFile(file, html);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await send('Emulation.setDefaultBackgroundColorOverride', transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      const loaded = once('Page.loadEventFired');
      await send('Page.navigate', { url: pathToFileURL(file).href });
      await loaded;
      const r = await send('Runtime.evaluate', { expression: 'window.ready.then(overflow => ({ overflow, unclear: unclear(), cut: cutOff() }))', awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'Slide script failed');
      const { data } = await send('Page.captureScreenshot', transparent ? { format: 'png' } : { format: 'jpeg', quality: 93 });
      return { image: Buffer.from(data, 'base64'), ...r.result.value };
    },
    async close() {
      try { ws.close(); } catch {}
      if (proc.exitCode === null) { const gone = new Promise(r => proc.once('exit', r)); proc.kill(); await gone; }
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}
