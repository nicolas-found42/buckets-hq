// Retrieves compact creative lessons for a story. The public principles ship with the app;
// an optional private corpus overlay in research/corpus/app-lessons.json adds further
// evidence-backed rules when that local folder exists. Generation never requires it.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { p } from './store.mjs';
import { CREATIVE_PRINCIPLES } from '../studio/creative-principles.mjs';

const STOP = new Set('the and for his her was that with are this from have how why nba they what their about would who before after into just like when than then them there here have has had you your our out off not but all any can could should did does doing get got make made more most some such only also over under again very much many will shall may might must'.split(' '));
const words = value => [...new Set(String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])]
  .filter(w => (w.length > 2 || /^\d+$/.test(w)) && !STOP.has(w));
const clean = (value, max = 600) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const normGenre = value => value === 'throwback' ? 'history' : String(value || '').toLowerCase();
const confidenceRank = { high: 3, medium: 2, low: 1 };

function sanitize(row, source) {
  if (!row || typeof row !== 'object') return null;
  const claim = clean(row.claim || row.rule || row.statement, 500);
  const instruction = clean(row.instruction || row.do || row.rule, 500);
  if (!claim && !instruction) return null;
  const genres = Array.isArray(row.genres) ? row.genres : Array.isArray(row.applies_to?.genre) ? row.applies_to.genre
    : Array.isArray(row.applies_to) ? row.applies_to : [];
  return {
    id: clean(row.id || `${source}-${claim.slice(0, 24)}`, 80).replace(/[^\w.:-]+/g, '-'),
    area: clean(row.area || 'general', 40),
    genres: genres.map(normGenre).filter(Boolean),
    media: (Array.isArray(row.media) ? row.media : Array.isArray(row.applies_to?.kind) ? row.applies_to.kind : []).map(x => clean(x, 20)),
    claim: claim || instruction,
    instruction: instruction || claim,
    evidence: row.evidence && typeof row.evidence === 'object' ? {
      n: clean(row.evidence.n ?? row.evidence.sample, 80), effect: clean(row.evidence.effect, 160),
      comparison: clean(row.evidence.comparison, 160),
    } : null,
    confidence: ['high', 'medium', 'low'].includes(row.confidence) ? row.confidence : 'medium',
    check: clean(row.how_to_check_in_app || row.check, 240),
    source,
  };
}

/** Public rules plus optional private principles overlay. Always returns an array. */
export function loadPrinciples({ privateOnly = false, publicOnly = false } = {}) {
  const out = new Map();
  if (!privateOnly) for (const row of CREATIVE_PRINCIPLES) {
    const item = sanitize(row, 'public');
    if (item) out.set(item.id, item);
  }
  if (!publicOnly) {
    try {
      const file = p('research', 'corpus', 'app-lessons.json');
      if (existsSync(file)) {
        try {
          const data = JSON.parse(readFileSync(file, 'utf8'));
          const list = Array.isArray(data) ? data : Array.isArray(data?.principles) ? data.principles : [];
          for (const row of list) {
            const item = sanitize(row, 'app-lessons.json');
            if (!item || item.area === 'pipeline') continue;
            const key = item.id || `private:${item.claim.slice(0, 30)}`;
            if (!out.has(key)) out.set(key, { ...item, id: key });
          }
        } catch { /* A malformed local research file must never break generation. */ }
      }
    } catch { /* Private corpus is optional. */ }
  }
  return [...out.values()];
}

