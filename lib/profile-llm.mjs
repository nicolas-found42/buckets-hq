// OpenCode Go LLM client for Player Profile synthesis.
// Always uses OpenCode Go's deepseek-v4.1-flash with high reasoning effort.
// (OpenRouter is reserved exclusively for Jev via lib/jev.mjs.)
import { goKey } from './usage.mjs';

export const OPENCODE_GO_URL = 'https://opencode.ai/zen/go/v1/chat/completions';
export const PROFILE_LLM_PROVIDER = 'opencode-go';
export const PROFILE_LLM_MODEL = 'deepseek-v4.1-flash';
export const PROFILE_LLM_REASONING = Object.freeze({ effort: 'high' });

const sleep = ms => new Promise(r => setTimeout(r, ms));

let customRunner = null;
/** Test injection seam so profile tests run deterministically without network calls. */
export function setProfileLlmRunner(fn) {
  customRunner = typeof fn === 'function' ? fn : null;
}

export function hasProfileLlm() {
  return Boolean(customRunner || goKey());
}

/** Extracts a JSON object from either clean JSON or a markdown-fenced JSON reply. */
export function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const text = String(raw || '').trim();
  if (!text) throw new Error('Model returned an empty response');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* fall through to fence/brace extraction */ }
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const parsed = JSON.parse(fence[1].trim());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const parsed = JSON.parse(text.slice(first, last + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  }
  throw new Error('Model response did not contain a valid JSON object');
}

/**
 * Generates structured JSON using OpenCode Go's DeepSeek V4.1 Flash with high reasoning.
 * Uses a generous max_tokens budget (default 16384) because high reasoning tokens share the
 * completion token cap, and automatically retries once on empty/truncated JSON responses.
 */
export async function generateProfileJson({ system, user, timeoutMs = 75000, maxTokens = 16384, tag = 'profile', retry = true }) {
  if (customRunner) {
    return customRunner({
      provider: PROFILE_LLM_PROVIDER,
      model: PROFILE_LLM_MODEL,
      reasoning: PROFILE_LLM_REASONING,
      system,
      user,
      timeoutMs,
      maxTokens,
      tag,
    });
  }
  const key = goKey();
  if (!key) throw Object.assign(new Error('OPENCODE_GO_API_KEY is not set.'), { code: 'NO_KEY' });

  const deadline = Date.now() + Math.max(5000, timeoutMs);
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) {
      throw Object.assign(new Error(`Timed out generating ${tag} section`), { code: 'TIMEOUT' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(Object.assign(new Error(`Timed out generating ${tag} section`), { code: 'TIMEOUT' })), remaining);
    let res, body;
    try {
      res = await fetch(OPENCODE_GO_URL, {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'User-Agent': 'buckets-hq/1.0',
          'x-opencode-session': 'buckets-player-profile',
        },
        body: JSON.stringify({
          model: PROFILE_LLM_MODEL,
          reasoning_effort: PROFILE_LLM_REASONING.effort,
          response_format: { type: 'json_object' },
          temperature: 0.2,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      body = await res.json().catch(() => ({}));
    } catch (e) {
      clearTimeout(timer);
      if (e?.code === 'TIMEOUT' || e?.name === 'AbortError' || e?.name === 'TimeoutError' || controller.signal.aborted) {
        throw Object.assign(new Error(`Timed out generating ${tag} section`), { code: 'TIMEOUT' });
      }
      if (!retry || attempt >= 2) throw e;
      await sleep(Math.min(1200 * (attempt + 1), Math.max(300, deadline - Date.now() - 1000)));
      continue;
    }
    clearTimeout(timer);

    if (res.ok) {
      const choice = body?.choices?.[0];
      const content = choice?.message?.content;
      try {
        const data = parseJsonObject(content);
        return {
          data,
          provider: PROFILE_LLM_PROVIDER,
          model: body?.model || PROFILE_LLM_MODEL,
          reasoning: PROFILE_LLM_REASONING.effort,
          cost: Number(body?.usage?.cost) || 0,
          tokens: {
            prompt: Number(body?.usage?.prompt_tokens) || 0,
            completion: Number(body?.usage?.completion_tokens) || 0,
            reasoning: Number(body?.usage?.completion_tokens_details?.reasoning_tokens) || 0,
          },
        };
      } catch (parseErr) {
        if (retry && attempt < 1 && deadline - Date.now() > 8000) {
          await sleep(600);
          continue;
        }
        throw Object.assign(
          new Error(`Invalid JSON for ${tag} (${choice?.finish_reason || 'parse'}): ${parseErr.message}`),
          { code: 'PARSE_ERROR' },
        );
      }
    }

    const retryable = [408, 429, 500, 502, 503, 524, 529].includes(res.status);
    if (!retry || !retryable || attempt >= 2 || deadline - Date.now() < 3000) {
      throw Object.assign(
        new Error(`OpenCode Go ${res.status}: ${String(body?.error?.message || JSON.stringify(body)).slice(0, 260)}`),
        { code: res.status === 408 || res.status === 524 ? 'TIMEOUT' : 'LLM_ERROR', status: res.status },
      );
    }
    await sleep(Math.min(1500 * 2 ** attempt, Math.max(400, deadline - Date.now() - 2000)));
  }
}
