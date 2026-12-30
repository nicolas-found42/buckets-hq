// Cloudflare keeps approved export files in its private SQLite storage until dispatch.
const MIME = { photo: 'image/jpeg', video: 'video/mp4' };
const LIMIT = { [MIME.photo]: 8_000_000, [MIME.video]: 64 * 1024 * 1024 };
const CHUNK = 1024 * 1024;
const HOUR = 60 * 60 * 1000;
const KEY = /^[a-f0-9]{64}$/;
const SHA = /^[a-f0-9]{24}$/;
const fail = (code, message) => Object.assign(new Error(message), { code });

function tables(storage) {
  const { sql } = storage;
  sql.exec(`CREATE TABLE IF NOT EXISTS hq_staged_media (
    key TEXT PRIMARY KEY, sha TEXT NOT NULL, type TEXT NOT NULL,
    size INTEGER NOT NULL, created INTEGER NOT NULL, attached INTEGER NOT NULL DEFAULT 0
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS hq_staged_media_chunks (
    key TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL,
    PRIMARY KEY (key, part)
  )`);
  return sql;
}

function media(sql, key) {
  return sql.exec('SELECT * FROM hq_staged_media WHERE key = ?', key).toArray()[0];
}

async function readUpload(request, max) {
  const length = request.headers.get('content-length');
  const size = length === null ? max : Number(length);
  if (!Number.isSafeInteger(size) || size < 1 || !request.body) throw fail(400, 'Upload a slide file.');
  if (size > max) throw fail(413, 'This slide exceeds the hosted upload size limit.');

  const reader = request.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > size) {
        const error = size === max
          ? fail(413, 'This slide exceeds the hosted upload size limit.')
          : fail(400, 'The slide size does not match the upload.');
        await reader.cancel().catch(() => {});
        throw error;
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (length !== null && size !== offset) throw fail(400, 'The slide size does not match the upload.');
  return bytes.subarray(0, offset);
}

function matchesType(bytes, type) {
  if (type === MIME.photo) return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.length >= 12 && bytes[4] === 102 && bytes[5] === 116 && bytes[6] === 121 && bytes[7] === 112;
}

/** Stage one immutable export file. The caller authenticates the upload. */
export async function upload(storage, request, key) {
  const sha = request.headers.get('x-hq-sha');
  const type = request.headers.get('content-type');
  if (!KEY.test(key) || !sha || !SHA.test(sha)) throw fail(400, 'Invalid hosted slide identifier.');
  if (!Object.hasOwn(LIMIT, type)) throw fail(415, 'Hosted slides must be JPEG or MP4 files.');

  const bytes = await readUpload(request, LIMIT[type]);
  if (!matchesType(bytes, type)) throw fail(415, 'The slide does not match its file type.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const actual = Array.from(digest.slice(0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== sha) throw fail(409, 'The slide file does not match the approved export.');

  const sql = tables(storage);
  storage.transactionSync(() => {
    const existing = media(sql, key);
    if (existing) {
      if (existing.sha !== sha || existing.type !== type || existing.size !== bytes.length) {
        throw fail(409, 'That hosted slide identifier is already in use.');
      }
      return; // Allow the same upload to be retried after a lost response.
    }
    sql.exec('INSERT INTO hq_staged_media (key, sha, type, size, created) VALUES (?, ?, ?, ?, ?)', key, sha, type, bytes.length, Date.now());
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      sql.exec('INSERT INTO hq_staged_media_chunks (key, part, bytes) VALUES (?, ?, ?)', key, offset / CHUNK, bytes.slice(offset, offset + CHUNK).buffer);
    }
  });
}

/** Reserve uploaded files for one job. Run this in the transaction that saves the job. */
export function attach(storage, files) {
  const sql = tables(storage);
  const keys = new Set();
  for (const { key, sha, video } of files) {
    const row = media(sql, key);
    if (!row || row.attached || keys.has(key) || row.sha !== sha || row.type !== (video ? MIME.video : MIME.photo)) {
      throw fail(409, 'A hosted slide is missing, already in use, or differs from the approved export.');
    }
    keys.add(key);
  }
  for (const key of keys) sql.exec('UPDATE hq_staged_media SET attached = 1 WHERE key = ?', key);
}

/** Remove the temporary files owned by a completed or canceled job. */
export function release(storage, files) {
  const sql = tables(storage);
  for (const { key } of files) {
    sql.exec('DELETE FROM hq_staged_media_chunks WHERE key IN (SELECT key FROM hq_staged_media WHERE key = ? AND attached = 1)', key);
    sql.exec('DELETE FROM hq_staged_media WHERE key = ? AND attached = 1', key);
  }
}

/** Drop unassigned uploads left behind by incomplete handoffs. */
export function clean(storage, now) {
  const sql = tables(storage);
  const before = now - HOUR;
  sql.exec('DELETE FROM hq_staged_media_chunks WHERE key IN (SELECT key FROM hq_staged_media WHERE created <= ? AND attached = 0)', before);
  sql.exec('DELETE FROM hq_staged_media WHERE created <= ? AND attached = 0', before);
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || !match[1] && !match[2]) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix ? [Math.max(0, size - suffix), size - 1] : null;
  }
  const first = Number(match[1]);
  const last = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return first <= last ? [first, last] : null;
}

function streamRange(sql, key, first, last) {
  let next = first;
  return new ReadableStream({
    pull(controller) {
      const part = Math.floor(next / CHUNK);
      const row = sql.exec('SELECT bytes FROM hq_staged_media_chunks WHERE key = ? AND part = ?', key, part).toArray()[0];
      if (!row) throw new Error('Hosted slide bytes disappeared during download.');
      const offset = next % CHUNK;
      const end = Math.min(CHUNK, last - part * CHUNK + 1);
      controller.enqueue(new Uint8Array(row.bytes).subarray(offset, end));
      next = (part + 1) * CHUNK;
      if (next > last) controller.close();
    },
  });
}

/** Read an attached file. The caller checks that Meta may access it during dispatch. */
export function serve(storage, request, key) {
  const headers = new Headers({
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
  });
  if (!['GET', 'HEAD'].includes(request.method)) {
    headers.set('allow', 'GET, HEAD');
    return new Response(null, { status: 405, headers });
  }
  const sql = tables(storage);
  const row = KEY.test(key) && media(sql, key);
  if (!row?.attached) return new Response(null, { status: 404, headers });

  headers.set('accept-ranges', 'bytes');
  headers.set('content-type', row.type);
  const range = request.method === 'GET' && request.headers.get('range');
  const bounds = range ? byteRange(range, row.size) : [0, row.size - 1];
  if (!bounds) {
    headers.set('content-range', `bytes */${row.size}`);
    return new Response(null, { status: 416, headers });
  }
  const [first, last] = bounds;
  const length = last - first + 1;
  headers.set('content-length', String(length));
  if (range) headers.set('content-range', `bytes ${first}-${last}/${row.size}`);
  if (request.method === 'HEAD') return new Response(null, { headers });

  let body = streamRange(sql, key, first, last);
  // Cloudflare computes Content-Length from the body and ignores an explicit header.
  if (typeof FixedLengthStream === 'function') {
    const fixed = new FixedLengthStream(length);
    body.pipeTo(fixed.writable).catch(() => {}); // Canceling a download also cancels its source.
    body = fixed.readable;
  }
  return new Response(body, { status: range ? 206 : 200, headers });
}
