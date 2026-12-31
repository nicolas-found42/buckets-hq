// Keep a small, display-only record. Tool transcripts include image bytes, page
// contents and diagnostic errors, none of which belong in the progress feed.
const activities = {
  research_brief: [1, 'Finding related news, rosters and history'],
  query_nba_stats: [1, 'Checking NBA Warehouse records'],
  resolve_franchise: [1, 'Checking team history'],
  get_bref_page: [1, 'Reading Basketball-Reference'],
  search_web: [1, 'Looking things up'],
  read_page: [1, 'Reading sources'],
  check_facts: [1, 'Checking the facts'],
  directions: [2, 'Comparing hooks and endings'],
  storyboard: [2, 'Planning each swipe'],
  find_photos: [3, 'Finding a photo'],
  look_at_photos: [3, 'Choosing a photo'],
  save_photo: [3, 'Saving a photo'],
  look_at_clips: [3, 'Checking the play and its timing'],
  find_clips: [3, 'Looking for a clip'],
  captions: [3, 'Reviewing captions and hashtags'],
  save_draft: [3, 'Making the slides'],
  fix_wording: [4, 'Fixing lines that need evidence'],
  verify: [4, 'Verifying the final slides and caption'],
  render: [4, 'Exporting slides'],
  review: [4, 'Looking over the slides'],
  rubric: [4, 'Grading the exported draft'],
  give_up: [0, 'Explaining why the draft could not be made'],
};
const short = value => typeof value === 'string' ? value.slice(0, 220) : '';
function domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function describe(name, args) {
  switch (name) {
    case 'read_page': return domain(args.url);
    case 'check_facts': return `${Math.min(40, args.claims?.length || 0)} claims to compare with sources`;
    case 'directions': return `${args.options?.length || 0} story ideas`;
    case 'storyboard': return `${args.slides?.length || 0} slides`;
    case 'captions': return `${args.options?.length || 0} captions · ${args.hashtags?.length || 0} hashtags`;
    case 'review': return 'Profile crop, framing, pacing and ending';
    case 'search_web':
    case 'find_photos':
    case 'find_clips': return short(args.query);
    default: return '';
  }
}

// Runs under the writing lock. Multiple simultaneous page reads can finish
// out of order, so update the matching call, never just the latest row.
export function track(note, data) {
  return async (name, args, run) => {
    if (data.usage) data.usage.stage = name;
    let id;
    const update = (next, fields = {}, outcome = {}) => note(current => {
      const detail = current.detail ||= { events: [], count: 0 };
      const now = Date.now(), events = detail.events;
      detail.updated = now;
      const previous = events.find(e => e.id === id);
      if (previous) Object.assign(previous, { end: now }, outcome);
      if (previous && name === 'read_page' && !outcome.failed) detail.reads = (detail.reads || 0) + 1;
      Object.assign(detail, fields);
      if (next) {
        const [phase, label] = activities[next] || [1, 'Researching the post'];
        id = ++detail.count;
        const pass = ['save_draft', 'fix_wording'].includes(name) ? (next === name ? data.revisions.length + 1 : detail.pass) : undefined;
        events.push({ id, phase, label, start: now, info: describe(next, args), pass });
        if (events.length > 160) events.splice(Math.max(0, events.findIndex(e => e.end)), 1);
      }
      const active = events.findLast(e => !e.end);
      const last = previous?.failed ? 'Step failed' : 'Last step';
      return { step: active?.label || last + ' · ' + (previous?.label || activities[name]?.[1] || 'Researching the post'), usage: data.usage };
    });
    await update(name);
    let content;
    try { content = await run(args, update); }
    catch (error) {
      await update(null, {}, { failed: true });
      throw error;
    }
    const fields = {}, outcome = {};
    // Only these tools return structured search results. Never store raw replies.
    if (['search_web', 'find_photos', 'find_clips', 'check_facts'].includes(name)) {
      const result = JSON.parse(content[0].text);
      if (name === 'check_facts') {
        const supported = result.filter(x => x.result === 'supports').length;
        outcome.result = `${supported} of ${result.length} supported`;
        fields.claims = result.map((x, i) => ({
          claim: short(x.claim), source: domain(x.url || args.claims[i]?.url),
          verdict: x.result.startsWith('not checked') ? 'unchecked' : x.result,
        }));
      } else outcome.result = `${(result.results || result).length} results`;
    }
    if (name === 'read_page') outcome.result = 'Page opened';
    if (name === 'research_brief') outcome.result = `${data.brief.leads.length} local leads`;
    if (name === 'look_at_clips') outcome.result = `${content.filter(c => c.type === 'image').length} frames viewed`;
    if (name === 'look_at_photos') outcome.result = `${content.filter(c => c.type === 'image').length} photos viewed`;
    if (name === 'directions') fields.plan = [];
    if (name === 'storyboard') fields.plan = data.board.slides.map(short);
    if (name === 'save_draft' && !content.some(c => c.type === 'image') || name === 'fix_wording' && !content[0].text.startsWith('{')) {
      outcome.failed = true;
      outcome.result = name === 'save_draft' ? 'Draft not saved' : 'Wording not changed';
    }
    await update(null, fields, outcome);
    return content;
  };
}