// Media is a requirement of the assignment. A carousel is a sequence, independent
// of whether its slides contain stills, footage or both.
const stageAreas = {
  discovery:['engagement','voice'], concept:['engagement','design','voice'],
  cover:['design','photo','video'], storyboard:['carousel','design'],
  photo:['photo','design'], video:['video'], caption:['voice'], review:['design','carousel','voice'],
};
function priorities(idea, stage, genre) {
  const mode = String(idea.mediaMode || idea.kind || 'auto').toLowerCase();
  const still = ['photo','photos','image'].includes(mode), motion = ['clips','clip','video','reel'].includes(mode);
  const count = Array.isArray(idea.slides) ? idea.slides.length : idea.slides;
  const ordered = [];
  if (stage==='storyboard' && count !== 1) ordered.push('carousel');
  if (stage==='photo' || stage==='video') ordered.push(stage);
  if (genre==='meme' && !['photo','video'].includes(stage)) ordered.push('humor');
  if (['brief','concept','storyboard','cover','review'].includes(stage)) {
    if (motion || ['mixed','include'].includes(mode)) ordered.push('video');
    if (still || mode==='mixed') ordered.push('photo');
    if (mode==='carousel' || count>1) ordered.push('carousel');
  }
  ordered.push(...stageAreas[stage] || ['voice','design','engagement']);
  const allowed = area => !(area==='photo' && motion || area==='video' && still ||
    area==='carousel' && count===1 || area==='humor' && genre && genre!=='meme');
  return {areas:[...new Set(ordered.filter(allowed))], allowed, still, motion};
}

export function principlesFor(idea = {}, { limit = 6, publicOnly = false, privateOnly = false, stage='brief' } = {}) {
  const genre = normGenre(idea.genre || idea.treatment);
  const text = words([idea.title, idea.body || idea.seed, idea.theme, idea.subject, idea.angle, idea.mechanism, idea.reaction].filter(Boolean).join(' '));
  const {areas, allowed, still, motion} = priorities(idea,stage,genre);
  const rows = loadPrinciples({ publicOnly, privateOnly })
    .filter(r => allowed(r.area) && (stage==='brief' || areas.includes(r.area)))
    .filter(row => !/calibrat|automated judg|normaliz.*engagement|rubric saturation|held.out|evaluation method|inter.rater/i.test([row.area,row.claim,row.instruction].join(' ')))
    .map(row => {
      const terms = new Set(words([row.claim,row.instruction,row.check].join(' ')));
      const hits = text.filter(w=>terms.has(w)).length;
      const fit = row.media.some(m=>still ? ['photo','image'].includes(m) : motion ? ['video','clip','reel'].includes(m) : m===idea.mediaMode);
      const score = confidenceRank[row.confidence]*.2 + (row.genres.includes(genre)?4:0) + (fit ? .8 : 0) + Math.min(3,hits)*.7;
      return {row,score};
    }).sort((a,b)=>b.score-a.score || a.row.id.localeCompare(b.row.id)).map(x=>x.row);
  const required = areas.map(area=>rows.find(row=>row.area===area)).filter(Boolean);
  return [...new Set([...required,...rows])].slice(0,Math.max(0,limit));
}

/** Plain text block for a writer prompt. Compact, one rule per line. */
export function lessonsText(idea = {}, { limit = 5, ...opts } = {}) {
  const rows = principlesFor(idea, { limit, ...opts });
  if (!rows.length) return '';
  return rows.map(row => `- ${row.claim} Do: ${row.instruction}${row.check ? ` Check: ${row.check}` : ''} (${row.confidence} confidence)`).join('\n');
}

/** Search principles by words, area, genre or confidence. Useful for the research CLI and tests. */
export function searchPrinciples(query = '', { area, genre, confidence, limit = 20, ...opts } = {}) {
  const tokens = words(query);
  const rows = loadPrinciples(opts).map(row => {
    if (area && row.area !== area) return null;
    if (genre && row.genres.length && !row.genres.includes(normGenre(genre))) return null;
    if (confidence && row.confidence !== confidence) return null;
    const hay = `${row.id} ${row.area} ${row.claim} ${row.instruction} ${row.check}`.toLowerCase();
    const hits = tokens.filter(word => hay.includes(word)).length;
    if (tokens.length && !hits) return null;
    return { row, hits };
  }).filter(Boolean).sort((a, b) => b.hits - a.hits || a.row.id.localeCompare(b.row.id)).slice(0, limit).map(x => x.row);
  return rows;
}
