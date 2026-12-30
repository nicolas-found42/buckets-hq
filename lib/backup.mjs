// Is everything saved to GitHub? Only looks. The daily job does the saving.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from './store.mjs';
const run = promisify(execFile), git = async (...a) => (await run('git', ['--no-optional-locks', '-C', ROOT, ...a], { timeout: 10000, maxBuffer: 1e7 })).stdout.trim();
let last = { at: 0 };
export async function backup() {
  if (Date.now() - last.at < 60000) return last.value;
  let value; try {
    const [changed, ahead, saved] = await Promise.all([git('status', '--porcelain'), git('rev-list', '--count', '@{u}..HEAD'), git('log', '-1', '--format=%cI', '@{u}')]);
    value = { changed: changed ? changed.split('\n').length : 0, ahead: +ahead, saved };
  } catch { value = { unknown: true }; }
  last = { at: Date.now(), value }; return value;
}
