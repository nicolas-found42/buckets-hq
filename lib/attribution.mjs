import { socialLead } from '../dashboard/leads.js';
// Only explicit credits count. First observed, most repeated and original are different claims.
const credits = [
  ['Associated Press', '(?:the )?Associated Press|AP'],
  ['Reuters', 'Reuters'],
  ['Shams Charania', 'Shams Charania|@ShamsCharania'],
  ['Marc Stein', 'Marc Stein|@TheSteinLine'],
  ['Chris Haynes', 'Chris Haynes|@ChrisBHaynes'],
  ['Jake Fischer', 'Jake Fischer|@JakeLFischer'],
].map(([name, pattern]) => ({ name,
  by: new RegExp('^(?:by )?(?:' + pattern + ')$', 'i'),
  text: new RegExp('(?:\\b(?:according to|reported by|per|via|reports? from) (?:ESPN[’\']s )?(?:' + pattern + ')\\b|(?:' + pattern + ') (?:first )?report(?:s|ed)?\\b|\\((?:' + pattern + ')\\))', 'i'),
}));

export function creditFor(item) {
  const text = item.title + ' ' + (item.summary || '');
  const explicit = credits.find(c => c.text.test(text)) || credits.find(c => c.by.test(item.syndicated) || c.by.test(item.byline));
  return explicit?.name || item.syndicated;
}

export function reportingSource(item) {
  if (item.credit) return item.credit;
  if (item.source?.endsWith(' on SI')) return 'On SI';
  return item.source;
}

export const written = item => !socialLead(item) && !['Video', 'Podcasts'].includes(item.section);
