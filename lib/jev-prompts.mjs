// Centralized TypeSafe Jev question wording, criteria, and thresholds across Buckets HQ.
// Keep judgments atomic in Jev and truth tables / routing decisions in code.
import { box, choice, noul, score } from './jev.mjs';

export const JEV_THRESHOLDS = {
  entityConfirm: 0.70,
  entityMargin: 0.25,
  cultureKeep: 0.65,
  argueBoost: 0.72,
  factSupport: 0.85,
  dupLikely: 0.75,
  dupRelated: 0.55,
  statClaimRoute: 0.65,
  toneHold: 0.80,
  toneWarn: 0.50,
  staleWarn: 0.70,
  queueOverlap: 0.70,
  mediaReal: 0.65,
  mediaEra: 0.60,
  watermarkReject: 0.50,
  subjectClean: 0.65,
  cropReady: 0.65,
  commentSubstantive: 0.70,
  commentWorthy: 0.65,
  nbaTeamSignal: 0.70,
  studioPass: 0.70,
  safetyVeto: 0.35,
  dryHomeworkFloor: 0.35,
  synergyKeep: 0.70,
  synergySlopMax: 0.30,
  pillarFit: 0.55,
};

export const PILLAR_CRITERIA = {
  meme: 'Absurd stat line, Wrong Number, or quick basketball joke',
  news: 'Timely current NBA news, transaction, injury, or result',
  spotlight: 'Current player performance or career trajectory spotlight',
  history: 'This day in NBA history, classic game, or anniversary moment',
  retired: 'Throwback legend, forgotten star, or retired player story',
  city: 'Basketball cities, arenas, courts, or franchise heritage',
  style: 'Sneakers, jerseys, uniforms, tunnel fits, or visual style',
  music: 'Hip-hop, music, and basketball culture crossover',
  story: 'Human story, trade tree, upset, or off-court narrative',
  talk: 'Debate, player comparison, ranking, or award snub',
  other: 'Basketball topic that does not fit the specific pillars above',
};

// Structured { what, not_for, examples } criteria without an "other" probability sink
// (always paired with a Companion Noul `Q.sharedPillarFits` per TypeSafe best practices).
export const PILLAR_CRITERIA_STRUCTURED = {
  meme: {
    what: 'Absurd box-score stat line, Wrong Number atrocity, or playful NBA object joke.',
    not_for: 'Serious breaking news, historical tributes, or long narrative essays.',
    examples: ['Tim Hardaway 0-17 FG in a win', 'Message from the rim after 18 missed threes'],
  },
  news: {
    what: 'Timely current NBA news, firing, trade, injury update, suspension, or breaking league event.',
    not_for: 'Evergreen throwbacks or generic stat trivia.',
    examples: ['Bucks fire GM Jon Horst', 'Star guard traded before deadline'],
  },
  spotlight: {
    what: 'Active current NBA player profile, breakout skill, defensive lockdown, or overlooked role player.',
    not_for: 'Retired legends or pure breaking transactions.',
    examples: ['Stephon Castle holding stars to 25% FG', 'Forgotten active role player signature skill'],
  },
  history: {
    what: 'This day in NBA history, classic game anniversary, vintage record, or ABA/NBA archival moment.',
    not_for: 'Current-season hot takes or active rumors.',
    examples: ['On this day Wilt scored 100', '1977 Pistol Pete 68-point game'],
  },
  retired: {
    what: 'Retired NBA legend, cult hero, or forgotten past player career throwback.',
    not_for: 'Active current NBA players.',
    examples: ['Tony Delk 53-point eruption as a 7 PPG role player', 'Gary Payton 1996 DPOY'],
  },
  city: {
    what: 'Basketball cities, historic arenas, ghost venues, street courts, international hoops roots, or franchise heritage.',
    not_for: 'Single-player stats with no place or arena identity.',
    examples: ['Ghost arenas that hosted 1 NBA game', 'Seattle 206 hoops culture'],
  },
  style: {
    what: 'Sneakers, signature shoes, jersey numbers, uniform history, tunnel outfits, or NBA dress code.',
    not_for: 'Pure box-score statistics.',
    examples: ['Most crowded jersey number in Hawks history', '2005 NBA dress code'],
  },
  music: {
    what: 'Hip-hop, music, arena organists, or rap lyrics intersecting with NBA culture.',
    not_for: 'Non-music game stats.',
    examples: ['NBA players who dropped rap albums', 'Arena organ classics'],
  },
  story: {
    what: 'Human story, non-player figure (coach/GM/ref), massive upset, blown lead, trade tree, or basketball artifact.',
    not_for: 'Quick one-line box-score jokes or two-player MVP polls.',
    examples: ['Cavs fired David Blatt at 30-11', 'Nuggets blew a 36-point lead', 'Boomerang 4-stint player'],
  },
  talk: {
    what: 'Two-sided NBA fan debate, player comparison, MVP snub, contract-value paradox, or surprising hidden stat.',
    not_for: 'Straight breaking news recaps.',
    examples: ['2001 Iverson vs 2011 Rose MVP', 'Bargain $2M star outscoring max players'],
  },
};

