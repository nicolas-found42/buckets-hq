export const handles = ['ShamsCharania', 'TheSteinLine', 'ChrisBHaynes', 'JakeLFischer'];

// Shared by the dashboard, the CLI brief and the second Jev pass.
export const socialLead = item => ['Discussion', 'Reporters'].includes(item?.section);

export function sourceLabel({ source, byline, credit }) {
  const parts = [source];
  if (byline && !source?.startsWith(byline)) parts.push(byline);
  if (credit && credit !== source && !byline?.includes(credit)) parts.push('Reporting credited to ' + credit);
  return parts.filter(Boolean).join(' · ');
}

export function leadCandidate(item, now) {
  const r = item?.review, age = now - Date.parse(item?.published);
  return !socialLead(item) && age >= 0 && age <= 864e5 && item.topicBy === 'jev' && !item.speculative &&
    !['other', 'fantasy', 'previews'].includes(item.topic) &&
    r?.lead >= 0.9 && r.fit >= 0.9 && r.score >= 0.85 && r.margin >= 0.7 && r.rumor <= 0.2;
}

export const titleKey = title => title.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();

// Input is newest first. Older headlines can still identify an event when a filter hides the original.
// A lead still needs editorial verification, even when several sources report the event.
export function newsLeads(items, now = Date.now()) {
  const events = new Map(), seen = new Set();
  const candidates = items.filter(i => leadCandidate(i, now));
  for (const item of [...candidates].reverse()) {
    const key = titleKey(item.title);
    events.set(key, events.get(item.review.sameAs) || events.get(key) || item.review.sameAs || key);
  }
  return candidates.filter(item => {
    if (!(item.review.direct >= 0.8)) return false;
    const event = events.get(titleKey(item.title));
    if (!event || seen.has(event)) return false;
    seen.add(event);
    return true;
  });
}
