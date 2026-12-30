// The viewer never owns the running grader. Closing this window leaves the job alone.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { alive, pause, progress } from './reference-run.mjs';

const count = n => n.toLocaleString('en-US');
const canRestart = s => s && !s.limited && (s.stop || s.pid);
const names = { carousel: 'Carousels', photo: 'Single photos', video: 'Video covers' };
const time = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
};
const clean = text => String(text).replace(/[^ -~]/g, '');
const fit = (text, width) => text.length > width ? text.slice(0, width - 1) + '…' : text;
const percent = (done, total) => total ? (Math.floor(1000 * done / total) / 10).toFixed(1) + '%' : '0%';
function bar(done, total, width) {
  const units = total ? width * done / total : 0;
  const filled = Math.floor(units);
  const tip = units > filled ? '▏▎▍▌▋▊▉▉'[Math.floor((units - filled) * 8)] : '';
  return ('█'.repeat(filled) + tip).padEnd(width, '░');
}

export function screen(s, { width = 80, height = 24, now = Date.now(), details = false, live = alive(s), paused = false, notice = '' } = {}) {
  const w = Math.min(width - 3, 100), lines = [];
  const line = (text = '', color = '0') => lines.push({ text: fit(text, w), color });
  const short = w < 68;
  if (w < 36 || height < 14) {
    line('Enlarge this window to see progress.');
    line('Q  Close viewer');
    return lines;
  }
  const stale = live && now - s.updated > 30000;
  const waiting = live && s.active.length && s.active.every(x => now - x.started > 15000);
  const status = !s ? 'NOT STARTED' : !live ? (s.pid || s.stop ? 'STOPPED' : 'FINISHED') :
    paused ? (s.active.length ? 'PAUSING' : 'PAUSED') : stale || waiting || s.retryAt ? 'WAITING' : 'LIVE';
  const title = short ? 'BUCKETS HQ' : 'BUCKETS HQ   /   Reference grading';
  line(title + ' '.repeat(w - title.length - status.length) + status, '1;33');
  const action = !live && s?.pid ? 'Grading was interrupted. Your saved scores are safe.' :
    live && paused ? (s.active.length ? 'Finishing the current posts before pausing.' : 'Paused. Your grades are saved.') :
    stale ? 'Waiting for an update from the grader.' :
    live && s.retryAt ? 'Jev is busy. Next try in ' + time(s.retryAt - now) :
    waiting ? 'Waiting for Jev to send the next grades.' :
    s ? clean(s.step) : 'No grading session yet.';
  line(action, live && !paused && !stale ? '1;36' : '1');
  if (s?.total != null) {
    const elapsed = s.elapsed + (live && !paused && !stale ? Math.max(0, now - s.updated) : 0);
    const rate = elapsed > 0 ? s.done * 60000 / elapsed : 0;
    const left = s.total - s.done;
    const minutes = rate ? Math.ceil(left / rate) : 0;
    const eta = live && !paused && !stale && !waiting && !s.retryAt && s.done > 0 && elapsed >= 30000 && left > 0 ?
      'About ' + (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') + minutes % 60 + ' min left' : '';
    const pct = percent(s.done, s.total);
    line();
    line(count(s.done) + ' of ' + count(s.total) + ' saved' + (short ? '' : ' this run     ' + count(left) + ' left'), '1');
    line(bar(s.done, s.total, w - 9) + pct.padStart(9), '36');
    line('Time ' + time(elapsed) + (short ? '  ' : '     ') + count(Math.round(rate)) + ' posts/min' + (!short && eta ? '     ' + eta : ''));
    if (short && eta) line(eta);
    if (s.cost > 0) line('OpenRouter reported $' + s.cost.toFixed(4));
    if (height >= 20) {
      const graded = s.before + s.done;
      line((s.limited ? 'Selected  ' : 'Library   ') + count(graded) + ' of ' + count(s.archive) + ' graded', '1');
      line(bar(graded, s.archive, w - 9) + percent(graded, s.archive).padStart(9), '36');
    }
    line();
    for (const f of s.phases) {
      const active = live && f.type === s.phase;
      line((active ? '› ' : '  ') + names[f.type].padEnd(14) +
        bar(f.done, f.total, w - 35) + (count(f.done) + ' / ' + count(f.total)).padStart(19), active ? '1;33' : '0');
    }
    line();
    line(count(s.pictures) + ' images checked   ' + count(s.failed + s.missing) + ' skipped');
    if (height >= 19) line(count(s.partial) + ' incomplete sets   ' + count(s.reused) + ' duplicates matched');
    if (live && s.active.length) {
      if (!short || height >= 26) line();
      if (details && height >= 22) line('Checking the caption and all saved pictures.', '1');
      line((waiting || s.retryAt ? 'WAITING FOR JEV' : 'JEV IS CHECKING') + '   ' + s.active.length + ' at once', '1;36');
      for (const x of s.active.slice(0, details ? 6 : 1)) {
        const name = '@' + clean(x.handle);
        line(fit(name, short ? 17 : 30).padEnd(short ? 18 : 31) + (short ? '' : clean(x.date) + '    ') +
          x.pictures + (x.pictures === 1 ? ' image' : ' images') + '   ' + time(now - x.started));
      }
    }
    if (details && s.recent.length) {
      line('Latest post    ' + clean(s.recent[0].code));
      line('Each score counts checks passed out of 100.');
    }
    if (s.recent.length && height - lines.length >= 5) {
      if (height >= 26) line();
      line(short ? 'LATEST    Overall / Visuals' : 'LATEST RESULTS                      Overall    Visuals    (of 100)', '1;36');
      for (const x of s.recent) {
        const name = '@' + clean(x.handle);
        line(fit(name, short ? 19 : 33).padEnd(short ? 20 : 34) +
          (x.note ? clean(x.note) : short ? x.editorial + ' / ' + x.visual :
            String(x.editorial).padStart(9) + String(x.visual).padStart(11) + '      ' + clean(x.date)));
      }
    }
  }
  lines.length = Math.min(lines.length, height - 3);
  if (notice) line(notice, '1;33');
  else if (live) line(paused ? 'Grading stays paused when you close.' : 'Grading continues if you close.', '2');
  else line('Saved grades are kept between runs.', '2');
  const key = live ? (paused ? 'P  Continue' : 'P  Pause') : (canRestart(s) ? 'R  Restart' : '');
  line([key, details ? 'D  Summary' : 'D  Details', 'Q  Close'].filter(Boolean).join(short ? '  ' : '      '), '1;33');
  return lines;
}

export async function watch() {
  const input = process.stdin, out = process.stdout, tty = input.isTTY && out.isTTY;
  let details = false, notice = '', state;
  const draw = () => {
    try {
      state = existsSync(progress) ? JSON.parse(readFileSync(progress, 'utf8')) : null;
    } catch { notice = 'Waiting for a readable progress update.'; }
    const rows = screen(state, { width: out.columns, height: out.rows, details, paused: existsSync(pause), notice });
    if (!tty) return console.log(rows.map(r => r.text).join('\n'));
    out.write('\x1b[H' + rows.map(r => '\x1b[2K \x1b[' + r.color + 'm' + r.text + '\x1b[0m').join('\r\n') + '\x1b[J');
  };
  if (!tty) return draw();
  input.setRawMode(true);
  out.write('\x1b[?1049h\x1b[?25l');
  const timer = setInterval(draw, 500);
  const close = () => {
    clearInterval(timer);
    input.setRawMode(false);
    input.pause();
    out.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, close);
  input.on('data', buf => {
    const key = buf.toString().toLowerCase();
    if (key === 'q' || key === '\x03') return close();
    notice = '';
    try {
      if (key === 'd') details = !details;
      if (key === 'p' && alive(state)) {
        if (existsSync(pause)) rmSync(pause, { force: true });
        else writeFileSync(pause, '');
      }
      if (key === 'r' && !alive(state) && canRestart(state)) {
        rmSync(pause, { force: true });
        const worker = spawn(process.execPath, [process.argv[1], 'score-pages'], { detached: true, stdio: 'ignore' });
        worker.on('error', () => { notice = 'Could not restart. Check Node and your connection.'; });
        worker.unref();
      }
    } catch { notice = 'Could not change grading. Check folder access.'; }
    draw();
  });
  draw();
}
