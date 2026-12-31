# Buckets HQ

Buckets HQ is a Mac app for planning NBA coverage, making Instagram drafts and publishing posts you approve.

**First run** — Copy the [example configuration](config.example.json) to local `config.json` before opening HQ. Edit the handle and timezone there. The example has no connected account. Keep credentials in `.env`. For an existing installation, [restore your private files](docs/backup.md#restore-on-another-mac) first.

```sh
cp -n config.example.json config.json
mkdir -p data ideas posts photos footage/clips research
```

## Quick start

### Mac app

1. On macOS 15 or later, install Node.js 24 and the Xcode Command Line Tools. For slide exports, install Google Chrome, ffmpeg and cwebp.
2. Double-click **Open Dashboard.command** in this folder. On first launch it builds the app, installs it in Applications and adds it to the Dock. Allow access to Documents if prompted.
3. Open **Today**. To use a browser, open [the dashboard](http://localhost:4110) while the app runs. Use the Dock or Applications on later visits.

### Command line

From the repository root with Node.js 24, list the [commands](docs/cli.md) and check the [local database](docs/README.md#local-database). The first check can initialize it.

```sh
node hq.mjs
node hq.mjs db status
```

Check that `file` points to this checkout and `journalMode` is `wal`. Neither command starts the scheduler.

[Learn how HQ stores your work](docs/README.md) · [Back up or migrate](docs/backup.md) · [Command reference](docs/cli.md) · [Agent instructions](AGENTS.md)

## The app

- **Click your account to start.** In a new tab or app session, click the startup screen to skip it or wait for Welcome. Select your name and the password dots fill themselves. Press Enter or click the green arrow. Escape goes back. The dots are decorative. HQ never asks for a real password here and this screen does not restrict access.
- **Start > Log Off** returns to Welcome. Stand By, Turn Off and Restart affect only the simulated desktop. Unsaved edits stay open and approved posts still go out.
- **Show Desktop** beside Start hides or restores the HQ window. Right-click the desktop for icon visibility and wallpaper position, or choose **View > Display Properties**. Click the clock for the calendar.
- **Volume** in the taskbar controls desktop effects independently of media previews. Choose **Sounds** to preview events or use your own local WAV files. Session transitions use original effects by default. Custom sounds stay in the browser cache.
- **Desktop artwork and sounds** load from a [pinned copy of Windows XP resources](https://github.com/bartekl1/windows-ui-assets/tree/21970f48b8f66b4d44742cb30388c1454512d681) on GitHub. HQ requests only fixed filenames with no referrer or credentials. It checks the files and caches them locally when available. The original Bliss wallpaper, shell icons and 11 system effects have offline substitutes if the first download fails.
- **Closing the window doesn't stop anything.** Posts still go out. Click the Dock icon to get the window back.
- **Quit** (Command-Q) stops everything, posts included, until you open it again. It asks first when posts are waiting.
- **The basketball heart in the menu bar** shows what goes out next. You can pause the queue there. It turns into a warning sign when something needs you. If the menu bar is full, macOS keeps it behind **«**: hold Command and drag it out.
- **Open when I log in**, in that same panel, starts it with your Mac without opening the window.

### Updates

- **Changes in this folder** are used the next time you open the app or click it. If the new code doesn't start, the last good version keeps running and the title bar says so.
- **Changes pushed to GitHub** show an **Update** button in the title bar. You can also choose **Update From GitHub** in the Buckets HQ menu (Command-U). If you and GitHub changed the same files, nothing is updated and it tells you.

If you move this folder, the app asks you to choose it again.

## Each day

Posts go out by themselves once you've approved them, in two ways:

- **The queue.** By default, the queue starts paused. Once started, it sends the next post every two hours unless you change the pace.
- **A time you pick,** for one post.

You can also press **Publish now** on any draft whenever you want. That doesn't change the queue.

1. **Today** shows what goes out next and how many drafts are waiting.
2. Open a draft. Look at the slides and change anything you like. Press **Approve** and choose: the end of the queue, the front of the queue, or a time.
3. Wait for confirmation. **Hosted** means the scheduler has the post and this Mac can sleep. A paused queue still needs to be started.

### The queue

The **Queue** page shows everything that will go out and when. Move posts up or down, or take one out: it becomes a draft again.

- **Pause the queue** stops it until you press **Start the queue**. Turns that pass while it's paused are skipped, not caught up. Posts with their own time still go out.
- **Change the pace** sets the hours between posts and when the next one goes.
- When the queue is empty, nothing goes out. The page says when it runs out. New drafts don't join by themselves: you approve each one.
- Every two hours is 12 posts a day. The daily job makes four drafts, so make more with **Make a post** or choose a slower pace.

### Series

The series (Area Codes, Shoe Phone, Collect Call and the rest) are types of post. None of them belongs to a weekday. The daily job takes turns, starting with the ones that have rested longest.

### On this day

**On this day** lists what happened in NBA history on today's date, or any other date. Press **Make a post** next to one, or **Save as idea** for later. Nothing from that page goes out unless you make a post from it and approve it. HQ combines local entries with NBA.com history and available NBA Warehouse records. It refreshes the NBA.com list after 30 days.

**Stats vault → Player profile** accepts a full name or a nickname. Use the numbered shortcuts to move between the biography, coverage, performance chart, season ledger and source vault. Pick a time lens to change coverage throughout the profile. **Career** stops at the final season and **Full lifecycle** includes later reporting. The ledger has its own scope. Its annual rows combine trades and use season ending years.

The dashboard reads the local NBA Warehouse and Basketball-Reference player tables, then checks HQ news, Wikipedia, Wikidata, Wikiquote, ESPN, Open Library and public search indexes. Shared web searches in profiles, idea research and writing tools check Google News and Bing News without a search key. Podcast searches also check [Apple Podcasts](https://performance-partners.apple.com/search-api). For discussions about a quoted player name, HQ also checks [Hacker News comments](https://hn.algolia.com/api) via Algolia. Keenable, TinyFish and Firecrawl run alongside the public indexes when configured. Queries send search terms to these services. Discovery results are cached locally for six hours. A missing season, source or game log can leave gaps. The ledger distinguishes missing inputs from zero. Check the number of logged games before citing a high or threshold.

In **Tone & perception**, press **Refine** to search across all years for reporting, peer and coach accounts, broadcasts and indexed public discussions. Selecting a source type opens its stories in **Important mentions**. If all the saved stories of that type fall outside the selected dates, the link opens **Full lifecycle**. A missing match is labeled separately from a measured tone of zero. The profile keeps the stories found on earlier passes.

Peer and coach accounts include attributed statements in reporting. Broadcasts and discussions retain their own categories even when a player is speaking. Jev assesses speaker and tone when available. Keyword matches provide an initial estimate. Share and attention describe the indexed sample. Repeated links and syndicated headlines count once. **LOW** means fewer than 20 mentions, **MED** means 20–99 and **HIGH** starts at 100.

When the player appears in an episode title or description, HQ looks for available English YouTube captions, supported podcast RSS tracks or timed transcripts on episode pages. A matching passage can add a timestamped reference without counting the same episode twice. A title or description alone cannot establish what someone said. Missing captions, provider limits and timeouts can leave only the episode listing. Check the recording before quoting anyone.

For a warehouse player, select a field in **Persona** or **Voice** to add or correct a cited observation. **Find sources** can use search credits and sends the public player name and research topic. Open the original and check the words, speaker and date before saving. A catalog match alone cannot document a trait. Notes stay in the local [database](docs/README.md#local-database) under the player's ID. Include all records in a backup to retain them. **Save as idea** remains a separate action.

### News wire and Trends

Press **Pull fresh data** on either page. **News wire** lets you narrow the list by coverage, publication and topic. Choose **Local** for three publications per team or **Video** for team channels and shows. **Draft** covers prospects and picks. **Fantasy & betting** separates lineup and wagering coverage from game previews. **Save as idea** keeps the link for later.

**Official** combines [NBA Communications](https://www.nba.com/pr), including discipline notices, all 30 team newsrooms and the latest [NBA injury report](https://www.nba.com/players/injury-report) PDF. Open the PDF for the league’s status as of that edition. The player table still comes from ESPN. Check timestamps, especially if the pull reported errors.

**Reporters** follows ten Bluesky accounts by stable account ID. HQ also finds links to X posts by Shams Charania, Marc Stein, Chris Haynes and Jake Fischer in publisher feeds. For these citations the headline and time belong to the citing article. **Discussion** includes game threads from local outlets and r/nba links cited in coverage.

Use **Add social link** to bring in an r/nba thread or a post by one of the four X reporters. Paste the post link and write your own description. HQ records when you added it and skips duplicate links. It never fetches the pasted URL. Check social leads independently. They have their own section in the daily brief and stay out of Top leads, written coverage and story clusters.

**Optional API access.** [Reddit retired RSS](https://www.reddit.com/r/modnews/comments/1wubgvt/continuing_our_infrastructure_updates_whats/). Automatic polling of r/nba requires existing approved access and a current read-scoped `REDDIT_BEARER_TOKEN`. Setting `X_BEARER_TOKEN` enables one paid [X recent search](https://docs.x.com/x-api/posts/search-posts-recent) per refresh. Leave both unset for the public and manual options above. See provider access and limitations.

**Video** checks the channel’s Videos tab if the feed fails, respecting rate limits. Channel page times and views are estimates. HQ retries an empty channel page once and keeps eligible saved uploads on failure. Expand **sources with no new items in seven days** to see the latest dated link from each quiet source. Older entries stay outside the current results.

**Transcript** searches English YouTube captions via yt-dlp and supported publisher transcripts for podcasts. YouTube throttling pauses new caption downloads for 15 minutes across the dashboard and CLI. Cached captions and podcast tracks remain available. If an automatic transcript fails, open the source and paste timestamped text or select an SRT, WebVTT or timestamped text file up to 1 MiB. Only use material you have permission to use. Search a passage and save its time and link as an idea. HQ keeps up to five automatically fetched transcripts in memory for 30 minutes. Check the recording before quoting. See [the transcript command](docs/cli.md#transcript).

**Attribution** keeps the publication, available byline and explicit reporting credits together. Repeated credits count as one reporting source in Trends and Discover. Discover looks back 48 hours for written news and gives recent Top Leads priority. It keeps up to three links from distinct reporting sources per event. A warehouse match alone does not earn independent verification. HQ recognizes feed syndication tags, AP, Reuters and selected reporter credits in headlines and summaries. It can miss wording or misread a reference. Confirm who broke the story before crediting them.

**Top leads** narrows the wire to distinct headlines published in the last 24 hours. Jev looks for concrete NBA developments. The minimums are 90% for a reported development, 90% for topic fit, 85% for the winning topic and a 70-point margin. The likelihood of a possible move must be at most 20%. A second Jev pass requires an 80% score for a direct report. It compares each candidate with at most one similar older headline in its topic, grouping them at 85% agreement. The newest qualifying headline represents the group. Different descriptions can still yield separate leads. Previews, betting and fantasy stay in All. Each pull checks up to 240 previously unreviewed candidates in the second pass. If it pauses, the next refresh resumes the work. Check the original reporting before posting. The same filter provides up to 20 leads in [`node hq.mjs brief`](docs/cli.md#brief).

**Trends** separates written news coverage over 24 hours, Google searches in 36 markets, Google News NBA headlines, recent YouTube uploads, NBA podcast talk, daily Wikipedia readership (overall Top 1,000 player spikes plus 30 team pages) and samples of NBA discussion on Bluesky, Mastodon and Lemmy. Expand an outlet count to see who covered a name. Google searches combine Google’s 24-hour Trending Now pages in core NBA markets (US, CA, PH, AU, GB, reused for 30 minutes to avoid rate limits) with live RSS feeds across all 36 markets, keeping genuine NBA terms even when no suitable story link is available. A mention is a lead to check before posting.

With `OPENROUTER_API_KEY` available, Jev sorts new public headlines and excerpts in batches. **Trade rumors** is a subset of **Trades**. Check any proposed move before posting. Uncertain stories keep their rule labels, and the next pull retries unfinished batches. The wire works without a key. See source coverage and live Jev tests for the earlier 180-feed baseline, refresh costs and classification errors. The [base list](lib/feeds.mjs) covers 221 feeds across written news, regional beat sites, video and 20 podcasts. [Direct sources](lib/wire-sources.mjs) add 32 official pages and 16 Bluesky reporter feeds. Reddit and X API feeds are optional. For long podcast archives the reader stops after the first 100 entries. Podcasts and videos stay out of the written outlet counts. Refreshes keep up to seven days of stories, bound each wire and attention response to 8 MiB and discard incomplete Wikipedia weeks. A new grading version rechecks existing automatic decisions once.

### What to know

**Hosted** posts go out even if you quit Buckets HQ or close the laptop. This applies to the queue and to posts with their own times. Cloudflare holds the approved slides, caption and timing and calls [Instagram's publishing API](https://developers.facebook.com/documentation/instagram-platform/content-publishing) when due. Check **Queue** in HQ. Instagram's Scheduled content screen won't list these posts.

**Awaiting hosted confirmation** means keep HQ open and check the queue again. If a connection drops during a change, the previous schedule may still run. Wait for confirmation before assuming a post was removed or a pause took effect. HQ never falls back to a local send for that approval. When you reopen HQ it checks the hosted schedule and Instagram for results.

**On this Mac** posts still need HQ running and this Mac awake and online. Without [hosted posting](#hosted-posting), HQ uses this local scheduler. Existing local approvals stay local when you enable hosting. Let them finish, or take them out and approve them again once the local schedule is empty. This keeps two schedulers from using the same turn.

- **If a turn in the queue is missed**, for example because the Mac was asleep, the post stays in line for the next turn.
- **If a set time is missed**, the post still goes out up to three hours late. After that it goes back to being a draft and Today says why.
- **To edit a hosted post**, take it out first and wait until it's a draft. Editing a local approval takes it off the schedule. Approve the new version when ready.
- **If preparation fails**, the hosted scheduler makes up to three attempts, five minutes apart. Check Today for failures. Once a publish request is in doubt, HQ checks its result and never automatically repeats it.
- **If Instagram doesn't answer clearly**, the HQ checks whether the post went up before it does anything else, so nothing is sent twice.
- Two automatic posts are always at least 20 minutes apart.
- **Move** plans a draft for another day. **Skip this post** puts it away without deleting it.

**Publish now** sends a draft directly from this Mac and takes about half a minute. You can close the box while it works. Posts you put up by hand from your phone (**Open files**) are found within five minutes and marked as posted.

A post is recognized by its caption, or by its cover if you rewrote the caption. If you changed both, open the post and paste its link under **It wasn't found**.

## Save a draft for later or delete it

Use **Save for later** or **Delete** on a Studio card or in the editor. Both keep your unsaved caption and slide edits. Delete asks first and moves the post to **Trash**. Neither deletes the idea or media files. For a local approval, confirm that it should come off the schedule. Take hosted posts out first. Posted and in-flight posts stay protected.

Choose **Saved for later** or **Trash** in Studio and press **Restore draft** to work on it again. Restore leaves it unscheduled. Use **Save and export** after editing slides to update the pictures.

## Refine an idea

Choose **New idea** and type a sentence. Pick a genre, a writer and an optional model. **Develop idea** saves the sentence before research begins. HQ looks for relevant reporting, player and team records, and available media. Open **Research & notes** to see the reasoning and gaps. **Save only** skips research. Open **Theme, series, media & date** for optional controls.

Pick **Develop** on a saved idea to revisit it. Press **Regenerate idea** for another angle, or type a specific request in **What should change?** and press **Apply edit**. HQ keeps the original sentence and starting notes. A failed writer call leaves the last saved idea in place. A pitch that fails the grounding or fidelity check stays a suggestion and stops before drafting. A warning about sparse coverage can still go to the draft writer for further reporting.

The [six genres](studio/genres.mjs) are Meme, News, Drama, Ragebait, Comparison and Throwback. The genre guides the angle. For example, a sneaker release can be news, a sponsorship split can be drama and a wildly overpriced shoe can inspire a meme or a hot take. You can keep the **Sneakers** theme and **Shoe Phone** series across all four. The series controls numbering.

**Media** defaults to Auto. For any genre, you can ask for photos only, clips only, or photos and clips. Every post needs at least one photograph or attached clip. An empty clip request or a drawing alone cannot pass review. Older ideas keep their original notes. When developing a former editorial, style or clip idea, choose the genre that fits it now.

A finished writer draft needs two different non-statistical details from independent publishers. A meme of up to three slides needs one publisher confirming the real premise. Reprints with the same reporting credit count once. Interviews, firsthand accounts and tactical observations count. A scoring list, box score or stats page cannot count, including on NBA.com or FanSided. For numbers, use NBA Warehouse first. Use Basketball-Reference only for a missing game or field, often for recent games. The warehouse may link to a public Basketball-Reference box score.

**Suggestions** on **Ideas** is a folded panel above your own list. Nothing in it is an idea until you press **Save**. **Dismiss** takes a suggestion away for good. Press **Suggest ideas** for more. Each run skips everything you have been shown, so it moves on to stories, archive tables and photos it hasn't used. A suggestion you neither saved nor dismissed can return after 30 days. If there is nothing new, the current list stays.

Discover, which makes these suggestions, investigates a shortlist and reserves before the final selection. It holds back live pitches that lack the required reporting. Offline previews and Quick Check flag gaps for review. Refinement returns an editable pitch even when reporting is thin. It searches the subject as well as interviews. For a contract comparison it also searches salary and production data. Draft checks look for both details in the slides or caption against the opened articles. When a player or topic has no matching written coverage in the last seven days, HQ checks the public news indexes and any configured search providers for recent reporting on each missing subject. Jev screens the results. Undated and older articles can supply historical context. Only recent, dated reports can enter the next news refresh.

HQ remembers accepted publishers and articles in SQLite. It searches previously useful sites again and reuses successful searches for up to six hours. The publisher count shows research coverage. Numbered citations still require a supported claim. If search services are unavailable or evidence is thin, review the warning before relying on the idea. To check a saved idea without changing it, run [`node hq.mjs idea-sources <id>`](docs/cli.md#idea-sources).

Quick Check searches open ideas and posts for the 16 closest comparisons. Refinement prioritizes articles linked in your note and checks the full current video feed for clips, even when view counts are missing. Rumors, video and podcast titles, and popularity signals can suggest an angle but stay out of numbered evidence. Player-specific suggestions require a player match. An explicit selection takes priority. Game dates and opponents help rank clips and exclude conflicting matchups. An upload date alone cannot establish when footage was recorded. Check media rights before use.

For a manual preview, open **Enter details and series manually** or expand a saved idea on **Ideas**. Pick Codex, Claude, Antigravity or OpenCode Go (and optionally a model) and press **Refine idea** to preview a title, an angle, supporting details and questions to check. Jev grades each match as strong, weak or unrelated. **Research leads** shows up to six useful follow-ups, including weak matches. A strong match measures relevance only. Expand **Sources** to inspect the records behind numbered facts. **Use suggestion** fills both fields and keeps graded links separately labeled as unverified leads when space allows. You can undo it immediately or edit before saving. Leaving the page discards the preview. Manual previews never start a post.

This sends your note and selected public basketball records to the writer you chose and to Jev. Jev uses `OPENROUTER_API_KEY` to rank matches and check citations. If Jev is unavailable, you get a warning and an unchecked pitch without cited facts. Jersey questions can also trigger ESPN team and game lookups. Check the sources before posting.

## Turn an idea into a post

On **Today**, choose **Make a post**. Enter a sentence, choose a genre and press **Make draft**. HQ saves and develops the idea, then sends the pitch to **Generation**. For a pitch you already developed, **Make draft** reuses it unless you changed the genre, theme, series or media, or requested an edit. The suggested date is the next open day with a slot. Adjust it under **Theme, series, media & date**. This plans a draft. Only you can approve it, choose a posting time or publish. Reopen the activity to see the latest post status and its Instagram link when available.

On **Ideas**, filter by genre or series family and press **Make a post** beside a saved idea. Pick Codex, Claude, Antigravity or OpenCode Go, optionally choose a model, adjust the date and add a note if you like. Choose the media mix under **Theme, series, media & date**. It looks up the facts, checks them against the pages it read, finds photos or clips, makes the slides and looks at each one. That takes a few minutes. Don't quit Buckets HQ until it's done.

The draft shows up in Studio. The idea stays linked under **Developing** until you choose **Mark idea used** in Draft review. That choice has no effect on publication. Today counts two versions of one idea once and reports missing slots separately from drafts that need attention. If the facts don't hold up, you get the reason instead and the idea stays open. It makes one post at a time, and it can't publish, open your files or use the terminal.

The writer chooses a **look** to fit the story and recent posts. **Photo Essay** varies the size of the pictures from swipe to swipe. **Reaction** makes room for the expression that lands the joke. **Matchup** gives each side equal space. **Dispatch** leads with the news. **Flyer** builds a poster from a photograph, a cutout and a short display word. Its colors choose the layout. Use Mango for a sneaker, Royal for a portrait, Pool for a play and Acid for a dunk. All five looks can pair a photograph with a data graphic. Choose another look in **Studio** under **Look** and **Colors**. Older posts keep their design. See the photo studies, original thirteen looks and Storytold editing workflow.

On a draft with a credited cover, open **Compare covers** or **Try an editable DesignCraft cover**. When the local tools are available, you can switch the first JPEG, download the editable project and inspect a PDF proof. Changing slides or looks returns the design to Studio. See the walkthrough and five production trials.

The writer searches the HQ library and external sources, inspects photos and checks event captions when an exact game is specified. It flags repeated pictures and records any missing-photo exception for review. For saved footage marked owned, licensed or free, it can inspect three frames and use the chosen segment muted. Other footage stays a lead. Check the entire clip, credits and permission before posting. No generated images are used.

Choose **Add** to put in a slide. Some draw a diagram from your numbers, such as a shot distance on a real court or a line score. On a slide with a photo, tick **Cut the subject out of its background** to stand the person on the page. Cutting out needs Apple's command line tools on this Mac.

Photos get real ink textures if PhotoCraft is installed. Download the command line version from [its releases](https://github.com/storytold/photocraft/releases/tag/v0.24.6) and put `photocraft-cli` in `~/Library/Application Support/Buckets HQ/tools`. Without it, looks use a simpler version of the same effect and everything still works.

Open **Generation** to see the active request, waiting drafts and the last 30 results. New requests wait their turn even if you switch writers. **Make next** moves a waiting draft to the front. **Pause generation** lets the current draft finish. **Stop** interrupts it. Waiting requests survive a restart. An interrupted request stays in Recent requests so you can open any draft it saved or try again. These controls leave the Instagram posting queue alone.

In **Studio**, open an unscheduled draft and press **Regenerate**. Explain what to change and the writer gets the saved draft and your feedback. Leave it blank for a fresh take on the original idea. New drafts remember that idea. Older ones use the linked idea as it is now, or the title and subject if they never had one. Each version is a separate draft. You can review both before you decide which to approve.

Codex, Claude, Antigravity and OpenCode Go use the accounts and models you're signed in with on this Mac, so each post counts toward that plan's limit.

Press the star on ideas you want soon. The daily drafts use those first.

### Writer choice and review

When Jev has graded the export, expand **Editorial estimate** in Generation. The rubric gives 20 points each to angle, evidence and media, 15 each to writing and art direction, and 10 to phone readability. The [automatic estimate](lib/desk-grade.mjs) uses four checks per category from the existing 100 checks, at 80% confidence. Use it to find a weak section. It cannot predict engagement, clear rights or replace watching a clip.

Reference studies and downloaded media are local to each installation.

**Generation → Creation settings** selects the daily writer and optional daily model. It starts with Claude to preserve the daily routine. The planner queues saved ideas through [`node hq.mjs generate <idea-id>`](docs/cli.md#generate) while the dashboard runs. Explicit writer (`codex`, `claude`, `antigravity` or `opencode-go`) and model arguments select them for that request. Change a waiting request with the **Use …** buttons. Active work stays with the selected provider. After a limit error, use **Try again** and select another writer. If a draft was already saved, use **Regenerate** instead.

Each writer gets the same research, hook comparison, storyboard, image inspection, caption and tag review, final evidence check and export review. A draft gets up to two revisions. HQ groups preliminary fact checks by source. When the remaining Jev allowance is smaller than the last review, it keeps a fact-checked draft for you instead of requesting another redesign. In Studio, **Draft review** groups the wording by what to do next.

The writer can try two wording repairs within the original allowance. It checks cited pages, other leads and search results. A page that settles a line joins the sources. Repeated failures stop the loop. **Fix open lines** starts a separate manual operation. **Review history** lets you inspect saved exports and copy an earlier execution to a new draft. Export and check the copy again before using it.

- **Needs attention** lists what is still open. It separates contradictions, missing evidence, inconclusive judgments and checks that did not run. Open the records under the wording to compare sources.
- **Supported facts** covers the real premises. In a made-up Japan vs China two-on-two, check the players’ NBA and country ties, country codes, listed heights and the arithmetic behind a 21-inch mismatch. For an interview, verify who said it, the words and the context. A quote about being the quickest is evidence of the speaker’s opinion.
- **No source needed** covers imagined possessions, picks, opinions and reader prompts. “China wins” can be a prediction. “Would you take Yao after his 100-point NBA game?” still makes a checkable claim. New writer drafts still need two distinct reporting sources.

Save edits and choose **Check facts again** to refresh an older slide-level review. A changed slide, caption, tag or source invalidates the current review. Successful results can be reused only while the wording, surrounding copy and source inputs match. If a check fails, inspect each source before confirming the wording yourself. Confirmation applies only to that exact version. Older and hand-created posts retain their existing review rules.

**Compare drafts** hides authors and randomizes the order of distinct unscheduled drafts for one idea, even when the writer is the same. Choose a favorite, both, neither or a tie. A reason is optional. This never launches a writer. For a fair comparison use the same research, date and settings. **Analytics** reports the latest decision per pair and comparable seven-day results. Sparse audience metrics stay blank. These observations cannot predict engagement.

**Draft review** shows the original intent, reveal and ending. The first phone review sees the exported media without the caption. A second pass checks the brief and caption. Review all clips yourself, including the sound and timing. An archive label identifies a substitute photograph. Studio keeps those covers in its own renderer to preserve the label. Confirm its credit and what it actually shows.

Each exported writer draft goes through the 100-criterion editorial rubric alongside its source and visual checks. Jev sees the actual slide copy and current source verdicts. A missing source still needs review. Posts with a look also get an art review: 24 questions about the finished slides, such as whether the main thing is easy to see and whether the design fits the mood. A draft that misses a required one goes back to the writer. **Check visuals & copy** in Studio asks the same questions after you change something. Fictional objects can speak in jokes, while words attributed to real people require evidence.

The writer receives the grade and specific missed criteria before it finishes. It can revise twice within the existing Jev budget. **Generation** leaves a failed or unavailable grade for owner review. A positive grade never approves or schedules anything.

### Jev usage

**Generation** shows the smaller of available OpenRouter account credit and key allowance when both are available, plus remaining OpenCode Go percentages and resets. Refresh to check again. The app reads KeyDeck's managed shell environment. Jev uses `OPENROUTER_API_KEY` first and retries on exhausted credit with `OPENCODE_GO_API_KEY` (or `OPENCODE_API_KEY`). Login failures and ordinary throttling do not trigger this change. This also applies to Jev calls outside drafting.

Each generation, including automatic fixes and provider retries, or separate manual recheck has a default limit of 24 Jev requests and a stop after $0.25 of reported OpenRouter spending. Limits are checked between calls. The last call can cross the threshold. Go uses plan quota. Change either value to zero to disable Jev for those operations. Idea refinement, news ingestion and separate archive grading are outside these limits. Previews, copy and source excerpts go to Jev for review. Saved evidence and generation history stay in the private HQ folder.

## Photos and clips

To find a photo, go to **Photos** and search a player, team or moment. It looks on Wikimedia Commons, the Library of Congress, Flickr and the web, and fills in the credit. Flickr and web results come from Keenable, TinyFish and Firecrawl together, using the keys in your shell. If one is down or out of credits, the other two carry on.

To find a clip, go to **Clips** and search a player, play or game. It looks on ESPN and YouTube. Watch it, mark the start and end, and save up to 60 seconds. You can also add your own video there. Pasting a YouTube or ESPN link opens that video. If a slide is waiting for a clip, press **Find this clip** on Today or in the Studio: the search is already filled in, and **Save and use** puts the clip on that slide. In the slide you choose the shape (standard, square or wide), start, length and crop. YouTube needs `yt-dlp` and both need `ffmpeg`. If YouTube starts refusing, run `yt-dlp -U`. Keep a separate copy of downloaded clips. Their source links live in the [local database](docs/README.md#local-database).

## Numbers

**Analytics** compares posts by their numbers from day seven, so an old post doesn't win just for being old. A format is ranked after five posts. A dash means Instagram didn't give that number, which isn't the same as zero.

## When something is wrong

Check the warnings at the top of **Today** for missed posts, daily runs, damaged files and GitHub saves. For a missing post, check the last saved version in Git. For missing analytics or credits, [check the database and your backup](docs/backup.md). Keep the original files until you have verified the recovery.

## Where things are

HQ keeps posts in `posts/`, ideas in `ideas/` and the [local database](docs/README.md#local-database) in `data/hq.sqlite`. See [what Git saves and what stays on this Mac](docs/README.md#project-files). If you move the folder, update the path in any scheduled daily job.

After changing the handle in [config.json](config.example.json), use [`node hq.mjs render all`](docs/cli.md#render) to refresh eligible drafts and skipped posts.

## Connect Instagram

To use Instagram, connect your own professional account. Only the owner can approve or publish a post.

Set `metaAppLive` only after your own app is live. Replace the sample account and review the privacy notice in `cloud/worker.mjs` before deploying it.

For a new installation, use the following steps.

Meta changed this setup on October 30, 2026. Guides that say "API setup with Instagram login" are out of date. The current one is https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started

1. In the Instagram app, switch the account to a professional account (Creator or Business). Keep it public.
2. Sign in to Facebook, then register as a developer at https://developers.facebook.com/async/registration/. The app pages say "Page Not Found" until you have.
3. Create an app at https://developers.facebook.com/apps/creation/. Tick the use case **Manage messaging & content on Instagram** and pick a business portfolio. Without a portfolio the next step doesn't appear.
4. Open **Use cases > Customize**. Under **Permissions and features**, press **Add** next to `instagram_manage_insights`. Under **API setup with Unified login**, create the configuration. Then open **Facebook Login for Business > Configurations > Edit > Permissions** and tick `instagram_manage_insights` there too.
5. In the app's **Roles**, add the account as an **Instagram Tester**. Accept at https://www.instagram.com/accounts/manage_access/, under Tester Invites. Back in **API setup with Unified login**, open **Generate access tokens**, press **Generate token** and choose **Continue with Instagram**. Meta shows the token once.
6. Make a file called `.env` in this folder with one line: `IG_TOKEN=your token`. Don't share it or paste it into a chat.
7. Open **Analytics** in the dashboard and press **Sync Instagram**.

If the sync says Meta lists no account, add a second line to `.env`: `IG_ACCOUNT_ID=` and the ID shown next to the account in the Meta app. If you change permissions later, generate a new token.

## Sending slides

For **Publish now** and local schedules, HQ uploads the slides to a small Worker on your Cloudflare account. Each slide gets a long random address and is deleted right after Instagram has it, or within an hour if something goes wrong. The free plan is enough: every slide uses one of 1,000 uploads a day. Video clips go straight to Instagram.

Copy [the upload example](cloud/wrangler.example.jsonc) to `cloud/wrangler.jsonc` and set your Worker name and KV namespace ID. The address is `slidesUrl` in `config.json`, and the upload key is `SLIDES_KEY` in `.env`. The same Worker shows the privacy policy Meta asks for, at `/privacy`. Deploy this upload service from the repository root with `npx wrangler deploy --config cloud/wrangler.jsonc`.

## Hosted posting

The separate [queue Worker](cloud/scheduler.mjs) uses a [SQLite-backed Durable Object](https://developers.cloudflare.com/durable-objects/api/alarms/) with a persistent alarm. Keep the same Worker name, account handle and object binding when updating it. **Removing credentials, closing the app or restoring a backup does not cancel hosted posts.** Use the Queue controls while connected. Never run an older copy of HQ against posts with active hosted approvals.

To set up a new scheduler or rotate credentials, use the owner's Cloudflare account and the same Instagram account as [Connect Instagram](#connect-instagram).

1. Copy the example to `cloud/queue.jsonc` and set your Worker name, HTTPS origin and handle using [the queue example](cloud/queue.example.jsonc). Deploy from this folder with `npx wrangler deploy --config cloud/queue.jsonc`.
2. Set the Worker secrets `IG_TOKEN`, `IG_ACCOUNT_ID` and `QUEUE_KEY`. Use the assigned Instagram account ID for Unified Login or `me` for Instagram Login. Use a separate random 32-byte key for this scheduler. With Wrangler, run `npx wrangler secret put QUEUE_KEY --config cloud/queue.jsonc` and enter the value at the prompt. Repeat for the two Instagram secrets. When the Instagram token changes, refresh the Worker secret too.
3. In the Mac's private `.env`, set `QUEUE_URL` to the same HTTPS origin and `QUEUE_KEY` to the scheduler key. Keep both the Instagram token and the scheduler key out of Git. An authenticated `GET /health` with the scheduler key as a bearer token checks the handle and publishing quota access without posting.
4. Check **Queue** for connection errors. Only an owner approval uploads an export. The Worker accepts JPEGs up to 8 MB and MP4s up to 64 MiB each. It checks the files against the export hashes. The schedule and files are private. During preparation, Instagram can fetch the files at temporary random URLs. Completed and canceled jobs release their media. Abandoned uploads expire after about an hour. The scheduler keeps small receipts so a late network retry can't put a canceled or completed job back in line.

## Version control

Before contributing, install [Gitleaks](https://github.com/gitleaks/gitleaks) and run `git config core.hooksPath .githooks` in this checkout. The hooks check staged files before each commit and scan history before each push. To check manually, run `sh tools/privacy.sh`. GitHub also checks public pushes and pull requests. Remote checks happen after upload. Keep personal files outside source directories.

Git contains the application code. Keep a separate private backup of your project files, configuration, media and database. Never push a private checkout or its history into a public repository.

If Git blocks an update because you edited files under `data/`, [preserve those changes before upgrading](docs/backup.md#upgrade-from-json-files).

## Commands

See the [command reference](docs/cli.md) for inputs, effects and paid operations. See [development checks](AGENTS.md#code) before running a second copy.

### Follow reference grading

Double-click **Watch Grading.command** on a Mac, or run [`node hq.mjs watch-grading`](docs/cli.md#watch-grading). The first bar tracks the current run. The library bar includes grades saved before the run. The clock shows elapsed time, excluding full pauses. The estimate uses the average speed so far and can change when Jev slows down or a different format starts.

- Press **P** to pause after the current posts, then **P** again to continue.
- Press **D** to see more of the posts Jev is checking. Press **Q** to close just the viewer.
- If the worker stopped, check the message and press **R** when offered to restart a full run. For a limited run, repeat the original command. Saved grades are kept. Closing a window that is running the grading command itself can stop that worker.

**Reference pages** lets you search **Top performers** by caption, page, year and format. Graded posts qualify at twice the page’s yearly median likes, with comments as a fallback. Open a result to see available scores. **What worked in carousels** shows the associated differences in likes, the validation result and all 200 checks. Run [`node hq.mjs lessons`](docs/cli.md#lessons) to rebuild these reports locally without sending anything to Jev.

For a paid sample, [`node hq.mjs score-pages --sample --max=3000`](docs/cli.md#score-pages) targets 3,000 saved sample entries in total across the selected pages, including any already saved. It alternates pages and varies dates by sorting post IDs by hash. Repeating the command resumes up to that target. Only carousels qualify. [`node hq.mjs finish-carousels`](docs/cli.md#finish-carousels) uses the last rebuilt report and stops before any request unless the sample passed the held-out comparison. A passing result allows this command to spend credits on all remaining carousels.

**Full archive grading** is a separate, unrestricted paid run. [`node hq.mjs score-pages`](docs/cli.md#score-pages) includes photos and video covers and bypasses the sample comparison. To limit the work, use handles without @ and an optional limit, for example [`node hq.mjs score-pages buckets --max=10`](docs/cli.md#score-pages). This uses Jev on OpenRouter credits and needs `OPENROUTER_API_KEY` and ImageMagick. The daily routine leaves scoring off. Use [`node hq.mjs score <date>`](docs/cli.md#score) for Studio posts.

Jev checks carousels first, then single pictures, then video covers, newest first within each group. Each request includes the caption and **every saved preview**. Video playback and audio are unavailable. Each post gets 100 overall checks and 100 separate visual checks. Older grades stay intact. Only identical copies of the same post in this run can share a new grade. The dashboard lessons refresh after each group.

The local archive under `research/meme-pages/` holds the scores, a live `grading.json` snapshot and a history of problems in `grading-issues.jsonl`. Partial sets count as graded using the available pictures. A post without a picture or without a complete answer stays ungraded. Jev can pause for a rate limit and try again. No fallback provider is used.

For a separate visual review, run [`node hq.mjs visuals <post-id-or-date>`](docs/cli.md#visuals). Omit the filter to include **all** exported Studio posts, even skipped and published ones. This sends contact sheets of every exported slide and one frame per second of video to Jev through OpenRouter. It runs only on request. Captions, audio and unfilled clip requests are outside the review.

Each JSON line contains one post's 100 visual judgments from [the visual rubric](studio/visual-rubric.mjs), grouped into ten areas. A probability of 0.80 or higher earns one point. A probability of 0.20 or lower is a miss. The rest are uncertain and earn no points. Check low scores against the originals, especially small details in the reduced images. This command leaves saved grades, exports and approvals alone.
