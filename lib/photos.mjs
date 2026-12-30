// Photo search across several sites at once. One site failing never stops the others.
import { lookup } from 'node:dns/promises';
import { BlockList, isIPv6 } from 'node:net';
import { createHash } from 'node:crypto';
import { getPhotoSearchItem, savePhotoSearchResults } from './db.mjs';
import { images, pagesOn } from './web.mjs';

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; photo-search/1.0)' };
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const plain = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const fold = s => plain(s).normalize('NFD').replace(/\p{M}|['’‘]/gu, '').replace(/(\d),(?=\d{3})/g, '$1').toLowerCase();
const words = s => fold(s).match(/[a-z0-9]+/g) || [];

// Words that describe the picture and not the person. Small photo sites rarely write them down, so they only affect the order.
const EXTRA = new Set(('nba basketball photo photos picture pictures image images pic game games dunk dunking dunks shot shooting jersey shoes sneakers playoffs finals allstar rookie young vintage old the a an and of in at vs with on for from '
  + 'hawks celtics nets hornets bulls cavaliers cavs mavericks mavs nuggets pistons warriors rockets pacers clippers lakers grizzlies heat bucks timberwolves wolves pelicans knicks thunder magic sixers 76ers suns blazers kings spurs raptors jazz wizards bullets supersonics sonics '
  + 'atlanta boston brooklyn charlotte chicago cleveland dallas denver detroit houston indiana memphis miami milwaukee minnesota orleans york oklahoma orlando philadelphia phoenix portland sacramento toronto utah washington seattle').split(' '));
export function keywords(q) { const all = [...new Set(words(q))], main = all.filter(w => !EXTRA.has(w) && !/^\d+$/.test(w)); return { all, main: main.length > 1 ? main : all, name: main.length ? main : all }; } // "magic johnson" keeps both words

/** Says whether a word is in the text, allowing endings and small spelling mistakes. */
export const matches = text => { const t = words(text); return w => t.some(y => y === w || w.length > 3 && y.includes(w) || w.length > 5 && y.slice(0, 5) === w.slice(0, 5)); };

// Photo agencies put watermarks on their previews. Social sites block downloads.
const SKIP = /(^|\.)(gettyimages|istockphoto|alamy|shutterstock|dreamstime|depositphotos|123rf|bigstockphoto|agefotostock|imago-images|profimedia|newscom|apimages|imagn|usatodaysportsimages|bridgemanimages|stock\.adobe|facebook|instagram|threads|tiktok|fbsbx|cdninstagram)\.[a-z.]+$/i;

const API = 'https://commons.wikimedia.org/w/api.php', INFO = { prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1600' };
let last = 0;
async function commons(params, tries = 3) {
  for (let i = 1; ; i++) {
    const gap = last + 5000 - Date.now(); last = Math.max(Date.now(), last + 5000); if (gap > 0) await wait(gap); // Commons blocks quick repeat searches for about a minute
    const r = await fetch(`${API}?${new URLSearchParams({ format: 'json', maxlag: '5', ...params })}`, { headers: UA, signal: AbortSignal.timeout(20000) });
    const d = r.ok ? await r.json() : null;
    if (d && !d.error) return d;
    if (i >= tries) throw new Error('busy');
    await wait(r.status === 429 ? 1000 * Math.min(30, +r.headers.get('retry-after') || 20) : 4000 * i);
  }
}
const shape = pg => { const i = pg.imageinfo?.[0], m = i?.extmetadata || {}; if (!i || !/^image\/(jpeg|png|webp)$/.test(i.mime)) return null;
  const licence = plain(m.LicenseShortName?.value), artist = plain(m.Artist?.value).slice(0, 80);
  return { from: 'Wikimedia Commons', name: pg.title.replace(/^File:|\.\w+$/g, ''), about: plain(m.ImageDescription?.value).slice(0, 240), image: i.thumburl || i.url, width: i.width, height: i.height, page: i.descriptionurl, free: true, licence, credit: `${artist || 'Unknown'}, ${licence}`, date: plain(m.DateTimeOriginal?.value).slice(0, 10) }; };
const pages = d => Object.values(d.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map(shape).filter(Boolean);
export const commonsFile = async title => pages(await commons({ action: 'query', titles: title, ...INFO }))[0];

async function fromCommons(q, k) {
  const search = s => commons({ action: 'query', generator: 'search', gsrsearch: `${s} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '50', ...INFO }, 1);
  let out;
  try { out = pages(await search(k.main.join(' '))); if (out.length < 4) out.push(...pages(await search((k.name.length < k.main.length ? k.name : k.main.slice(0, 2).map(w => /^[a-z]{5,}$/.test(w) ? `${w}~` : w)).join(' ')))); } // ~ allows a misspelling
  catch (e) {
    if (out?.length) return out;
    const names = (await pagesOn('commons.wikimedia.org', k.main.join(' '), 20)).pages.map(({ url: u }) => { try { return decodeURIComponent(/\/wiki\/(File:[^?#]+)/.exec(u)?.[1] || ''); } catch { return ''; } }).filter(Boolean);
    out = names.length ? pages(await commons({ action: 'query', titles: [...new Set(names)].slice(0, 50).join('|'), ...INFO }, 2)) : []; // its search is often too busy when the rest of the site is fine
  }
  return out;
}
async function fromLibrary(q, k) {
  const r = await fetch(`https://www.loc.gov/photos/?${new URLSearchParams({ q: k.main.join(' '), fo: 'json', c: '40' })}`, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error('busy');
  return ((await r.json()).results || []).filter(x => x.image_url?.length && !x.access_restricted).map(x => {
    const big = x.image_url.filter(u => /\.jpe?g/i.test(u)).at(-1) || '', [, h, w] = /#h=(\d+)&w=(\d+)/.exec(big) || [];
    return { from: 'Library of Congress', name: plain(x.title), about: plain([x.description].flat().join(' ')).slice(0, 240), image: big.replace(/#.*/, '').replace(/^\/\//, 'https://'), width: +w || 0, height: +h || 0, page: x.url, free: false, licence: '', credit: 'Library of Congress', date: String(x.date || '').slice(0, 10) };
  }).filter(x => k.main.every(w => words(`${x.name} ${x.about}`).includes(w)));
}
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const topic = q => /basketball|nba/i.test(q) ? q : `${q} NBA`;
async function fromWeb(q, k) {
  const { results } = await images(topic(q), { skip: h => SKIP.test(h) });
  const good = results.filter(x => !SKIP.test(host(x.page)) && !SKIP.test(host(x.image)) && !/flickr\.com$|wikimedia\.org$/.test(host(x.page))).map(x => ({ from: 'Web', name: plain(x.title), about: '', image: x.image, width: +x.width || 0, height: +x.height || 0, page: x.page, free: false, licence: '', credit: `via ${host(x.page)}`, date: '' }));
  // Pages also hold logos and other people's pictures. Keep a picture only if its own description names the subject, and look at its real size.
  const known = good.filter(x => x.width), had = new Set(known.map(x => x.image.replace(/\?.*/, ''))), rest = good.filter(x => !x.width && !had.has(x.image.replace(/\?.*/, '')) && k.name.some(matches(x.name))).slice(0, 40);
  return [...known, ...(await Promise.all(rest.map(async x => { const size = await measure(x.image).catch(() => null); return size && { ...x, ...size }; }))).filter(Boolean)];
}
async function fromFlickr(q) {
  const found = [...new Map((await pagesOn('flickr.com', q, 30)).pages.map(x => [/^https?:\/\/(?:www\.|m\.)?flickr\.com\/photos\/([^/]+\/\d+)/.exec(x.url)?.[1], x.title]).filter(x => x[0]))].slice(0, 45).map(([id, title]) => ({ page: `https://www.flickr.com/photos/${id}`, title }));
  return (await Promise.all(found.map(async ({ page, title }) => {
    const r = await fetch(`https://www.flickr.com/services/oembed/?${new URLSearchParams({ format: 'json', maxwidth: '2048', maxheight: '2048', url: page })}`, { headers: UA, signal: AbortSignal.timeout(10000) }).catch(() => null), d = r?.ok ? await r.json().catch(() => null) : null;
    if (d?.type !== 'photo') return null;
    const cc = /creativecommons\.org\/licenses\/([a-z-]+)\/([\d.]+)/.exec(d.license_url || ''), open = /publicdomain|commons\/usage|usa\.gov/.test(d.license_url || ''), licence = cc ? `CC ${cc[1].toUpperCase()} ${cc[2]}` : open ? 'Public domain' : '';
    return { from: 'Flickr', name: plain(d.title) || 'Untitled', about: plain(title).slice(0, 240), image: d.url, width: +d.width, height: +d.height, page, free: open || !!cc && !/nd/.test(cc[1]), licence, credit: [`${plain(d.author_name)} on Flickr`, licence].filter(Boolean).join(', '), date: '' }; // "nd" licences don't allow cropping or text on top
  }))).filter(Boolean);
}
async function fromOpenverse(q, k) {
  const r = await fetch(`https://api.openverse.org/v1/images/?${new URLSearchParams({ q: k.main.join(' '), license_type: 'commercial,modification', page_size: '25' })}`, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error('busy');
  const d = await r.json();
  return (d.results || []).filter(x => /^https:/.test(x.url || '') && !SKIP.test(host(x.url)) && !/wikimedia\.org$/.test(host(x.foreign_landing_url || ''))).map(x => {
    const lic = x.license ? (x.license === 'cc0' || x.license === 'pdm' ? 'Public domain' : `CC ${String(x.license).toUpperCase()}${x.license_version ? ' ' + x.license_version : ''}`) : '';
    const creator = plain(x.creator || x.source || 'Openverse').slice(0, 80);
    return { from: 'Openverse', name: plain(x.title) || 'Untitled', about: plain((x.tags || []).map(t => t?.name).filter(Boolean).join(' ')).slice(0, 240), image: x.url, width: +x.width || 0, height: +x.height || 0, page: x.foreign_landing_url || x.url, free: true, licence: lic, credit: [creator, lic].filter(Boolean).join(', '), date: '' };
  });
}
const SOURCES = { 'Wikimedia Commons': fromCommons, Openverse: fromOpenverse, 'Library of Congress': fromLibrary, Flickr: fromFlickr, Web: fromWeb };

// Products for sale go below real photos, unless you searched for one.
const SHOP = /\b(jerseys?|t-?shirts?|shirts?|hoodies?|cards?|holo|panini|donruss|topps|fleer|signed|autographed?|posters?|glossy|figurines?|funko|shoes|sneakers|sz|sizes?|ebay|etsy|amazon|walmart|poshmark|mercari|redbubble|products?|shop|store)\b/i;

export function rank(list, k) {
  const seen = new Set(), n = {}, forSale = k.all.some(w => SHOP.test(w));
  return list.map(x => {
    const has = matches(`${x.name} ${x.about} ${x.page}`), i = n[x.from] = (n[x.from] ?? -1) + 1, side = Math.min(x.width || 500, x.height || 500);
    const main = k.main.filter(has).length / k.main.length, all = k.all.filter(has).length / k.all.length;
    return { ...x, side, main, score: main * 3 + all * 2 + Math.max(0, 1 - i / 30) + (side >= 1000 ? .8 : side >= 600 ? .5 : 0) + (x.free ? .4 : 0) - (!forSale && (SHOP.test(x.name) || SHOP.test(x.page)) ? 1.5 : 0) - (/youtube\.com|youtu\.be/.test(x.page) ? .8 : 0) };
  }).filter(x => x.side >= 320 && x.main > 0).sort((a, b) => b.score - a.score).filter(x => { const key = x.image.replace(/\?.*/, ''); return !seen.has(key) && !seen.has(x.page + x.name) && seen.add(key) && seen.add(x.page + x.name); });
}
export async function searchPhotos(q) {
  const k = keywords(q), failed = []; if (!k.all.length) throw new Error('Type a name or a few words.');
  const late = () => new Promise((_, no) => setTimeout(() => no(new Error('too slow')), 28000).unref());
  const lists = await Promise.all(Object.entries(SOURCES).map(async ([name, f]) => { try { return await Promise.race([f(q, k), late()]); } catch (e) { failed.push(/^(busy|too slow|out of|error|FIRE)/.test(e.message) ? `${name} (${e.message})` : name); return []; } }));
  const results = rank(lists.flat(), k).map(({ side, main, score, ...x }) => ({ id: createHash('sha1').update(x.image).digest('hex').slice(0, 10), ...x }));
  savePhotoSearchResults(results);
  return { results, failed };
}
export const recentPhoto = async id => getPhotoSearchItem(id);

// The picture's address comes from a search result, so never let it reach this Mac or the home network.
const LOCAL = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) LOCAL.addSubnet(a, n, 'ipv4');
const isLocal = a => isIPv6(a) ? !/^[23]/.test(a) : LOCAL.check(a);
const kind = b => b[0] === 0xff && b[1] === 0xd8 ? '.jpg' : b.subarray(1, 4).toString() === 'PNG' ? '.png' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? '.webp' : null;
async function open(address, headers = {}, timeout = 45000) {
  let url = new URL(address);
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'https:' || url.port || hop > 5) throw new Error('That photo\'s address isn\'t safe to open.');
    if ((await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => { throw new Error('That site didn\'t answer. Pick another photo.'); })).some(a => isLocal(a.address))) throw new Error('That photo\'s address isn\'t safe to open.');
    const r = await fetch(url, { redirect: 'manual', headers: { ...UA, accept: 'image/jpeg,image/png,image/webp;q=0.9', ...headers }, signal: AbortSignal.timeout(timeout) }).catch(() => { throw new Error('That site didn\'t answer. Pick another photo.'); });
    if (r.status < 300 || r.status > 399 || !r.headers.get('location')) { if (!r.ok) throw new Error('That site doesn\'t allow downloads. Pick another photo.'); return r; }
    url = new URL(r.headers.get('location'), url);
  }
}
async function take(r, most, partly) {
  const parts = []; let size = 0; for await (const c of r.body) { parts.push(c); size += c.length; if (size > most) { if (partly) break; throw new Error('That photo is over 40 MB.'); } }
  return Buffer.concat(parts);
}
export async function download(address) {
  const data = await take(await open(address), 40e6), ext = kind(data);
  if (!ext) throw new Error('That link didn\'t give back a JPG, PNG or WEBP. Pick another photo.');
  return { data, ext };
}
/** Width and height from the first part of the file, without downloading all of it. */
export async function measure(address) { return sizeOf(await take(await open(address, { range: 'bytes=0-98303' }, 7000), 98304, true)); }
export function sizeOf(b) {
  const k = kind(b);
  if (k === '.png') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (k === '.webp') { const t = b.subarray(12, 16).toString(); return t === 'VP8X' ? { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 } : t === 'VP8 ' ? { width: b.readUInt16LE(26) & 16383, height: b.readUInt16LE(28) & 16383 } : t === 'VP8L' ? { width: (b.readUInt32LE(21) & 16383) + 1, height: (b.readUInt32LE(21) >> 14 & 16383) + 1 } : null; }
  if (k === '.jpg') for (let i = 2; i + 9 < b.length && b[i] === 0xff;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }; i += 2 + b.readUInt16BE(i + 2); }
  return null;
}
