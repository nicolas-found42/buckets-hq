# Playbook

**What this page is:** an NBA culture page. The game, the cities, the shoes, the music, the people and the jokes. Memes are one part of it. The closest reference is halfpast*noon: named series, one idea per slide, writing worth reading. We borrow the method, never the look.

**What makes it ours:** the phone booth. Every series is something you'd find in or around one.

## A normal day: four carousels

They're drafts for the queue, which posts the next one in line every two hours. The owner approves each one first.

1. **Meme.** While You Were Out (messages from objects like the rim or the trophy) or Wrong Number (box score lines read as failed calls).
2. **News.** The 411: the lead story, up to four more, and who's hurt.
3. **History, player or debate.** White Pages (this day in NBA history), Yellow Pages (a current player as an ad), Busy Signal (numbers nobody is talking about) or Party Line (one debate, both sides). The last two are the closest match to Half Past Noon's strongest series.
4. **Culture feature.** One of these:

| Series | What it is |
|---|---|
| Unlisted | A role player or forgotten pro, and the one skill that matters |
| Area Codes | A city: its court, its players, its sound |
| Shoe Phone | One sneaker's story |
| Dress Code | NBA style |
| Collect Call | A retired player, drawn at random (`node hq.mjs draw`) |
| Hold Music | Where basketball and music meet |
| Long Distance | One true story, told slide by slide |
| Lost and Found | An object and the story behind it |
| The Operator | Someone who isn't a player |

No series belongs to a weekday. The owner decided that on December 22, 2026. Take turns: `series` in the brief lists the ones that have rested longest first.

Most posts should be 2 to 4 slides; use 5 to 6 only when a reveal, timeline or comparison genuinely needs the beats, and 7 to 10 only for a culture feature or photo story where the reporting earns every slide. A one-beat idea belongs in a single image or a two-slide cover and punchline.

Extra series waiting in Ideas: Caller ID (guess the player), Toll Free (contracts).

## What a good post does

Use these checks to review a draft before export.

- One idea for the whole post, and you can say it in a sentence. Not a roundup.
- The cover names something real: a player, a number, a place, an object. It leaves one thing to find out.
- It makes a fan laugh, wince or remember. If it only informs, find the human part.
- At least one small detail that isn't in the headline: what someone said, wore, ate or got wrong.
- Take a side, or leave room for an argument.
- Write it so it still reads well in six months, even when the news is today's.
- The last slide pays off the cover. It isn't a request to follow.
- Find the best line before writing the rest, and end on it. If a slide comes after the best line, cut it or move it earlier.
- The cover works small. On the profile page it's about as wide as a thumb, so use one face or object and a few big words.
- Don't reuse a cover photo from a recent post.

Every series is numbered. Set `no` in the post file to the next number for that series.

Props for a post that is one object from start to finish: `slipCover` and `slip` (phone messages), `lcdCover` and `lcd` (a payphone screen), `padCover` and `pad` (sums on a legal pad), `lineup` (two lists side by side), `newsCover` and `adCover`. Everything else uses the slide kinds below.

## Rules for every post

- One idea per slide. The cover must make sense alone.
- Every word has to be easy to read. Words that touch a photo get a thick edge in the slide's colour (class `edge`). Every export checks this, and a slide that fails can't be approved.
- Every fact has a source in the post. If two sources disagree, use the safer wording or drop it.
- Shortening a fact can make it wrong. Before finishing, check the caption and every slide against the sources: names, dates, amounts, who paid whom, and which model of shoe.
- "Tonight", "tomorrow" and "last night" are only true on one day. Use the date or the weekday unless the post has to go out that day.
- Never put invented words in a real person's mouth. Jokes come from objects and groups.
- Joke about what happened in a game. Not about bodies, families, injuries or arrests.
- Keep the requested genre across subjects. A shoe release can be news, a split with a sponsor can be drama, and the same brand can anchor a joke, comparison, hot take or throwback. Choose a series independently. For ragebait, make the opinion provocative and keep factual claims verifiable.
- Every post needs a real photo, an attached clip or both. Any genre can use any mix. A clip can open or close the post. A request for missing footage never counts as media.
- Use real source photographs and footage. Never use AI image generation or realistic edits of real people.
- No fake news in NBACentel's style unless the slide itself says it's a joke.
- Use a different, relevant photo on every still slide, including covers, stats, jokes, quotes and endings. For each game, check the date, teams and player against the photo caption or game gallery. In a roundup, match each game separately. For a joke about a driveway hoop, show the hoop.
- Try alternate searches, team galleries and other outlets before concluding a photo does not exist. If no game photo exists, use a photo of the player clearly marked “Archive”. Only omit a photo when none exists for the game, player or subject. Record the searches and flag that slide for review. A series format, layout or deadline never justifies skipping a photo.
- Choose the sharpest relevant photo without a watermark. Check permissions before using a photo. Prefer a free licence when quality is equal. Keep the credit. Pictures in `research/meme-pages` are for looking only.
- The owner saves footage on the Clips page. For drafts, inspect saved footage and use only cleared clips, muted. Leave a search request for anything missing. Any shape works, not just vertical. Keep them short and credit the source. The NBA has been filing copyright complaints against pages since late 2026, so footage you shot or have a licence for is the safest.
- Vertical video slides: 8 to 15 seconds, one play, crop on the ball.