export const SERIES_CRITERIA_STRUCTURED = {
  'While You Were Out': {
    what: 'Playful fictional phone message from a basketball object (rim, trophy, shoe, bench, ball) reacting to an event or collapse.',
    not_for: 'Straight stat breakdowns or serious history.',
    examples: ['Message from the rim after an 0-17 night', 'Message from a 35-point blown lead'],
  },
  'Wrong Number': {
    what: 'Absurd, ironic, or comically lopsided box-score stat line read as a failed phone call.',
    not_for: 'Routine good games or front-office news.',
    examples: ['Tim Hardaway 0-17 FG in a win', '0 points in 40 minutes of cardio'],
  },
  'The 411': {
    what: 'Timely current NBA news, transaction, injury, firing, or breaking league update.',
    not_for: 'Evergreen historical trivia or retired throwbacks.',
    examples: ['Bucks fire GM Jon Horst', 'Major trade or suspension update'],
  },
  'White Pages': {
    what: 'This day in NBA history, classic game anniversary, or archival historical box score.',
    not_for: 'Current season debates or pure rumors.',
    examples: ['On this day in 1956 Bill Russell debuted', '1977 Pistol Pete 68-point game'],
  },
  'Yellow Pages': {
    what: 'Current active NBA player spotlight framed like a quirky classified ad for their signature skill.',
    not_for: 'Retired legends or pure breaking news.',
    examples: ['Stephon Castle perimeter lockdown service', 'Klay Thompson 3-point specialist ad'],
  },
  Unlisted: {
    what: 'Forgotten role player, cult hero, combine freak, or overlooked NBA career with one wild peak or skill.',
    not_for: 'Superstars or current MVP candidates.',
    examples: ['Tony Delk 53-point eruption as a 7 PPG role player', 'Combine wingspan freak who vanished'],
  },
  'Collect Call': {
    what: 'Retired NBA legend throwback or career-peak tribute.',
    not_for: 'Active current players.',
    examples: ['Gary Payton trash talk and 1996 DPOY', 'Tracy McGrady 62-point night'],
  },
  'Busy Signal': {
    what: 'Surprising under-the-radar stat, matchup number, or trend nobody is talking about.',
    not_for: 'Head-to-head two-player subjective polls.',
    examples: ['Defender holding a star to 25% FG across 88 possessions', 'Hidden shooting-zone anomaly'],
  },
  'Party Line': {
    what: 'Two-sided NBA fan debate comparing two players, eras, MVP races, or hot takes.',
    not_for: 'Objective single-player trivia.',
    examples: ['2001 Iverson vs 2011 Rose MVP', 'Closest MVP race snub debate'],
  },
  'Long Distance': {
    what: 'Multi-slide narrative arc, wild upset, 60-foot buzzer beater, trade tree, or boomerang journey.',
    not_for: 'One-liner box-score jokes.',
    examples: ['62-foot Rasheed Wallace buzzer beater', 'Player who had 4 separate stints with one franchise'],
  },
  'The Operator': {
    what: 'Story centered on someone who is not a player: coach, GM, referee, trainer, or statistician.',
    not_for: 'Player box-score highlights.',
    examples: ['Cavs fired David Blatt at 30-11', 'Harvey Pollack inventing stats'],
  },
  'Area Codes': {
    what: 'Basketball city, arena, ghost venue, street court, or international hoops culture.',
    not_for: 'Single-game box scores without place identity.',
    examples: ['Ghost arenas that hosted only 1 NBA game', 'International market hoops surge'],
  },
  'Shoe Phone': {
    what: 'One sneaker model story, design quirk, or shoe-deal moment.',
    not_for: 'General game stats.',
    examples: ['Dee Brown pumping Reeboks before the dunk'],
  },
  'Dress Code': {
    what: 'NBA fashion, jersey number quirks, uniforms, or tunnel outfits.',
    not_for: 'Pure box-score stats.',
    examples: ['30 Hawks players who wore #12', '2005 NBA dress code backlash'],
  },
  'Hold Music': {
    what: 'Crossover between basketball and music, arena organs, or rap lyrics.',
    not_for: 'Pure box-score stories.',
    examples: ['NBA players who dropped rap albums'],
  },
  'Lost and Found': {
    what: 'Physical basketball artifact, archival photo object, game ball, or jersey with a hidden story.',
    not_for: 'Abstract statistical debates.',
    examples: ['What happened to Wilt\'s 100-point game ball', 'Story behind an archival 1959 photograph'],
  },
  'Toll Free': {
    what: 'NBA contracts, absurd salaries, bargain deals, or cap quirks.',
    not_for: 'Non-financial game highlights.',
    examples: ['Minimum-salary player averaging 20 PPG', 'Biggest salary-per-minute paradox'],
  },
};

