// Use the same managed environment and account endpoints as KeyDeck. Never return credentials.
export const goKey = () => process.env.OPENCODE_GO_API_KEY || process.env.OPENCODE_API_KEY;
const url = 'https://openrouter.ai/api/v1/';
async function get(endpoint, key, go = false) {
  if (!key) return null;
  try {
    const r = await fetch(endpoint, { signal: AbortSignal.timeout(8000), redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, ...(go && { 'x-opencode-session': 'buckets-usage' }) } });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
export async function balances() {
  const key = process.env.OPENROUTER_API_KEY;
  const [info, credits, plan] = await Promise.all([get(url + 'key', key), get(url + 'credits', key),
    get('https://opencode.ai/inference/go/v1/usage', goKey(), true).then(r => r ?? get('https://opencode.ai/zen/go/v1/usage', goKey(), true))]);
  const { total_credits, total_usage } = credits?.data || {};
  const limits = [info?.data?.limit_remaining, Number.isFinite(total_credits) && Number.isFinite(total_usage) ? total_credits - total_usage : null].filter(Number.isFinite);
  const router = { remaining: limits.length ? Math.max(0, Math.min(...limits)) : null, used: info?.data?.usage ?? null };
  const go = [];
  for (const [id, name] of Object.entries({ rolling: '5 hours', weekly: 'Week', monthly: 'Month' })) {
    const w = plan?.usage?.[id];
    if (w?.status === 'rate-limited' || Number.isFinite(w?.percent)) go.push({ name, left: w.status === 'rate-limited' ? 0 : Math.max(0, Math.min(100, 100 - w.percent)), reset: w.resetsAt });
  }
  return { router, go, at: new Date().toISOString() };
}