## Edit before saving

Choose the strongest of three possible hooks. Try the odd detail, a number with stakes, and the fan's objection. Pick one. Plan the last line first and show why it lands. For a roundup, lead with one story and keep the other items clearly separate.

- Put the subject and action on the cover in about 3–7 words. “Who got Wilt’s game ball?” gives a reader something to follow. A year by itself needs a second line that explains why it matters.
- Give each swipe a job. A headline sets up the beat, then the body adds one new fact, reversal or joke in at most 28 words. Keep the detail a friend would repeat. Preserve attribution, uncertainty and exact quotes. Cut background before shrinking type.
- Pick a look that fits the story from the suggested choices. A look rests for five posts, and hard subjects such as a death only get a quiet one.
- When the story is about a thing or its color, show it in color. A shoe, a jersey or a mural needs a look that leaves the photo alone, and the thing has to stand out from its background. The owner asked for this on December 24, 2026 after a tinted print hid a black sneaker.
- For stills, choose layouts that display photos. Use `cover`, `story`, `words` for exact quotes and `finale`. Vary the view from one swipe to the next. Set `focus` so the face, hands or object survive the crop. Check every exported slide for visible media and credit, including the last slide. Replace failed crops or switch layouts.
- Name a player, a team or the NBA on the cover, so a stranger knows it is basketball.
- When a prop carries the joke, photograph the object. Put a decisive number and its units in the headline and the consequence in the body. A short tag can anchor a date or identify whose account it is.
- Make the first swipe show the next part of the promise. If the hook is a coffee cup in a gym, show the workout before any career stats. When two slides use the same grid, keep the comparison aligned and make the change obvious.
- When quoting, show the speaker or the thing being discussed. Keep the final reveal in the exported sequence even if no clip is chosen. A strong ending beats an extra slide asking people to follow. Keep one story per post unless the cover promises a roundup. Cut side trips, repeated photos and unrelated footage. Put the source or photo credit in its own field.

### Caption and tags

One great line can carry a caption, especially for a deadpan joke or one strong image. Most other posts do better with two to six short lines and a concrete detail, consequence or observation rather than a recap; give longer thoughts room with a blank line between beats. Open with a standalone thought under 125 characters that adds something beyond the cover. A small observation, a fan's argument or a joke works. Verify any new fact. End on a punchline, an implication, a consequence or a detail from the picture. Most captions should end on a statement or a joke rather than a question; do not turn every post into a poll. Ask a question only when there is a specific, genuine choice worth arguing over, and avoid ending two posts in a row with one. An emoji is fine once when it sounds natural, never as a row. Cut “Thoughts?”, generic superlatives and filler. Use dates that will still make sense after the queue moves.

Pick two to four useful tags, five at most. Start with the actual player, team, object or place, then add an event or niche. At most one broad tag. Use readable casing such as DeeBrown, ReebokPump and DunkContest. Check the team and era before adding either. Skip unrelated names, invented series tags and reach bait. Never pad the list. Keep tags in the hashtags field, separate from the caption. Jersey numbers like #32 belong in the prose.

Use the examples for structure only. Check the editorial suggestions, then review the actual exported images, profile crop and complete caption together. The owner can always choose a different voice.

## How decisions get made

Choose Claude or Codex for each draft. Both writers use the same tools to compare ideas, plan slides and review the rendered post. Jev checks evidence and suggests improvements. The writer makes creative choices, and only the owner approves posts.

Jev uses OpenRouter and falls back to OpenCode Go on exhausted credit. If evidence checks fail, keep the draft for review and explain what needs checking. Never send passwords or credentials to a model. Full archive grading is a separate, optional operation.
