// Runs on Cloudflare. Holds slides for up to an hour so Instagram can download them, and shows the privacy policy.
const SLIDE = /^\/s\/[a-f0-9]{48}\.jpg$/;
const same = async (a, b) => { const h = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return crypto.subtle.timingSafeEqual(await h(a), await h(b)); };
const text = (t, status = 200) => new Response(t, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
export default {
  async fetch(q, env) {
    const { pathname } = new URL(q.url), read = q.method === 'GET' || q.method === 'HEAD';
    if (pathname === '/privacy' && read) return new Response(PRIVACY, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (!SLIDE.test(pathname)) return text('Not found', 404);
    if (read) {
      const b = await env.SLIDES.get(pathname, 'arrayBuffer'); if (!b) return text('Not found', 404);
      return new Response(q.method === 'HEAD' ? null : b, { headers: { 'content-type': 'image/jpeg', 'content-length': String(b.byteLength), 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }
    if (!env.SLIDES_KEY || !await same(q.headers.get('authorization') || '', `Bearer ${env.SLIDES_KEY}`)) return text('Not allowed', 403);
    if (q.method === 'DELETE') { await env.SLIDES.delete(pathname); return text('Deleted'); }
    if (q.method !== 'PUT') return text('Not allowed', 405);
    const b = await q.arrayBuffer(), h = new Uint8Array(b, 0, Math.min(3, b.byteLength));
    if (b.byteLength > 8e6 || h[0] !== 0xff || h[1] !== 0xd8 || h[2] !== 0xff) return text('Only JPEG pictures up to 8 MB', 400);
    await env.SLIDES.put(pathname, b, { expirationTtl: 3600 }); return text('Saved');
  },
};
const PRIVACY = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Buckets HQ privacy policy</title><style>body{font:17px/1.6 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:3rem 1.25rem;color:#15130c}h1{line-height:1.2}</style>
<h1>Buckets HQ privacy policy</h1><p>Last updated December 30, 2026</p>
<p>Buckets HQ is a private tool used only by the owner of the Instagram account @example.basketball. Nobody else can sign in to it.</p>
<p><b>What it collects.</b> Through Instagram's official API, it reads the account's own posts and their statistics, and the public comments on those posts: the text, username, time and number of likes.</p>
<p><b>What it's for.</b> To publish posts to the account and to see how they do. The data isn't sold or used for ads.</p>
<p><b>Where it's kept.</b> On the owner's computer. AI tools that help run the page may process it there or through their providers. For direct publishing, Cloudflare holds slides for up to an hour. For hosted scheduling, Cloudflare stores the approved caption, media and schedule until cancellation or dispatch. It retains delivery receipts to prevent repeat posts. Files are available to Instagram at random addresses during delivery.</p>
<p><b>Having your comment removed.</b> Send a direct message to @example.basketball on Instagram and ask. Your comments and username will be deleted from Buckets HQ. Deleting a comment on Instagram doesn't remove a copy that was already saved, so please ask.</p></html>`;
