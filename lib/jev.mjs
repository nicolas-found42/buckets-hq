import { goKey } from './usage.mjs';
const GO = 'https://opencode.ai/inference/go/systemone/v1/systemone';
const URL = 'https://openrouter.ai/api/v1/systemone', MODEL = 'typesafe/jev-1.16';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const noul = (instructions, yes, no) => ({ type: 'noul', instructions, ...((yes || no) && { criteria: { true: yes, false: no } }) });
export const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
export const score = (instructions, criteria) => ({ type: 'score', instructions, criteria });
export const box = (instructions, criteria) => ({ type: 'box', instructions, ...(criteria && { criteria }) });
export const image = buf => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } });

const prob = x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;

/** Validates every requested answer against its primitive type and probability bounds. */
export function validateAnswers(questions, answers) {
  if (!answers || typeof answers !== 'object') throw new Error('Jev returned no answers');
  for (const [k, q] of Object.entries(questions)) {
    const a = answers[k];
    if (!a || a.type !== q.type) throw new Error(`Invalid Jev answer type for ${k}`);
    if (q.type === 'noul') {
      if (!prob(a.noul)) throw new Error(`Invalid Jev noul for ${k}`);
    } else if (q.type === 'choice') {
      if (!Object.hasOwn(q.criteria, a.choice) || !Object.keys(q.criteria).every(opt => prob(a.probabilities?.[opt]))) {
        throw new Error(`Invalid Jev choice for ${k}`);
      }
    } else if (q.type === 'score') {
      const max = (q.criteria?.length || 1) - 1;
      if (typeof a.score !== 'number' || !Number.isFinite(a.score) || a.score < 0 || a.score > max) {
        throw new Error(`Invalid Jev score for ${k}`);
      }
      if (a.confidence !== undefined && a.confidence !== null && !prob(a.confidence)) {
        throw new Error(`Invalid Jev score confidence for ${k}`);
      }
      if (a.probabilities !== undefined) {
        const vals = Array.isArray(a.probabilities) ? a.probabilities : Object.values(a.probabilities || {});
        if (vals.length !== (q.criteria?.length || 0) || !vals.every(prob)) {
          throw new Error(`Invalid Jev score probabilities for ${k}`);
        }
      }
    } else if (q.type === 'box') {
      const b = a.box;
      if (!b || ![b.top, b.bottom, b.left, b.right].every(prob) || b.left >= b.right || b.top >= b.bottom) {
        throw new Error(`Invalid Jev box for ${k}`);
      }
      if (a.confidence !== undefined && a.confidence !== null && !prob(a.confidence)) {
        throw new Error(`Invalid Jev box confidence for ${k}`);
      }
    }
  }
  return answers;
}

/** One request. Returns { answers, cost, tokens, model }. A failed call throws: it is never read as a "no". */
export async function ask(state, questions, { signal, routerOnly = false, beforeAttempt } = {}) {
  let go = false, key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set in this shell.');
  for (let t = 0; ; t++) {
    beforeAttempt?.();
    let r, j; try {
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'User-Agent': 'jev-client/1.0' };
      if (go) headers['x-opencode-session'] = 'buckets-jev';
      r = await fetch(go ? GO : URL, {
        method: 'POST', redirect: 'error', headers, signal: signal || AbortSignal.timeout(90000),
        body: JSON.stringify({ model: go ? 'jev-1.16' : MODEL, state, questions }),
      });
      j = await r.json().catch(e => { if (r.ok) throw e; return {}; });
      // A temporary 429, an expired login or network outage must not spend Go quota.
      const exhausted = r.status === 402 || (r.status === 429 && /insufficient credits|quota exhausted|spending limit reached/i.test(j.error?.message || ''));
      if (!routerOnly && !go && exhausted && goKey()) {
        go = true;
        key = goKey();
        continue;
      }
    } catch (e) { if (signal || t >= 4) throw e; await sleep(1500 * 2 ** t); continue; }
    if (r.ok) {
      if (!/^typesafe\/jev-1\.16(?:-\d{8})?$/.test(go ? 'typesafe/' + j.model : j.model)) throw new Error(`Unexpected model ${j.model}`);
      const a = j.answers || j.data?.answers; if (!a || Object.keys(questions).some(k => !a[k])) throw new Error('Jev left questions unanswered');
      return { provider: go ? 'go' : 'router', answers: a, cost: go ? 0 : Number(j.usage?.cost) || 0, tokens: j.usage?.input_tokens ?? j.usage?.prompt_tokens ?? 0, model: 'jev-1.16', revision: j.model };
    }
    if (signal || t >= 5 || ![408, 429, 500, 502, 503, 524, 529].includes(r.status)) throw new Error(`Jev ${r.status}: ${JSON.stringify(j.error || j).slice(0, 300)}`);
    await sleep(1000 * (+r.headers.get('retry-after') || 1.5 * 2 ** t));
  }
}

// Profile synthesis uses the Go quota separately. Never divert it to Jev.
export const askProfile = (state, questions, options) => ask(state, questions, {...options,routerOnly:true});
