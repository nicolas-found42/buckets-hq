// Instagram publishing for the hosted queue. Only publish() can create a public post.
const VERSION = 'v27.0';
const MAX_PREPARE_REQUESTS = 45; // leave room for publishing and reading back the result
const PROCESSING_LIMIT = 3 * 60_000;
const POLL_INTERVAL = 5_000;
const ID = /^[a-zA-Z0-9_]+$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const STATUSES = new Set(['IN_PROGRESS', 'FINISHED', 'ERROR', 'EXPIRED', 'PUBLISHED']);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function settings(env) {
  const token = env.IG_TOKEN?.trim();
  const legacy = token?.startsWith('IG');
  const account = env.IG_ACCOUNT_ID?.trim() || (legacy ? 'me' : '');
  const handle = env.IG_HANDLE?.trim().toLowerCase();
  if (!token || !ID.test(account) || !handle) throw new Error('The hosted Instagram account is not configured.');
  let origin = legacy ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
  if (env.IG_API_BASE) {
    const local = URL.parse(env.IG_API_BASE);
    if (!local || !LOOPBACK.has(local.hostname) || !['http:', 'https:'].includes(local.protocol) ||
        local.username || local.password || local.pathname !== '/' || local.search || local.hash)
      throw new Error('The Instagram test endpoint must be a loopback origin.');
    origin = local.origin;
  }
  return { token, account, handle, origin };
}

async function graph(config, path, fields, method = 'GET') {
  const url = new URL('/' + VERSION + '/' + path, config.origin);
  const params = new URLSearchParams(fields);
  if (method === 'GET') url.search = params.toString();
  const response = await fetch(url, {
    method,
    redirect: 'manual', // reject 3xx below without forwarding the credential
    headers: { Authorization: 'Bearer ' + config.token },
    ...(method === 'POST' && { body: params }),
    signal: AbortSignal.timeout(method === 'POST' ? 25_000 : 10_000),
  }).catch(() => { throw new Error('The hosted scheduler could not reach Instagram.'); });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) {
    // Meta's message and network errors can contain URLs, credentials, and captions.
    const code = Number.isInteger(data?.error?.code) ? ' (code ' + data.error.code + ')' : '';
    throw new Error('Instagram returned HTTP ' + response.status + code + '.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Instagram returned an invalid response.');
  return data;
}

function resultId(data) {
  if (typeof data.id !== 'string' || !ID.test(data.id)) throw new Error('Instagram did not confirm an ID.');
  return data.id;
}

async function status(call, container) {
  if (typeof container !== 'string' || !ID.test(container)) throw new Error('Invalid Instagram container ID.');
  const state = (await call(container, { fields: 'status_code' })).status_code;
  if (!STATUSES.has(state)) throw new Error('Instagram did not confirm the container status.');
  return state;
}

const normalizeCaption = text => String(text ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');

function mediaUrl(value, trustLoopback) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || (url.protocol !== 'https:' &&
      !(trustLoopback && url.protocol === 'http:' && LOOPBACK.has(url.hostname))))
    throw new Error('The carousel needs a valid URL for each hosted slide.');
  return url.href;
}

async function checkHandle(config, call) {
  const page = await call(config.account, { fields: 'username' });
  if (typeof page.username !== 'string' || page.username.toLowerCase() !== config.handle)
    throw new Error('The hosted connection is for a different Instagram account.');
}

// Deployment check only. Both requests are read-only.
export async function verifyConnection(env) {
  const config = settings(env);
  await checkHandle(config, (...args) => graph(config, ...args));
  const { data } = await graph(config, config.account + '/content_publishing_limit', { fields: 'quota_usage' });
  if (!Number.isFinite(data?.[0]?.quota_usage)) throw new Error('Instagram could not verify publishing access.');
}

