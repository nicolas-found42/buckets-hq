// First-party publications and named reporter accounts are separate from anonymous attention samples.
import { handles } from '../dashboard/leads.js';
import { clean, storyUrl, teams } from './feeds.mjs';

const reporters = [
  ['Mike Vorkunov', 'pgrqrtjyigyi3h4ygzkhxwkj'],
  ['Tim MacMahon', 'cyl5jbk76bbi7lqg7bipqazs'],
  ['Vince Goodwill', 'oaruzme2icn5jn2huthxhcct'],
  ['Yaron Weitzman', 'wbfhe5tgv3seo3e27kycxliq'],
  ['Kelly Iko', 'gvascdxtsbx4vmhujcsc4ff5'],
  ['Tomer Azarly', 'ukmnw6egw2cczaqeasvd4iln'],
  ['Ohm Youngmisuk', '7k62at5voxjohqent4jhzqkw'],
  ['Christian Clark', '7swvoa3abtp27hzom4q6m323'],
  ['Josh Lewenberg', '75ywphuamkbx76cq6efue5y5'],
  ['Kendra Andrews', 'zio2o2t2al3kbgmp6srpg2kz'],
  ['Fred Katz', 'xwa273u2xtoaab4lm5ybj2uy'],
  ['Howard Beck', 'rkpzrwxex34r36ypejhew7ml'],
  ['Keith Smith', 'luofuy2uw7g4vsd2vbwidtel'],
  ['Law Murray', 'paf4vetn26bu7uggsie3vyrc'],
  ['Kyle Goon', 'gclc6caoe7a7ctbshdwqn4nn'],
  ['Dan Woike', '5stdyam7khm77rky67gescz7'],
];
export function directFeeds() {
  const search = new URLSearchParams({ query: '(' + handles.map(h => 'from:' + h).join(' OR ') + ') -is:retweet -is:reply',
    'tweet.fields': 'created_at,author_id', expansions: 'author_id', 'user.fields': 'username', max_results: 50 });
  return [
    { source: 'NBA Communications', section: 'Official', url: 'https://www.nba.com/pr' },
    { source: 'NBA Injury Report', section: 'Official', url: 'https://www.nba.com/players/injury-report' },
    ...teams.map(([team]) => {
      const short = team.split(' ').at(-1).toLowerCase();
      const slug = short === '76ers' ? 'sixers' : short;
      const path = ['sixers', 'nets', 'grizzlies', 'suns'].includes(slug) ? 'category/news' :
        slug === 'raptors' ? 'news-media/recent-news' : 'news';
      return { source: team + ' newsroom', section: 'Official', team, url: 'https://www.nba.com/' + slug + '/' + path };
    }),
    ...reporters.map(([name, id]) => ({ source: name + ' on Bluesky', reporter: name, did: 'did:plc:' + id, section: 'Reporters',
      url: 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=did:plc:' + id + '&filter=posts_no_replies&limit=30' })),
    ...(process.env.REDDIT_BEARER_TOKEN ? [{ source: 'Reddit r/nba', section: 'Discussion', url: 'https://oauth.reddit.com/r/nba/new?limit=50' }] : []),
    ...(process.env.X_BEARER_TOKEN ? [{ source: 'X reporters', section: 'Reporters', url: 'https://api.x.com/2/tweets/search/recent?' + search }] : []),
  ];
}

export function officialNews(body, feed) {
  const json = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!json) return [];
  const { page, pageObject, archive, injuryReports } = JSON.parse(json).props.pageProps;
  if (feed.source === 'NBA Injury Report') {
    const report = injuryReports?.reports?.at(-1);
    if (!/^https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/Injury-Report_[\w-]+\.pdf$/.test(report?.url)) return [];
    return [{ title: 'NBA injury report · ' + injuryReports.date + ' · ' + report.label,
      url: report.url, published: injuryReports.lastUpdated, summary: 'Official league availability report (PDF).' }];
  }
  const rows = new Map();
  function collect(blocks) {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      const posts = block?.posts || block?.value?.collectionContent;
      for (const post of Array.isArray(posts) ? posts : []) {
        if (!['post', 'article'].includes(post?.type) || post.status !== 'publish' || typeof post.title !== 'string') continue;
        const url = storyUrl(post.permalink);
        if (!/^https:\/\/www\.nba\.com\/(?:[a-z0-9]+\/)?news\//.test(url)) continue;
        rows.set(url, { ...(post.author?.name && { byline: clean(post.author.name).slice(0, 100) }), title: clean(post.title), summary: clean(post.excerpt), url, published: post.date });
      }
      if (Array.isArray(block?.content)) collect(block.content);
    }
  }
  if (archive?.items) collect([{ posts: archive.items }]);
  collect(feed.team ? pageObject?.contentExpanded : page?.components);
  return [...rows.values()];
}

export function socialNews(body, feed) {
  if (feed.section === 'Discussion') {
    // Do not retain account names, comments or post bodies from the community feed.
    const posts = JSON.parse(body).data.children.flatMap(({ data: p }) => p.over_18 || p.stickied ? [] :
      [{ title: p.title, url: storyUrl(p.permalink, 'https://www.reddit.com'), published: new Date(p.created_utc * 1000).toISOString() }]);
    return posts.filter(p => /^https:\/\/www\.reddit\.com\/r\/nba\/comments\//i.test(p.url))
      .map(({ title, url, published }) => ({ title, url, published }));
  }
  const data = JSON.parse(body);
  if (feed.did) return data.feed.flatMap(({ post, reason, reply }) => {
    if (reason || reply || post?.author?.did !== feed.did || post.labels?.length || post.author.labels?.length ||
        post.record?.reply || !post.record?.text || !post.uri?.startsWith('at://' + feed.did + '/app.bsky.feed.post/')) return [];
    const id = post.uri.split('/').at(-1);
    if (!/^[a-z0-9]+$/i.test(id)) return [];
    return [{ title: post.record.text, published: post.record.createdAt, byline: feed.reporter,
      url: 'https://bsky.app/profile/' + feed.did + '/post/' + id, linked: storyUrl(post.embed?.external?.uri) }];
  });
  return (data.data || []).flatMap(post => {
    const handle = data.includes?.users?.find(u => u.id === post.author_id)?.username;
    if (!handles.some(h => h.toLowerCase() === handle?.toLowerCase()) || !/^\d+$/.test(post.id)) return [];
    return [{ title: post.text, published: post.created_at, byline: '@' + handle, url: 'https://x.com/' + handle + '/status/' + post.id }];
  });
}
