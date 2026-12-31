// A receipt for each daily run, so Today can say whether it ran, what it made and what went wrong.
import { dailyPlan } from './daily-plan.mjs';
import { listAssets } from './assets.mjs';
import { listPosts, today, config } from './store.mjs';
import { getSnapshot, setSnapshot } from './db.mjs';
export const receipt = async date => getSnapshot('daily', date, null);
export async function startDaily() { const { timezone } = await config(), date = today(timezone), r = { date, startedAt: new Date().toISOString() }; setSnapshot('daily', date, r); return r; }
/** `said` is what the job wants the owner to know: { missing: [...], problems: [...] }. What was made is counted here. */
export async function finishDaily(said = {}) {
  const { timezone, dailyMix } = await config(), date = today(timezone), r = await receipt(date) || { date, startedAt: null }, posts = await listPosts(), news = getSnapshot('news', date, {});
  const lines = v => [].concat(v || []).map(x => String(x).trim()).filter(Boolean), planned = posts.filter(x => x.date === date && x.status !== 'skipped');
  const made = planned.filter(x => r.startedAt && x.production?.daily === r.startedAt).map(x => x.id);
  const plan = dailyPlan(dailyMix, planned, date, await listAssets());
  const out = { ...r, finishedAt: new Date().toISOString(), made, ...plan, missing: lines(said.missing), problems: [...lines(said.problems), ...((news.errors || []).length ? [`No answer from ${news.errors.join(', ')}.`] : [])] };
  setSnapshot('daily', date, out); return out;
}