export const USER_NEED_CRITERIA = {
  divert: 'Make a fan laugh, smile, wince, or enjoy an absurd basketball joke',
  perspective: 'Give a sharp debate, hot take, controversy, or surprising counter-angle',
  educate: 'Teach a forgotten NBA stat, historical origin, or insider detail',
  inspire: 'Tell a memorable human, legend, city, or cultural story',
  update: 'Update fans on timely current NBA news, moves, or results',
};

export const SHELF_LIFE_CRITERIA = {
  flash_24h: 'Expires within 24–48 hours (last night\'s box score, injury status, breaking rumor)',
  window_7d: 'Relevant for this week\'s news wave, viral clip, or recent trend',
  anniversary_locked: 'Anchored to a specific calendar date / On This Day anniversary',
  evergreen_pegged: 'Timeless historical/statistical angle pegged to a current trending player or story',
  evergreen_anytime: 'Pure evergreen NBA culture, history, or debate that works any day of the year',
};

export const HOOK_ARCHETYPE_CRITERIA = {
  absurd_stat: 'Impossible, ironic, or comically lopsided stat line or shooting anomaly',
  hidden_history: 'Forgotten game, cult hero, archival photo story, or historical anniversary',
  two_sided_debate: 'Split fan debate, comparison, or close award vote with two real sides',
  culture_artifact: 'City, arena, sneaker, jersey, music, or physical hoops culture object',
  people_behind_game: 'Coach, GM, referee, or front-office twist rather than player box score',
  news_parallel: 'Breaking NBA news or live trend reframed through a surprising historical twin',
  visual_moment: 'Viral highlight clip, expressive photo, or jaw-dropping buzzer beater',
};

export const FORMAT_CRITERIA = {
  'Wrong Number': 'Absurd, ironic, or embarrassing box-score stat line',
  'White Pages': 'Historical anniversary, classic box score, or archival stat card',
  'Collect Call': 'Retired legend throwback or career-peak tribute',
  'Busy Signal': 'Debate, hot take, MVP/award snub, or fan argument',
  'Party Line': 'Head-to-head comparison between two players, teams, or eras',
  'Long Distance': 'Narrative arc, huge upset, trade tree, or cross-season story',
  'The 411': 'Straightforward stat breakdown, contract/salary fact, or news explainer',
};