/** Prepare an ordered carousel. If processing needs another alarm, persist error.progress in the job. */
export async function prepare(env, job, urls) {
  const config = settings(env);
  const { files, caption, progress } = job;
  if (!Array.isArray(files) || files.length < 1 || files.length > 20 ||
      !Array.isArray(urls) || urls.length !== files.length || typeof caption !== 'string' || !caption.trim() ||
      files.some(file => typeof file?.video !== 'boolean'))
    throw new Error('The hosted post needs a caption and 1 to 20 ordered slides.');

  let carousel = progress?.carousel;
  const childIds = progress?.childIds ?? [];
  const single = files.length === 1;
  if (!single && progress != null && (!Array.isArray(childIds) || childIds.length !== files.length ||
      childIds.some(id => typeof id !== 'string' || !ID.test(id)) || new Set(childIds).size !== files.length ||
      carousel !== undefined && (typeof carousel !== 'string' || !ID.test(carousel) || childIds.includes(carousel))))
    throw new Error('The saved Instagram carousel preparation is invalid.');
  if (single && progress != null && (typeof carousel !== 'string' || !ID.test(carousel)))
    throw new Error('The saved Instagram post preparation is invalid.');

  const media = urls.map(url => mediaUrl(url, !!env.IG_API_BASE));
  const deadline = Date.now() + PROCESSING_LIMIT;
  let remaining = MAX_PREPARE_REQUESTS;

  function deferPreparation() {
    const error = new Error(single ? 'Instagram is still processing the hosted post.' : 'Instagram is still processing the hosted carousel.');
    if (single) error.progress = { carousel };
    else if (childIds.length === files.length) error.progress = { childIds, ...(carousel && { carousel }) };
    throw error;
  }

  const call = (...args) => {
    if (Date.now() >= deadline || remaining < 1) deferPreparation();
    remaining--;
    return graph(config, ...args);
  };
  const { account } = config;
  await checkHandle(config, call);

  const { data } = await call(account + '/media', { fields: 'caption', limit: '25' });
  if (!Array.isArray(data)) throw new Error('Instagram did not return its recent posts.');
  const expected = normalizeCaption(caption);
  if (data.some(post => normalizeCaption(post?.caption) === expected))
    throw new Error('A recent Instagram post already has this caption. Check the feed before scheduling it again.');

  if (single) {
    const f = files[0];
    if (!carousel) {
      const params = f.video ? { media_type: 'REELS', video_url: media[0] } : { image_url: media[0], ...(f.alt && { alt_text: f.alt }) };
      carousel = resultId(await call(account + '/media', { ...params, caption }, 'POST'));
    }
    for (;;) {
      if (remaining < 1) { remaining = 0; deferPreparation(); }
      const state = await status(call, carousel);
      if (state === 'FINISHED' || state === 'PUBLISHED') return carousel;
      if (state !== 'IN_PROGRESS') throw new Error('Instagram could not use this post container (' + state + ').');
      if (remaining < 1 || Date.now() + POLL_INTERVAL >= deadline) deferPreparation();
      await pause(POLL_INTERVAL);
    }
  }

  if (!progress) {
    for (const [i, file] of files.entries()) {
      const params = file.video ? { media_type: 'VIDEO', video_url: media[i] } :
        { image_url: media[i], ...(file.alt && { alt_text: file.alt }) };
      childIds.push(resultId(await call(account + '/media', { ...params, is_carousel_item: 'true' }, 'POST')));
    }
  }

  async function waitFor(ids, reserved = 0) {
    let pending = ids;
    while (pending.length) {
      if (remaining - reserved < pending.length) deferPreparation();
      const more = [];
      for (const id of pending) {
        const state = await status(call, id);
        if (state === 'IN_PROGRESS') more.push(id);
        else if (state !== 'FINISHED') throw new Error('Instagram could not use a carousel container (' + state + ').');
      }
      pending = more;
      if (!pending.length) break;
      if (remaining - reserved < pending.length || Date.now() + POLL_INTERVAL >= deadline) deferPreparation();
      await pause(POLL_INTERVAL);
    }
  }

  if (!carousel) {
    // Video children process asynchronously. Creating the parent validates the image children.
    await waitFor(childIds.filter((_, i) => files[i].video), 2);
    carousel = resultId(await call(account + '/media', {
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption,
    }, 'POST'));
  }
  await waitFor([carousel]);
  return carousel;
}

/** Call once after the worker persists the attempt. A thrown error can mean it published. */
export async function publish(env, container) {
  const config = settings(env);
  if (typeof container !== 'string' || !ID.test(container)) throw new Error('Invalid Instagram container ID.');
  const id = resultId(await graph(config, config.account + '/media_publish', { creation_id: container }, 'POST'));
  // Failure to read optional metadata must not turn a confirmed publication into an uncertain attempt.
  const info = await graph(config, id, { fields: 'permalink,timestamp' }).catch(() => ({}));
  const link = typeof info.permalink === 'string' ? URL.parse(info.permalink) : null;
  const permalink = link?.origin === 'https://www.instagram.com' && /^\/(p|reel)\/[\w-]+\/?$/.test(link.pathname) ?
    link.origin + link.pathname : undefined;
  const timestamp = typeof info.timestamp === 'string' && Number.isFinite(Date.parse(info.timestamp)) ?
    new Date(info.timestamp).toISOString() : undefined;
  return { id, ...(permalink && { permalink }), ...(timestamp && { timestamp }) };
}

export async function inspect(env, container) {
  const config = settings(env);
  return status((...args) => graph(config, ...args), container);
}
