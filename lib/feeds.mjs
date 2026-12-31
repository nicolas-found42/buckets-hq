import { handles } from '../dashboard/leads.js';

// A link cited by a publisher is evidence of a citation only. Never fetch the linked social post.
export function socialLink(raw) {
  let url;
  try { url = new URL(raw); } catch { return; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return;
  const host = url.hostname.replace(/^(?:www|mobile)\./, '');
  if (host === 'reddit.com') {
    const thread = url.pathname.match(/^\/r\/nba\/comments\/([a-z0-9]+)(?:\/|$)/i);
    if (thread) return { url: 'https://www.reddit.com/r/nba/comments/' + thread[1].toLowerCase() + '/', section: 'Discussion' };
  }
  if (host === 'x.com' || host === 'twitter.com') {
    const post = url.pathname.match(/^\/(\w+)\/status\/(\d{1,20})(?:\/|$)/);
    const handle = post && handles.find(h => h.toLowerCase() === post[1].toLowerCase());
    if (handle) return { url: 'https://x.com/' + handle + '/status/' + post[2], section: 'Reporters', byline: '@' + handle };
  }
}

// Team, local publication, feed. Full names also identify the English Wikipedia articles.
export const teams = [
  ['Atlanta Hawks', 'Peachtree Hoops', 'www.peachtreehoops.com/rss/index.xml'],
  ['Boston Celtics', 'CelticsBlog', 'www.celticsblog.com/rss/index.xml'],
  ['Brooklyn Nets', 'NetsDaily', 'www.netsdaily.com/rss/index.xml'],
  ['Charlotte Hornets', 'At The Hive', 'atthehive.com/feed/'],
  ['Chicago Bulls', 'Blog a Bull', 'www.blogabull.com/feed'],
  ['Cleveland Cavaliers', 'Fear The Sword', 'www.fearthesword.com/rss/index.xml'],
  ['Dallas Mavericks', 'Mavs Moneyball', 'www.mavsmoneyball.com/rss/index.xml'],
  ['Denver Nuggets', 'Denver Stiffs', 'www.denverstiffs.com/feed/'],
  ['Detroit Pistons', 'Detroit Bad Boys', 'www.detroitbadboys.com/rss/index.xml'],
  ['Golden State Warriors', 'Golden State of Mind', 'www.goldenstateofmind.com/rss/index.xml'],
  ['Houston Rockets', 'The Dream Shake', 'www.thedreamshake.com/rss/index.xml'],
  ['Indiana Pacers', 'Indy Cornrows', 'www.indycornrows.com/feed'],
  ['Los Angeles Clippers', '213 Hoops', '213hoops.com/feed/'],
  ['Los Angeles Lakers', 'Silver Screen and Roll', 'www.silverscreenandroll.com/rss/index.xml'],
  ['Memphis Grizzlies', 'Beale Street Bears', 'bealestreetbears.com/feed/'],
  ['Miami Heat', 'Hot Hot Hoops', 'hothothoops.com/feed/'],
  ['Milwaukee Bucks', 'Brew Hoop', 'www.brewhoop.com/rss/index.xml'],
  ['Minnesota Timberwolves', 'Canis Hoopus', 'www.canishoopus.com/rss/index.xml'],
  ['New Orleans Pelicans', 'Pelican Debrief', 'pelicandebrief.com/feed/'],
  ['New York Knicks', 'Posting and Toasting', 'www.postingandtoasting.com/rss/index.xml'],
  ['Oklahoma City Thunder', 'Daily Thunder', 'www.dailythunder.com/rss/'],
  ['Orlando Magic', 'Orlando Magic Daily', 'orlandomagicdaily.com/feed/'],
  ['Philadelphia 76ers', 'Liberty Ballers', 'www.libertyballers.com/rss/index.xml'],
  ['Phoenix Suns', 'Bright Side of the Sun', 'www.brightsideofthesun.com/rss/index.xml'],
  ['Portland Trail Blazers', "Blazer’s Edge", 'www.blazersedge.com/rss/index.xml'],
  ['Sacramento Kings', 'A Royal Pain', 'aroyalpain.com/feed/'],
  ['San Antonio Spurs', 'Pounding The Rock', 'www.poundingtherock.com/rss/index.xml'],
  ['Toronto Raptors', 'Raptors HQ', 'www.raptorshq.com/rss/index.xml'],
  ['Utah Jazz', 'SLC Dunk', 'www.slcdunk.com/rss/index.xml'],
  ['Washington Wizards', 'Bullets Forever', 'www.bulletsforever.com/rss/index.xml'],
];

const channels = [
  ['NBA TV', 'UCgZgm6v8ENPzFTgzLjgipRQ'],
  ['NBA on ESPN', 'UCVSSpcmZD2PwPBqb8yKQKBA'],
  ['NBA on NBC', 'UCFw3-5NBx1XJTaF0TPcK8iQ'],
  ['Chaz NBA', 'UChgDp_uE5PVqnpdV05xKOOA'],
  ['Ringer NBA', 'UCT83YP07yVuaH9J19YABhlw'],
  ['HoopsHype', 'UCgDspuaEJxeNlfaPKTHCSJA'],
  ['Club 520 Podcast', 'UCoA3lm9UTWDWK8Z1kcoWQcA'],
  ['Run It Back on FanDuel', 'UCwZo_mDI4fOIp-g18kinGBw'],
  ['Locked On NBA', 'UCZkd1SsoIdSY-8FEvvwRyEw'],
  ['Numbers On The Board', 'UCH0EbeyJ4S0_E0Focsmv8Rg'],
  ['The Deep 3', 'UCmgMQUgO5nJxM5ORoz59MXg'],
  ['Game Theory Podcast w/ Sam Vecenie', 'UCIPIrsv7JryabCokna5pY5A'],
  ['Yahoo! Sports NBA', 'UCOzyFLxqAaCzQ3VRez-s9ng'],
  ['Awful Coaching', 'UCCpzBYi-KM7EzblUEh5IRcg'],
  ['No Ceilings NBA', 'UCB2VLAKiNE1szf7EJzZF1cg'],
  ['Heat Check', 'UCmwxBk7Af9OnnloGZzp6JnQ'],

  ['NBA', 'UCWJ2lWNubArHWmf3FIHbfcQ'],
  ['Mind the Game', 'UC6L_LBqoKZXFa4WxHox5iCw'],
  ['7PM in Brooklyn', 'UCT3wF21Qx0d0HmuiCzji8Lg'],
  ['The Old Man and The Three', 'UCbPY1Efha9VPRBYW2x1M16A'],
  ["Gil’s Arena", 'UCAvjYgmwadC682OoC4Cc6TQ'],
  ['All The Smoke', 'UC2ozVs4pg2K3uFLw6-0ayCQ'],
  ['The Draymond Green Show', 'UCBNqqomXKPSWvcQDXOkRvRA'],
  ['Roommates Show', 'UC1N15bwJCPFHjEsun1epfmw'],
  ['Thinking Basketball', 'UC3HPbvB6f58X_7SMIp6OPYw'],
];

// Team channel IDs and additional local publications. Keep each franchise once in teams for trend counts.
const coverage = [
  ['Atlanta Hawks', 'UCpfcwELvR1wtcRJ0UxNXHYw', 'Soaring Down South', 'soaringdownsouth.com/feed'],
  ['Boston Celtics', 'UCMfT9dr6xC_RIWoA9hI0meQ', 'Hardwood Houdini', 'hardwoodhoudini.com/feed'],
  ['Brooklyn Nets', 'UCTenKHt0h3VjdMvRWP6Lbvw', 'New York Post Nets', 'nypost.com/tag/brooklyn-nets/feed/'],
  ['Charlotte Hornets', 'UCPhFI5lIFnSggz7HgY9UuuQ', 'Swarm and Sting', 'swarmandsting.com/feed'],
  ['Chicago Bulls', 'UCvZi1jVVZ2yq0k5kkjzmuGw', 'Pippen Ain’t Easy', 'pippenainteasy.com/feed'],
  ['Cleveland Cavaliers', 'UCOdS-I1sYkKWhtTjMUWP_TA', 'King James Gospel', 'kingjamesgospel.com/feed'],
  ['Dallas Mavericks', 'UCZywaCS_y9YOSSAC9z3dIeg', 'The Smoking Cuban', 'thesmokingcuban.com/feed'],
  ['Denver Nuggets', 'UCl8hzdP5wVlhuzNG3WCJa1w', 'Nugg Love', 'nugglove.com/feed'],
  ['Detroit Pistons', 'UCtcSBo9EzOtXHxiPhU6RN8A', 'Piston Powered', 'pistonpowered.com/feed'],
  ['Golden State Warriors', 'UCeYc_OjHs3QNxIjti2whKzg', 'Blue Man Hoop', 'bluemanhoop.com/feed'],
  ['Houston Rockets', 'UCVD7l69MVGFq_wzQvbk9HbQ', 'Space City Scoop', 'spacecityscoop.com/feed'],
  ['Indiana Pacers', 'UCUQDCnAwU-35cOo8WCzg6zA', '8 Points 9 Seconds', '8points9seconds.com/feed'],
  ['Los Angeles Clippers', 'UCoK6pw3iIVF9WAWnQd3hj-g', 'Clipperholics', 'clipperholics.com/feed'],
  ['Los Angeles Lakers', 'UC8CSt-oVqy8pUAoKSApTxQw', 'Lake Show Life', 'lakeshowlife.com/feed'],
  ['Memphis Grizzlies', 'UCCK5EpWKYrAmILfaZThCV-Q', 'Memphis Grizzlies News', 'thememphisgrizzliesnews.com/rss.xml'],
  ['Miami Heat', 'UC8bZbiKoPNRi3taABIaFeBw', 'All U Can Heat', 'allucanheat.com/feed'],
  ['Milwaukee Bucks', 'UCRZDEVva3Z8h_Q0VetTgDUA', 'Behind the Buck Pass', 'behindthebuckpass.com/feed'],
  ['Minnesota Timberwolves', 'UCXWDN5NKVFgnPt25CMh98Cg', 'Dunking with Wolves', 'dunkingwithwolves.com/feed'],
  ['New Orleans Pelicans', 'UCHvG7tf62PwI04ZRfoptRSw', 'NOLA.com Pelicans', 'www.nola.com/search/?f=rss&t=article&c=sports/pelicans&l=50&s=start_time&sd=desc'],
  ['New York Knicks', 'UC0hb8f0OXHEzDrJDUq-YVVw', 'Daily Knicks', 'dailyknicks.com/feed'],
  ['Oklahoma City Thunder', 'UCpXdQhy6kb5CTD8hKlmOL3w', 'Thunderous Intentions', 'thunderousintentions.com/feed'],
  ['Orlando Magic', 'UCxHFH-yfbhUrsWY4prPx3oQ', 'Orlando Magic News', 'theorlandomagicnews.com/rss.xml'],
  ['Philadelphia 76ers', 'UC5qJUyng_ezl0TVjVJFqtfQ', 'The Sixer Sense', 'thesixersense.com/feed'],
  ['Phoenix Suns', 'UCLxlWVVHz2a8SdCfxzVXzQw', 'Valley of the Suns', 'valleyofthesuns.com/feed'],
  ['Portland Trail Blazers', 'UCXk66yyzXo7-2M1BMqLhltQ', 'Rip City Project', 'ripcityproject.com/feed'],
  ['Sacramento Kings', 'UCSgFigczGdNMilV1K23JgUQ', 'NBC Sports Bay Area Kings', 'www.nbcsportsbayarea.com/nba/sacramento-kings/feed/'],
  ['San Antonio Spurs', 'UCEZHE-0CoHqeL1LGFa2EmQw', 'Air Alamo', 'airalamo.com/feed'],
  ['Toronto Raptors', 'UCYBFE432C2AmNRDGEXE4uVg', 'Raptors Rapture', 'raptorsrapture.com/feed'],
  ['Utah Jazz', 'UCv9iSdeI9IzWfV8yTDsMYWA', 'The J-Notes', 'thejnotes.com/feed'],
  ['Washington Wizards', 'UChvzoBPvORuNGtHTMzjUsIQ', 'Wiz of Awes', 'wizofawes.com/feed'],
];
const teamFeeds = coverage.flatMap(([team, channel, outlet, path]) => {
  const slug = team === 'Portland Trail Blazers' ? 'trailblazers' : team.split(' ').at(-1).toLowerCase();
  return [
    [team, 'Video', 'www.youtube.com/feeds/videos.xml?channel_id=' + channel, team],
    [team + ' on SI', 'Local', 'www.si.com/nba/' + slug + '/onsi/feed', team],
    [outlet, 'Local', path, team],
  ];
});

export const feeds = [
  ['No Dunks', 'Podcasts', 'www.omnycontent.com/d/playlist/e73c998e-6e60-432f-8610-ae210140c5b1/170a762b-6e4b-4cb5-a181-b36a00f64617/64cb7714-6ad9-4029-887f-b36a00f64628/podcast.rss'],
  ['Five On The Floor', 'Podcasts', 'feeds.redcircle.com/6730172e-1209-47fa-94f4-cd1bf41313f4'],
  ['On The Ball with Ric Bucher', 'Podcasts', 'feeds.acast.com/public/shows/f66edc52-c9ac-4e17-bf90-6f1121579b75'],
  ['BBC Sport Basketball', 'International', 'feeds.bbci.co.uk/sport/basketball/rss.xml'],
  ['Yahoo Sports NBA Podcast', 'Podcasts', 'feeds.simplecast.com/A9Qn_Eje'],
  ['Hardwood Knocks', 'Podcasts', 'www.spreaker.com/show/2916956/episodes/feed'],
  ['The NBA Podcast', 'Podcasts', 'www.spreaker.com/show/3240433/episodes/feed'],
  ['NBA Draft Junkies', 'Podcasts', 'feeds.simplecast.com/SFDqhBNn'],
  ['The Rose Garden Report', 'Podcasts', 'feeds.simplecast.com/lqdDu3eD'],
  ['The Athletic NBA Daily', 'Podcasts', 'feeds.acast.com/public/shows/6818c192eb737caf8cadd833'],
  ['Brian Windhorst & The Hoop Collective', 'Podcasts', 'feeds.megaphone.fm/ESP4033296397'],
  ['The Ringer NBA Show', 'Podcasts', 'feeds.megaphone.fm/the-ringer-nba-show'],
  ['The Bill Simmons Podcast', 'Podcasts', 'feeds.megaphone.fm/the-bill-simmons-podcast'],
  ['The Mismatch', 'Podcasts', 'feeds.megaphone.fm/the-jj-redick-podcast'],
  ['Thinking Basketball Podcast', 'Podcasts', 'rss.art19.com/thinking-basketball'],
  ['Dunc’d On Basketball', 'Podcasts', 'feeds.simplecast.com/JGGpY1xu'],
  ['Locked On NBA Podcast', 'Podcasts', 'rss.pdrl.fm/24ecd9/feeds.simplecast.com/XThpxTzR'],
  ['Hoops Tonight', 'Podcasts', 'rss.pdrl.fm/e1ab21/www.omnycontent.com/d/playlist/e73c998e-6e60-432f-8610-ae210140c5b1/90447913-4e20-4e90-aa1e-ae510011dd1d/9e36bb2c-2512-48e1-92f8-ae510011dd2b/podcast.rss'],
  ['Club 520 Podcast (Audio)', 'Podcasts', 'rss.pdrl.fm/15126f/www.omnycontent.com/d/playlist/e73c998e-6e60-432f-8610-ae210140c5b1/77a6df17-4a8a-4929-ac1b-b088010683dd/e3575515-668a-4eb8-8c52-b0880106843a/podcast.rss'],
  ['Road Trippin’ Show', 'Podcasts', 'feeds.megaphone.fm/BVLLC3966650812'],
  ['Numbers on the Board (Audio)', 'Podcasts', 'rss.buzzsprout.com/2638666.rss'],
  ['Bleacher Report NBA', 'National', 'feeds.bleacherreport.com/nba/articles'],
  ['Fox Sports NBA', 'National', 'api.foxsports.com/v2/content/optimized-rss?partnerKey=MB0Wehpmuj2lUhuRhQaafhBjAJqaPU244mlTDK1i&size=30&tags=fs/nba'],
  ['Yardbarker NBA', 'National', 'www.yardbarker.com/rss/sport_merged/3'],
  ['NY Post NBA', 'National', 'nypost.com/nba/feed/'],
  ['Sportscasting NBA', 'National', 'www.sportscasting.com/nba/feed/'],
  ['The Lowe Post', 'Analysis', 'zachlowe.substack.com/feed'],
  ['Basketball Intelligence', 'Analysis', 'www.basketballintelligence.net/feed'],
  ['Basketball Poetry', 'Analysis', 'www.basketballpoetry.com/feed'],
  ['Last Night In Basketball', 'Analysis', 'www.lastnightinbasketball.com/feed'],
  ['The Second Arrangement', 'Analysis', 'thesecondarrangement.substack.com/feed'],
  ['Raptors Republic', 'Analysis', 'www.raptorsrepublic.com/feed/'],
  ['EssentiallySports NBA', 'National', 'www.essentiallysports.com/category/nba/feed/'],
  ['No Ceilings', 'Draft', 'www.noceilingsnba.com/feed'],
  ['NBADraft.net', 'Draft', 'www.nbadraft.net/feed/'],
  ['Floor and Ceiling', 'Draft', 'floorandceiling.substack.com/feed'],
  ['The Stein Line', 'Insiders', 'marcstein.substack.com/feed'],
  ['TrueHoop', 'Analysis', 'www.truehoop.com/feed'],
  ['HoopsHabit', 'Analysis', 'hoopshabit.com/feed'],
  ['Fadeaway World', 'National', 'fadeawayworld.net/feed'],
  ['Ballislife', 'Culture', 'ballislife.com/feed/'],
  ['Hoops Wire', 'Insiders', 'hoopswire.com/feed/'],
  ['NBA Analysis Network', 'Analysis', 'nbaanalysis.net/feed/'],
  ['Heavy Sports NBA', 'National', 'heavy.com/sports/nba/feed/'],
  ['Draft Digest', 'Draft', 'www.si.com/nba/draft/feed'],
  ['ESPN', 'National', 'site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=50'],
  ['CBS Sports', 'National', 'www.cbssports.com/rss/headlines/nba/'],
  ['Yahoo Sports', 'National', 'sports.yahoo.com/nba/rss/'],
  ['ClutchPoints', 'National', 'clutchpoints.com/feed'],
  ['The Athletic', 'National', 'www.nytimes.com/athletic/rss/nba/'],
  ['Sporting News', 'National', 'www.sportingnews.com/us/rss/nba'],
  ['SB Nation', 'National', 'www.sbnation.com/rss/nba/index.xml'],
  ['Sportsnaut', 'National', 'sportsnaut.com/category/nba/feed/'],
  ['Hoops Rumors', 'Insiders', 'www.hoopsrumors.com/feed'],
  ['RealGM', 'Insiders', 'basketball.realgm.com/rss/wiretap/0/0.xml'],
  ['RotoWire', 'Insiders', 'www.rotowire.com/rss/news.php?sport=NBA'],
  ['Basketball Insiders', 'Insiders', 'www.basketballinsiders.com/feed/'],
  ['Sportsnet', 'International', 'www.sportsnet.ca/nba/feed/'],
  ['Eurohoops', 'International', 'www.eurohoops.net/en/nba-news/feed/'],
  ['TalkBasket', 'International', 'www.talkbasket.net/category/nba/feed'],
  ['BasketNews', 'International', 'basketnews.com/rss.xml'],
  ['Front Office Sports', 'Business', 'frontofficesports.com/tag/nba/feed/'],
  ['Sportico', 'Business', 'www.sportico.com/t/nba/feed/'],
  ['Basketball Network', 'Culture', 'www.basketballnetwork.net/.rss/full/'],
  ['Basketball Forever', 'Culture', 'basketballforever.com/feed'],
  ['BasketballNews', 'Culture', 'www.basketballnews.com/feed/'],
  ['Andscape', 'Culture', 'andscape.com/feed/'],
  ['Sneaker News', 'Culture', 'sneakernews.com/feed/'],
  ['Nice Kicks', 'Culture', 'www.nicekicks.com/feed/'],
  ['Hypebeast Footwear', 'Culture', 'hypebeast.com/footwear/feed'],
  ['Knicks Film School', 'Beat', 'knicksfilmschool.substack.com/feed', 'New York Knicks'],
  ['Lakers Nation', 'Beat', 'lakersnation.com/feed/', 'Los Angeles Lakers'],
  ['MassLive Celtics', 'Beat', 'www.masslive.com/arc/outboundfeeds/rss/category/celtics/?outputType=xml', 'Boston Celtics'],
  ['Cleveland.com Cavs', 'Beat', 'www.cleveland.com/arc/outboundfeeds/rss/category/cavs/?outputType=xml', 'Cleveland Cavaliers'],
  ['OregonLive Blazers', 'Beat', 'www.oregonlive.com/arc/outboundfeeds/rss/category/blazers/?outputType=xml', 'Portland Trail Blazers'],
  ['MLive Pistons', 'Beat', 'www.mlive.com/arc/outboundfeeds/rss/category/pistons/?outputType=xml', 'Detroit Pistons'],
  ...teams.map(([team, name, path]) => [name, 'Local', path, team]),
  ...teamFeeds,
  ...channels.map(([name, id]) => [name, 'Video', 'www.youtube.com/feeds/videos.xml?channel_id=' + id]),
].map(([source, section, path, team]) => ({ source, section, url: 'https://' + path, team }));

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—' };
export const clean = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(x[\da-f]+|\d+);/gi, (_, n) => {
    const code = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(/&(\w+);/g, (m, n) => entities[n] ?? m).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

export function storyUrl(raw, base) {
  if (typeof raw !== 'string' || !raw.trim() || raw.trim().startsWith('#')) return '';
  try {
    const url = new URL(raw.trim().replace(/>+$/, ''), base);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) if (/^(utm_.*|fbclid|gclid)$/i.test(k) ||
      (url.hostname.endsWith('.bbc.co.uk') && /^at_(medium|campaign)$/i.test(k))) url.searchParams.delete(k);
    return url.href;
  } catch { return ''; }
}

const attr = (s, name) => clean(s?.match(new RegExp('\\s' + name + '\\s*=\\s*["\']([^"\']*)["\']', 'i'))?.[1]);
function xmlBase(element, parent) {
  const value = attr(element, 'xml:base');
  return value ? storyUrl(value, parent) || parent : parent;
}
export function episodeTrack(item) {
  const transcript = item.match(/<podcast:transcript\b[^>]+>/gi)?.find(t =>
    /^(?:en(?:-\w+)?)?$/i.test(attr(t, 'language')) && /vtt|srt|subrip/i.test(attr(t, 'type')));
  return transcript && storyUrl(attr(transcript, 'url'));
}
export function parseRss(xml, source, base) {
  const feedBase = xmlBase(xml.match(/<feed\b[^>]*>/i)?.[0], base);
  const rows = [];
  for (const [item, type] of xml.matchAll(/<(item|entry)\b[^>]*>[\s\S]*?<\/\1>/gi)) {
    const tag = t => clean(item.match(new RegExp('<' + t + '\\b[^>]*>([\\s\\S]*?)</' + t + '>', 'i'))?.[1]);
    const atom = type.toLowerCase() === 'entry';
    const itemBase = xmlBase(item.slice(0, item.indexOf('>') + 1), feedBase);
    const links = item.match(/<link\b[^>]*>/gi) || [];
    const alternate = links.filter(l => !attr(l, 'rel') || attr(l, 'rel') === 'alternate')
      .map(l => storyUrl(attr(l, 'href'), xmlBase(l, itemBase))).find(Boolean);
    const guid = item.match(/<guid\b[^>]*>/i)?.[0];
    const id = tag('guid');
    const permalink = attr(guid, 'isPermaLink').toLowerCase() !== 'false' &&
      storyUrl(id, /^(?:\.{1,2})?\//.test(id) ? xmlBase(guid, itemBase) : undefined);
    const url = (!atom && storyUrl(tag('link'), itemBase)) || alternate || permalink;
    const title = tag('title');
    const when = ['pubDate', 'published', 'dc:date', 'updated'].map(t => Date.parse(tag(t))).find(Number.isFinite);
    if (!url || !title) continue;
    const description = tag('description') || tag('media:description') || tag('content:encoded') || tag('content');
    const summary = (tag('summary') || description).slice(0, 320).toWellFormed();
    const episodeDescription = /<(?:yt:videoId|podcast:transcript|itunes:duration)\b|<enclosure\b[^>]*type=["']audio\//i.test(item)
      ? (description || tag('summary')).slice(0, 6000).toWellFormed() : '';
    const views = attr(item.match(/<media:statistics\b[^>]*>/i)?.[0], 'views');
    const tags = [...item.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)].map(m => clean(m[1]));
    const byline = (tag('dc:creator') || (atom ? tag('name') : tag('author'))).slice(0, 100);
    const syndicated = !atom && tag('source').slice(0, 100);
    const publisherUrl = syndicated && storyUrl(attr(item.match(/<source\b[^>]*>/i)?.[0], 'url'));
    const track = episodeTrack(item);
    const citations = [...new Set((item.match(/https?:\/\/(?:www\.|mobile\.)?(?:(?:x|twitter)\.com\/\w+\/status\/\d+|reddit\.com\/r\/nba\/comments\/[a-z0-9]+)\b/gi) || [])
      .map(link => socialLink(link)?.url).filter(Boolean))].slice(0, 4);
    rows.push({ source, ...(citations.length && { citations }), ...(byline && !byline.includes('@') && { byline }), ...(syndicated && { syndicated }), ...(publisherUrl && { publisherUrl }), ...(track && { track }),
      ...(episodeDescription && episodeDescription !== summary && { episodeDescription }),
      title: title.slice(0, 400).toWellFormed(), summary, url, published: isNaN(when) ? null : new Date(when).toISOString(),
      tags, ...(/^\d+$/.test(views) && { views: Number(views) }) });
    if (rows.length >= 100) break;
  }
  return rows;
}

// Run fn over a list, a few at a time.
export async function pool(list, n, fn) {
  const out = new Array(list.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } }));
  return out;
}

// Bound the decoded stream even if the server omits Content-Length or compresses the body.
export async function readBody(response, limit = 8 * 1024 * 1024, podcast = false, { allowPartial = false } = {}) {
  if (!response.body) throw new Error('empty response');
  let bytes = 0, text = '', entries = 0;
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    // An RSS archive can exceed the budget. Episode lookup only consumes
    // complete <item> elements and can still use the start of a large feed.
    if (allowPartial && bytes + chunk.byteLength > limit) {
      text += decoder.decode(chunk.subarray(0, limit - bytes), { stream: true });
      break;
    }
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('response too large');
    const start = text.length;
    text += decoder.decode(chunk, { stream: true });
    // Podcast archives are newest first. Count across chunk boundaries and close the stream early.
    if (podcast) {
      entries += text.slice(Math.max(0, start - 6)).match(/<\/item>/gi)?.length || 0;
      if (entries >= 100) break;
    }
  }
  return text + decoder.decode();
}