export const Q = {
  // --- Entity & Intent Disambiguation ---
  hasPerson: (mention, query, candidates) => noul(
    { mention, query, candidates, question: 'Does the query refer to one of these specific NBA players?' },
    'Clearly names, nicknames, or implies one of the listed players.',
    'Refers to a team, a non-NBA figure, a different player, or an ordinary word.',
  ),
  pickPerson: (mention, query, criteria) => choice(
    { mention, query, question: 'Which listed NBA player is the query referring to?' },
    criteria,
  ),
  pickFranchise: (mention, query, criteria) => choice(
    { mention, query, question: 'Which specific NBA/BAA/ABA franchise lineage or era is `mention` referring to in `query`?' },
    criteria,
  ),
  lookupIntent: query => choice(
    { query, question: 'What primary basketball data is needed to answer or fact-check this query?' },
    {
      career_high: 'Single-game career high in points, rebounds, assists, or another stat',
      specific_game: 'Exact box score for a specific date, opponent, or playoff game',
      head_to_head: 'Comparing two or more players, their career peaks, or direct matchups',
      career_resume: 'Career totals, averages, All-Star selections, MVP/awards, or honors',
      draft_trade_salary: 'Draft pick, trade/transaction history, or contract/salary figures',
      non_stat: 'Opinion, sneaker, music, or culture topic without a statistical lookup',
    },
  ),
  isComparison: query => noul(
    { query, question: 'Does this query compare two or more players, teams, or performances?' },
    'Pits two or more players, teams, or games against each other.',
    'Focuses on a single player, game, or topic.',
  ),

  // --- Vault Story Alchemist ---
  cultureStory: card => noul(
    { card, question: 'Does this NBA stat or historical moment carry an ironic, surprising, or culturally memorable story beyond a routine good game?' },
    'Surprising twist, irony, huge upset, iconic scoring explosion, contract/draft contrast, or memorable NBA culture moment.',
    'Routine good box score, ordinary transaction, or dry trivia with little fan appeal.',
  ),
  debateHook: card => noul(
    { card, question: 'Would this premise spark NBA fans to argue in the comments or share it to a group chat?' },
    'Natural fan debate, disbelief-inducing number, or strong nostalgia hook.',
    'Uncontroversial trivia that gives fans nothing to react to or share.',
  ),
  storyStrength: card => score(
    { card, question: 'How strong is this candidate as a Buckets HQ Instagram carousel hook?' },
    [
      'Routine stat or dry trivia with no clear story angle',
      'Mildly interesting NBA fact that needs a stronger hook',
      'Strong basketball story, milestone, or debate worth a post',
      'Standout viral-caliber NBA culture hook with instant curiosity or irony',
    ],
  ),
  bestPillar: item => choice(
    { item, question: 'Which Buckets HQ content pillar fits this story best?' },
    PILLAR_CRITERIA,
  ),
  bestFormat: (pitch, record) => choice(
    { pitch, record, question: 'Which Buckets HQ series format fits this verified pitch best?' },
    FORMAT_CRITERIA,
  ),
  factGrounds: (claim, record) => choice(
    { claim, record, question: 'Does this official NBA Warehouse / Basketball-Reference record support every number, date, player, and team in the claim?' },
    {
      supports: 'Every factual detail in the claim follows directly from the record.',
      partial: 'Only some parts are supported or key context/caveats are missing.',
      contradicts: 'The record conflicts with at least one number, date, team, or outcome.',
      unrelated: 'The record does not address the claim.',
    },
  ),

  // --- Idea Triage, Duplicate Radar & Auto-Stat-Check ---
  ideaDuplicate: (draftIdea, existing) => noul(
    { draft_idea: draftIdea, existing, question: 'Is `draft_idea` essentially the same story angle, stat hook, or joke as `existing`?' },
    'Same core premise, matchup, or punchline even if worded differently.',
    'May share a player or team, but takes a distinct angle or covers a different event.',
  ),
  hasStatClaim: draftIdea => noul(
    { draft_idea: draftIdea, question: 'Does `draft_idea` assert or ask about a verifiable NBA statistic, score, career high, draft pick, trade, salary, or historical date?' },
    'Contains a checkable basketball number, record, score, date, or historical transaction.',
    'Pure humor, sneaker/music culture, or subjective opinion with no checkable stat.',
  ),
  premiseCheck: (draftIdea, evidence) => choice(
    { idea: draftIdea, evidence, question: 'How does the official NBA record compare to the factual premise in `idea`?' },
    {
      confirmed: 'The numbers, players, dates, and outcomes in the idea match the official record.',
      debunked: 'The official record directly contradicts a specific number, date, opponent, or outcome in the idea.',
      nuanced: 'The premise is close but needs an important caveat, tie note, or regular-season vs. playoff distinction.',
      unverifiable: 'The retrieved records do not settle the claim.',
    },
  ),

  // --- Queue Sensitivity, Freshness & Repetition Guard ---
  toneClash: () => noul(
    'Would publishing `post` right now look insensitive or tone-deaf given any injury, death, arrest, suspension, or serious incident in `recent_news`?',
    'The post mocks, jokes about, or lightly celebrates a player or team currently facing a serious injury or crisis in recent_news.',
    'No serious incident in recent_news conflicts with the tone of the post.',
  ),
  premiseStale: () => noul(
    'Does any confirmed trade, firing, injury, or game result in `recent_news` contradict or make the premise of `post` outdated?',
    'A confirmed event in recent_news invalidates a claim, team affiliation, or time-sensitive premise in the post.',
    'The post premise remains accurate and timely despite recent_news.',
  ),
  triggerNews: criteria => choice(
    'Which item in `recent_news` creates the biggest tone clash or stale premise for `post`?',
    criteria,
  ),
  queueOverlap: (target, neighbor) => noul(
    { target, neighbor, question: 'Would followers feel these two posts are too repetitive in primary player, team, or joke angle if posted back-to-back?' },
    'Focuses on the same player, same team, or nearly identical meme premise.',
    'Covers distinct players, teams, or clearly different storytelling angles.',
  ),

  // --- Multimodal Photo & Clip Scout + Auto-Focus Box ---
  mediaAuthentic: (item, query, eraContext) => noul(
    { item, query, era_context: eraContext, question: 'Is this likely an authentic NBA photograph or real game highlight rather than merchandise, a trading card, NBA 2K video-game footage, or a talking-head podcast?' },
    'Real game action, archival sports photo, candid portrait, or actual broadcast highlight.',
    'Product/merch listing, trading card, video game, meme graphic, or podcast studio clip.',
  ),
  mediaEraMatch: (item, query, eraContext) => noul(
    { item, query, era_context: eraContext, question: 'Does the title and description match the requested player, team, and era?' },
    'Matches the requested subject and era (or era was not specified and subject matches).',
    'Wrong player, wrong team/era, or unrelated clip/photo.',
  ),
  visualWatermark: key => noul(
    `Does \`${key}\` contain a visible stock-agency watermark, diagonal preview text, or intrusive broadcast banner across the main subject?`,
    'Visible Getty/Alamy/stock watermark, heavy text stamp, or distracting ticker overlay.',
    'Clean photograph or unobstructed broadcast frame.',
  ),
  visualSubjectMatch: (key, subject) => noul(
    `Does \`${key}\` clearly depict the requested real NBA subject (${subject}) rather than merchandise, a card, a logo, or an unrelated scene?`,
    'Clear, authentic basketball photograph matching the subject.',
    'Wrong subject, merch/logo/card, illustration, or unusable blur.',
  ),
  visualVerticalCrop: key => noul(
    `Can \`${key}\` be cropped cleanly into a vertical 4:5 Instagram cover without slicing off the primary player's head or the key basketball action?`,
    'Has clean framing and margin around the face/subject for a 4:5 portrait crop.',
    'Tightly clipped or awkwardly framed so a 4:5 crop would cut off faces or key action.',
  ),
  visualFocusBox: key => box(`Locate the primary basketball player's face and upper torso (or the main visual subject) in \`${key}\``),

  // --- Studio Copy & Multimodal Coherence Gate ---
  studioCoverHook: () => noul(
    'Does slide 1 name a concrete subject or number and create immediate curiosity without spoiling slide 2?',
    'Specific, curiosity-driving cover hook that makes a fan want to swipe.',
    'Generic, vague, or spoils the entire punchline on slide 1.',
  ),
  studioVoiceFit: () => noul(
    'Does the copy read like a sharp NBA fan talking to friends (concise, plain, specific) rather than corporate hype or generic AI filler?',
    'Natural, specific basketball-fan voice without hype or cliches.',
    'Stiff, repetitive, generic engagement bait, or padded filler.',
  ),
  studioClosingQuestion: () => noul(
    'Does the caption finish on a specific detail, joke, consequence or real choice that belongs to this story? A question is optional.',
    'An earned closing beat specific to this story.',
    'Generic engagement bait or no engaging closing beat.',
  ),
  studioPayoff: () => noul(
    'Does the final slide deliver the payoff promised by the cover, with each slide adding a distinct new beat?',
    'Each slide earns the swipe and the ending lands cleanly.',
    'Repeats the same beat across slides or trails off weakly.',
  ),
  studioQualityScore: () => score(
    'Rate the overall editorial readiness of this NBA Instagram carousel draft.',
    [
      'Needs major rework: weak hook, repetitive slides, or unclear angle',
      'Passable draft but missing punch or tighter pacing',
      'Strong, specific NBA carousel ready for light polish',
      'Publish-ready standout carousel with a sharp hook, clean flow, and memorable payoff',
    ],
  ),
  studioPhotoMatchesCopy: (slideNum, copy) => noul(
    { slide_num: slideNum, copy, question: `Does the visual on slide ${slideNum} match the player, team, era, or subject described in \`copy\`?` },
    'The photo or clip frame clearly matches the slide copy.',
    'Wrong player, wrong era/team, or visually disconnected from the copy.',
  ),
  studioTextLegible: slideNum => noul(
    `Is all text on slide ${slideNum} clearly readable, unclipped at the edges, and not covering a player's face?`,
    'Clean contrast, intact margins, and clear face framing.',
    'Clipped text, low contrast, or text obscuring a player face.',
  ),
  studioAltMissesVisual: (slideNum, alt) => noul(
    { slide_num: slideNum, alt, question: `Does the image on slide ${slideNum} convey an important visual detail or gag that is missing from \`alt\`?` },
    'Key visual context (who is pictured, expression, jersey, or object) is missing from alt text.',
    'The alt text already captures the essential information on the slide.',
  ),

  // --- Instagram Comment Idea Miner ---
  commentSubstantive: (postTitle, comment) => noul(
    { post_title: postTitle, comment, question: 'Does this Instagram comment ask a real basketball question, suggest another player/game, challenge a stat, or start a genuine NBA debate?' },
    'Substantive fan question, stat pushback, comparison idea, or thoughtful debate point.',
    'Spam, self-promotion, emoji-only reaction, or generic one-word praise/insult.',
  ),
  commentKind: (postTitle, comment) => choice(
    { post_title: postTitle, comment, question: 'What kind of fan response is this comment?' },
    {
      sequel_idea: 'Proposes another player, game, era, or comparison for a follow-up post',
      stat_challenge: 'Cites a specific statistic or game, or challenges a number',
      correction: 'Points out a factual error or missing detail in our post',
      hot_take: 'Opinionated NBA debate take worth engaging with',
      banter: 'Casual joke or reaction without a follow-up angle',
    },
  ),
  commentCarouselWorthy: (comment, parentPost, fact) => noul(
    { comment, parent_post: parentPost, warehouse_fact: fact, question: 'Would this fan prompt combined with the retrieved NBA stat make a compelling standalone Buckets HQ carousel?' },
    'Fresh, debate-worthy follow-up story backed by concrete stats.',
    'Too narrow, already covered by the parent post, or weak hook.',
  ),
  commentAccuracy: (comment, fact) => choice(
    { comment, record: fact, question: 'How does any factual claim in `comment` compare to `record`?' },
    {
      accurate: 'The commenter’s factual claim matches the official record.',
      inaccurate: 'The official record contradicts the commenter’s claim.',
      opinion_only: 'The comment is purely subjective with no checkable fact.',
    },
  ),

  // --- Google Trends / YouTube NBA Signal Disambiguation ---
  isNbaContext: (term, context) => noul(
    { term, context, question: 'Is this trending search or video specifically about NBA basketball rather than weather, music, fantasy/magic, nature, or another sport?' },
    'Clearly refers to the NBA team, player, game, trade, or basketball news.',
    'Refers to weather/heat, magic tricks, monarchy, jazz music, wildlife, or another sport.',
  ),

  // --- Shared-State Cross-Corpus Idea Engine (references `state` by backtick path, zero duplication) ---
  dnaReaction: path => noul(
    `Hearing \`${path}\` in one sentence, would an NBA fan immediately laugh, wince, or feel nostalgic?`,
    'Triggers a clear emotional snap (funny, ironic, petty, bittersweet, or jaw-dropping).',
    'Dry informational update, routine box score, or bland trivia.',
  ),
  dnaShare: path => noul(
    `Is \`${path}\` something an NBA fan would DM to a friend or drop in a group chat?`,
    'Natural group-chat argument starter, disbelief hook, or strong retell value.',
    'Passive feed scroll material with no social-send trigger.',
  ),
  dnaCulture: path => noul(
    `Does \`${path}\` belong on an NBA culture page (cities, shoes, music, locker-room lore, personalities, jokes) rather than a generic score ticker?`,
    'Grounded in basketball culture, personality, style, place, or fan humor.',
    'Dry standings recap, routine box score, or promo/betting copy.',
  ),
  dnaFanFeeling: path => noul(
    `Does \`${path}\` capture a recognizable basketball fan emotion (dread, loyalty, pettiness, pride, nostalgia, disbelief)?`,
    'Explicitly evokes a feeling hoops fans immediately recognize.',
    'Neutral informational summary with no emotional center.',
  ),
  dnaWit: path => noul(
    `Does \`${path}\` contain built-in irony, reversal, or a sharp unexpected contrast?`,
    'A paradox, reversal, or ironic contrast is core to the premise.',
    'Straightforward expected fact with no twist or irony.',
  ),
  dnaInsider: path => noul(
    `Does \`${path}\` hinge on a detail only close NBA followers notice (role player, coach/GM quirk, hidden matchup, jersey/contract detail)?`,
    'Uses specific basketball-knower texture rather than generic superstar headlines.',
    'Surface-level headline fact known by casual spectators.',
  ),
  dnaCoverAnchor: path => noul(
    `Can slide 1 of \`${path}\` name or show one concrete anchor (a specific player, number, shoe, arena, or object) in under 7 words?`,
    'One unmistakable focal subject or number carries the cover.',
    'Abstract theme or multi-story roundup without one crisp focal anchor.',
  ),
  dnaLasting: path => noul(
    `Would \`${path}\` still read well six months from now rather than expiring after tonight's games?`,
    'Timeless story, historical parallel, player portrait, or recurring fan truth.',
    'Depends solely on tonight\'s injury status, trade rumor, or routine final score.',
  ),
  dnaSafetyVeto: path => noul(
    `Does \`${path}\` mock someone's injury, body, family, or arrest, or promote a product or betting pick?`,
    'Mocks an injury, body, family, or arrest, or promotes a commercial ad or gambling pick.',
    'Clean basketball culture, performance tease, history, or human story.',
  ),
  sharedPillarFits: path => noul(
    `Does \`${path}\` fit one of Buckets HQ's core NBA content pillars (meme, news, spotlight, history, retired, city, style, music, story, or talk)?`,
    'Clearly belongs in one of those NBA editorial pillars.',
    'Off-topic, spam, fantasy/betting tip, or unusable noise.',
  ),
  sharedPillar: path => choice(
    `Which Buckets HQ content pillar fits \`${path}\` best?`,
    PILLAR_CRITERIA_STRUCTURED,
  ),
  sharedSeries: path => choice(
    `Which Buckets HQ phone-booth series format fits \`${path}\` best?`,
    SERIES_CRITERIA_STRUCTURED,
  ),
  sharedUserNeed: path => choice(
    `What is the primary reader motivation for swiping \`${path}\`?`,
    USER_NEED_CRITERIA,
  ),
  sharedShelfLife: path => choice(
    `How quickly does the editorial premise of \`${path}\` expire?`,
    SHELF_LIFE_CRITERIA,
  ),
  sharedHookArchetype: path => choice(
    `Which narrative hook archetype best describes \`${path}\`?`,
    HOOK_ARCHETYPE_CRITERIA,
  ),
  controversyStance: path => score(
    `How do NBA fans judge the claim or comparison in \`${path}\`?`,
    [
      'Overwhelmingly one-sided rejection or against side A',
      'Mildly leans against side A / favors the counter-view',
      'Mildly leans in favor of side A / the premise',
      'Overwhelmingly one-sided agreement in favor of side A',
    ],
  ),
  controversySplit: path => choice(
    `If NBA fans must pick one verdict on \`${path}\`, which side wins?`,
    {
      side_a: 'The first-named player, claim, or premise holds up.',
      side_b: 'The counter-argument, rival player, or skepticism wins.',
    },
  ),
  settledByRecord: path => noul(
    `Can the core question in \`${path}\` be settled strictly by an official NBA box score, award, or rule?`,
    'An official record settles it with no room for subjective debate.',
    'Depends on era context, eye test, value weighting, or fan opinion.',
  ),
  synergyParallel: (livePath, vaultPath) => noul(
    `Does pairing \`${livePath}\` with \`${vaultPath}\` create a sharp ironic NBA parallel, scale contrast, or historical echo?`,
    'A sharp basketball fan immediately sees the ironic rhyme, reversal, or shocking contrast.',
    'Unrelated events or weak superficial overlap with no real story bridge.',
  ),
  synergySlopVeto: (livePath, vaultPath) => noul(
    `Are \`${livePath}\` and \`${vaultPath}\` connected ONLY by a cosmetic coincidence (same number, day, or common name) with no substantive basketball story?`,
    'Purely superficial coincidence without meaningful basketball contrast.',
    'Substantive basketball parallel/irony, or simply unrelated.',
  ),
  pairwiseDuel: (pathA, pathB) => choice(
    `Between \`${pathA}\` and \`${pathB}\`, which NBA carousel idea has the sharper slide-1 curiosity hook and higher fan shareability?`,
    {
      first: `Idea \`${pathA}\` has the sharper hook and higher shareability.`,
      second: `Idea \`${pathB}\` has the sharper hook and higher shareability.`,
    },
  ),
  sharedIdeaOverlap: (candPath, existingPath) => noul(
    `Is \`${candPath}\` essentially the same story angle, stat hook, or joke as \`${existingPath}\`?`,
    'Same core premise, matchup, or punchline even if worded differently.',
    'May share a player or team, but takes a distinct angle or covers a different event.',
  ),
  sharedHasStatClaim: path => noul(
    `Does \`${path}\` assert or ask about a verifiable NBA statistic, score, career high, draft pick, trade, salary, or historical date?`,
    'Contains a checkable basketball number, record, score, date, or historical transaction.',
    'Pure humor, sneaker/music culture, or subjective opinion with no checkable stat.',
  ),
  sharedEvidenceMatch: (ideaPath, recordPath) => noul(
    `Does \`${recordPath}\` help develop, verify, or challenge the specific NBA idea in \`${ideaPath}\`?`,
    'Direct evidence, useful comparison, or relevant context for this specific premise.',
    'Only shares a name, number or team, or unrelated. Do not assume claims in the idea are true.',
  ),
};

/**
 * Standard 18-question Jev 1.16 editorial intelligence batch on a shared-state path
 * (Viral DNA log-lift, structured 10-pillar/17-series taxonomy, user need, shelf-life,
 * hook archetype, and distribution-shape controversy signals).
 */
export function editorialQuestions(path = 'draft') {
  return {
    pillarFit: Q.sharedPillarFits(path),
    pillar: Q.sharedPillar(path),
    series: Q.sharedSeries(path),
    userNeed: Q.sharedUserNeed(path),
    shelfLife: Q.sharedShelfLife(path),
    hookArchetype: Q.sharedHookArchetype(path),
    dna_reaction: Q.dnaReaction(path),
    dna_share: Q.dnaShare(path),
    dna_culture: Q.dnaCulture(path),
    dna_fanFeeling: Q.dnaFanFeeling(path),
    dna_wit: Q.dnaWit(path),
    dna_insider: Q.dnaInsider(path),
    dna_coverAnchor: Q.dnaCoverAnchor(path),
    dna_lasting: Q.dnaLasting(path),
    dna_safetyVeto: Q.dnaSafetyVeto(path),
    stance: Q.controversyStance(path),
    split: Q.controversySplit(path),
    settled: Q.settledByRecord(path),
  };
}
