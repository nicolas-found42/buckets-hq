import { getKv, setKv } from './db.mjs';
const DEFAULTS = { dailyWriter: 'claude', jevRequests: 24, jevDollars: .25 };
export const settings = async () => ({ ...DEFAULTS, ...getKv('creation_settings', {}) });
export async function saveSettings({ dailyWriter, jevRequests, jevDollars }) {
  if (!['', 'claude','codex'].includes(dailyWriter) || !Number.isInteger(jevRequests) || jevRequests < 0 || jevRequests > 100 ||
    !Number.isFinite(jevDollars) || jevDollars < 0 || jevDollars > 10) throw Error('Check the daily writer and Jev limits.');
  const value = { dailyWriter, jevRequests, jevDollars };
  setKv('creation_settings', value);
  return value;
}
