import { getKv, setKv } from './db.mjs';
import { isWriter, normalizeModel } from './writers.mjs';

const DEFAULTS = { dailyWriter: 'claude', dailyModel: '', jevRequests: 24, jevDollars: .25 };
export const settings = async () => ({ ...DEFAULTS, ...getKv('creation_settings', {}) });
export async function saveSettings({ dailyWriter, dailyModel = '', jevRequests, jevDollars }) {
  if ((dailyWriter !== '' && !isWriter(dailyWriter)) || !Number.isInteger(jevRequests) || jevRequests < 0 || jevRequests > 100 ||
    !Number.isFinite(jevDollars) || jevDollars < 0 || jevDollars > 10) throw Error('Check the daily writer and Jev limits.');
  const model = dailyWriter ? normalizeModel(dailyWriter, dailyModel) : '';
  const value = { dailyWriter, dailyModel: model, jevRequests, jevDollars };
  setKv('creation_settings', value);
  return value;
}
