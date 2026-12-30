import { printTypes } from '../studio/print.mjs';
import { parseMove, quarters } from '../studio/draw.mjs';

// What a slide says, for people who listen to pictures. Follows the order you'd read the slide in.
const one = v => String(v ?? '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim(), end = t => t && (/[.!?:]["”]?$/.test(t) ? t : `${t}.`);
const join = (...a) => a.flat().map(one).filter(Boolean).map(end).join(' '), label = (l, v) => one(v) && `${l} ${one(v)}`;
const rows = s => (s.rows || []).map(r => r.map(one).filter(Boolean).join(': '));
const READ = {
  matchup: s => join(s.headline, label(s.left, s.leftName), label(s.right, s.rightName), s.body),
  posterCover: s => join(s.tag, s.headline),
  dispatch: s => join(s.tag, s.headline, s.body),
  ticket: s => join(s.tag, [s.number, s.label].map(one).filter(Boolean).join(' '), s.body),
  slip: s => join(label('To', s.to), label('From', s.from), label('Message:', s.message), s.checks?.length && `Ticked: ${s.checks.join(', ')}`, s.note),
  slipCover: s => join(s.headline, label('To', s.to), label('From', s.from), label('Message:', s.message)),
  lcd: s => join(s.display, s.number, s.player, s.context, s.punch), lcdCover: s => join(s.display, s.headline),
  pad: s => join(s.headline, s.lines, s.answer, s.body), newsCover: s => join('The 411', s.date, s.headline, s.lines),
  strikeCover: s => join(label('Crossed out:', s.big), s.answer, s.headline), listingCover: s => join(s.date, [s.name, s.line].map(one).filter(Boolean).join(', '), s.headline),
  lineup: s => join(...['left', 'right'].map((k, i) => `${one(s[k])}: ${(s.rows || []).map(r => one(r[i])).filter(Boolean).join(', ')}`), s.body),
  list: s => join(s.tag, s.headline, rows(s)), stat: s => join([s.number, s.label].map(one).filter(Boolean).join(' '), s.body), quote: s => join(label('Quote:', s.quote), s.name, s.body),
  adCover: s => join(s.category, s.headline, s.line, label('Phone:', s.phone)), pageCover: s => join([s.date, s.year].map(one).filter(Boolean).join(', '), s.headline), collectCover: s => join(label('Collect call from', s.year), s.name, s.headline),
  featureCover: s => join(s.big, s.series, s.headline), clip: s => join(s.headline, s.caption),
};
// The kinds every look can draw. Diagrams say in words what they show.
Object.assign(READ, {
  cover: s => join(s.big, s.tag, s.headline), finale: s => join(s.headline, s.body), story: READ.dispatch, number: READ.ticket, versus: READ.matchup, words: READ.quote, ranking: s => join(s.tag, s.headline, rows(s), s.body), timeline: s => join(s.tag, s.headline, rows(s), s.body),
  heights: s => join(s.tag, s.headline, rows(s), s.body), shot: s => join(s.tag, s.headline, one(s.feet) && `Court diagram, ${one(s.feet)} feet from the rim`, s.body),
  tally: s => join(s.tag, s.headline, one(s.of) && `${one(s.made)} of ${one(s.of)}`, s.body), quarters: s => join(s.tag, s.headline, (s.rows || []).map(r => `${one(r[0])} by quarter: ${quarters(r).join(', ')}. Total ${quarters(r).reduce((a, b) => a + b, 0)}`), s.body),
  play: s => join(s.tag, s.headline, (s.rows || []).map((r, i) => { const m = parseMove(...r); return m ? `Step ${i + 1}: ${m.move} from ${m.from} to ${m.to}` : ''; }), s.body),
});
for (const [type, { base }] of Object.entries(printTypes)) READ[type] = READ[base];
export const altOf = s => { const custom = one(s?.alt); const t = custom || (READ[s.type] || (x => join(x.headline, x.note, x.body)))(s); return t.length > 1000 ? `${t.slice(0, 996).replace(/\s+\S*$/, '')}...` : t; };
