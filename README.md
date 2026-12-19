# 🎬 Movie Shazam

A Telegram bot that identifies a film from a screenshot, short video, or public Instagram / YouTube link.

Send it a frame from a clip you saw on Instagram, TikTok or YouTube Shorts, and it
replies with the title, year, rating, cast, plot, trailer and where to stream it,
in [Uzbek, Russian or English](#languages).

## How it works

```
screenshot / video / link
  1. confirmed-link registry            ─┐
  2. answer cache: links answered before │
  3. post caption "Title (Year)"         │
  4. web image search (optional)         ├─→ strict TMDB check → reply
  5. local OCR + Whisper → subtitles     │
  6. Ollama + Gemini, at the same time  ─┘
     (frames cropped to the film; Gemini answers independently and is shown
      only when a second answer names the same film; a film over a year old
      is withheld when the post calls the clip new)
```

The first step that finds a title wins, and each reply says which source it came from.
Under every movie card, users can tap 👍 or 👎 to say whether it was right; the owner sees
the share right per source and the links to correct (see [Votes on answers](#votes-on-answers)).
A link that was answered before is answered from the [answer cache](#answer-cache),
without downloading the clip again. An AI answer must also fit the post: when the caption
presents the clip as a premiere or a new film, a film released more than a year earlier
is not shown, and when the caption names the film with its year, neither is a film from
years away (see [New releases](#new-releases)).

There is no scene database. Identification leans on a vision model that already
knows films, rather than an index of frames you would have to build and host.
The model is asked to report its own confidence, and answers below 0.75 are
withheld rather than presented as matches. That confidence is the model's own guess, so an
AI answer is also shown only when a second answer names the same film (see
[Confirmed AI answers](#confirmed-ai-answers)).

## Setup

Requires Node 22.13+ (for the built-in SQLite module that stores user balances).

For videos, install `ffmpeg` (including `ffprobe`) and `yt-dlp` on the host and
make all three commands available on PATH. See the [yt-dlp installation guide](https://github.com/yt-dlp/yt-dlp#installation).
Screenshots work without these tools.

On Windows, the bot also finds tools in `%LOCALAPPDATA%\MovieShazam\bin`, so an
older terminal PATH does not prevent video processing. For custom installations,
set `YTDLP_PATH`, `FFMPEG_PATH`, and `FFPROBE_PATH` to full executable paths in `.env`.
Restart the bot after changing these settings or its code.
If the bot cannot access a user-profile installation, place the executables in
`tools/bin/` inside this project and point the three `.env` paths there. This
directory is ignored by Git. Startup runs each executable's version command and
prints `ready` only after a successful launch.

Send a screenshot (as a photo, or as a JPEG/PNG/WebP file up to 10 MB), a Telegram
video, animation, video note, video document, Instagram Reel/post
link, YouTube Shorts link, or YouTube video link. Longer videos automatically use
their first two minutes; the bot notifies users when the known source is longer.
Uploads and downloaded excerpts must be at most 20 MB. The bot extracts five frames
and identifies them together. When the film sits inside black bars, as in most
reposted reels, the frames sent to the vision providers are cropped to the film at
source resolution. OCR still reads the full frames, so overlay captions remain
available as text evidence. Links must be public; login, geographic restrictions,
and platform download restrictions can prevent retrieval. Upload the clip instead
when a link cannot be fetched. Public links request only the first 119.9 seconds,
with a small muxing margin, preferring a 720p-class H.264/AAC stream. The excerpt is
re-encoded at 10 fps inside a 1280-pixel box (a 720×1280 reel keeps its full size)
with bounded H.264/AAC bitrate. Source
files can be longer or larger than an excerpt; the bot does not reject a link just
because the original exceeds two minutes or 20 MB. Live streams are rejected;
downloads retain their 120-second wall timeout and final 20 MB file check.
Uploaded files still have a strict 20 MB input limit. Their frame sampling stays
within the first 120 seconds without re-encoding the entire upload. Speech still
uses only the first 60 seconds. This selects the beginning of a video, not an
automatically chosen middle scene. Diagnostics report the analyzed interval and
original duration when available.

This version runs at most two background jobs and one per user, rejecting excess
requests with a retry message. Jobs are held in memory and are lost on restart.
Temporary files are deleted after success or failure. A durable queue is still
needed before running multiple bot processes or offering restart-safe processing.

```bash
npm install
cp .env.example .env    # then fill in the tokens
npm run check           # confirms each credential works
npm run dev
```

Configure local Ollama and the following credentials:

| Variable | Where to get it |
|---|---|
| `TELEGRAM_BOT_TOKEN` | [@BotFather](https://t.me/botfather) → `/newbot` |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) — required verification in hybrid mode |
| `TMDB_ACCESS_TOKEN` | [TMDB API settings](https://www.themoviedb.org/settings/api) — the v4 **Read Access Token**, not the v3 key |
| `VISION_API_KEY` | Optional. A Google Cloud API key with the Cloud Vision API and billing enabled; see [web image search](#web-image-search-optional) |

## Identification providers and costs

Before model recognition, the bot checks `data/confirmed-matches.json` for exact
source links manually confirmed by the project owner. Those replies are labeled
"Previously confirmed". Other links answered before come from the
[answer cache](#answer-cache). This registry is separate from recognition evaluation.
If the file is missing or cannot be parsed, the bot logs a warning and continues
without it.
Reviewed `captionAliases` in that file also resolve explicit translated caption
titles across posts when the year matches. These replies retain the caption-source
disclaimer; a saved translation does not demonstrate visual recognition. TMDB movie
aliases such as `Knives Out 2` require an exact entry in `alternative_titles` and
the correct release year, with at most three candidate records checked. Ambiguous
aliases remain unresolved. An exact movie title may be one year off TMDB's primary
release year (festival versus theatrical dates) only when a single film with that
title falls in that range; aliases and TV premiere years must match exactly.
It then reads the public post caption. An explicit `Title (Year)` with an exact
TMDB movie/TV match is reported as a caption-sourced title with the original-post
link and a visual-verification disclaimer. No AI call is needed for these paths.
Captions can be wrong; a catalog entry does not establish scene identity.
Captions such as `Series: Episode (Year)` can also resolve through an exact series
and episode-name match, using the episode's air year rather than the series premiere
year. The reply shows the episode number and clearly labels the remaining details
as series information. This lookup checks at most three exact-name series and three
seasons per series starting in the given year or the preceding year; ambiguous,
undated, or older-season matches remain unresolved. TMDB requests time out after
10 seconds each. No AI request is needed when a caption match succeeds.

For remaining clips, frames and the user's own clues are sent to the configured
recognition providers. Free-form platform captions are excluded from this visual
path because reposts often contain unrelated adverts. Movies and TV series are supported; TV metadata and links
use TMDB's TV endpoints. Unrelated/ambiguous search results are withheld.

Default `IDENTIFICATION_PROVIDER=hybrid`: ask Ollama and Gemini at the same time,
without showing Gemini the local guess. The local request is cancelled when Gemini's
answer does not need its support. Gemini candidates with self-reported confidence
at least 0.90 may proceed to exact TMDB lookup even if the smaller local model
disagrees. Weaker Gemini candidates need matching local title/year support. This
heuristic prevents an unreliable local guess from vetoing a stronger result; it
is not a calibrated accuracy guarantee. Gemini abstentions remain abstentions. A
provider answer that claims identification without candidates, or lists candidates
while abstaining, is treated as an abstention.
The bot asks `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`)
at the same time. The main model's answer is used when it comes within 30 seconds, and so
are its abstentions and its errors other than an outage. After HTTP 429, exhausted HTTP
500/502/503/504 retries, HTTP 404, a connection that breaks off before any answer, or 30
seconds with no answer, the first answer either model gives is used instead; on 2026-12-17,
3.6 Flash gave no answer for 45 seconds at a time while 3.5 Flash-Lite answered in under a
second. The API answers 404 for a model name it does not serve: a model Google has withdrawn,
or a misspelled one. If the main model goes that way, the fallback answers every search, and
each search logs `Gemini HTTP 404: no such model` with the main model's name.
Each Gemini model has its own free-tier quota. Asking both adds Flash-Lite's cost to every
search, about $2 per 1,000 vision requests, and the answer not used is the second answer that
confirms the other (see [Confirmed AI answers](#confirmed-ai-answers)). A fallback answer must pass the same rules (0.90
alone, or local agreement), and the result records which model answered. The fallback must name
a different model: one equal to `GEMINI_MODEL` is never asked, and startup logs a
warning. Don't use `gemini-3.5-flash`, the earlier default: Google retired it and sends
its requests to `gemini-3.6-flash`. Set
`GEMINI_FALLBACK_MODEL=` (empty) to disable it. If the fallback is also unavailable,
`gemini` mode tells users the recognition service is temporarily unavailable, in their
language, and uses no search; the log keeps each model's failure. Hybrid mode
retains its local result for diagnostics. It does **not** publish a movie card from that guess,
regardless of confidence. Explicit `ollama` mode also keeps local title guesses
diagnostic; confirmed sources, caption matches and supported local subtitle
matches can still return titles. If both vision providers fail, the bot reports an
availability error. Gemini-only mode reports quota exhaustion explicitly.
In `gemini` mode no local model can support a weaker answer, so Gemini answers below
`GEMINI_ONLY_MIN_CONFIDENCE` are withheld. The default is 0.75, the floor in every mode;
the [server deployment](#deploy-on-a-linux-server) sets 0.90, the bar hybrid mode applies
without local agreement.
One retry is allowed for temporary HTTP 500/502/503/504 errors. A spent model's quota is never retried; no paid-provider fallback is used. Gemini 3/4 requests use low thinking to bound
latency. Each Gemini model gets 45 seconds, including the pause and retry after a server
error; a model that runs out of time is not retried. Answers took 3 to 21 seconds in the
[2026-12-10 model comparison](docs/superpowers/gemini-model-choice-2026-12-10.md), so the
limit cuts off only a model that hangs. Both models run at once, so the Gemini step takes at
most 45 seconds, and a hanging main model delays an answer by 30. Requests do not set
`temperature`, `topP` or `topK`: Gemini 3.6 Flash and 3.5 Flash-Lite ignore them, and
Google says later models will reject them with HTTP 400.
Confidence is self-reported, not measured accuracy. Results below 0.75 are withheld.
A confident answer can still be an older look-alike of a film newer than the model; see
[New releases](#new-releases).
TMDB title/year matches validate metadata, not the actual scene. Models can still
agree on a wrong answer; these checks reduce unsupported guesses, not eliminate
recognition errors. Hybrid mode sends frames and captions to Google; optional web
image search also sends up to three frames per clip to Google Cloud Vision.
Install [Ollama](https://ollama.com/download/windows), then:

```powershell
ollama pull gemma3:4b
```

The default model is a roughly 3.4 GB download with image support. The local service
must run at `http://127.0.0.1:11434`; override `OLLAMA_URL` and `OLLAMA_MODEL` in `.env`
if needed (loopback URLs and downloaded local models only). Set `OLLAMA_NO_CLOUD=1`
in the Ollama server environment and restart it to disable Ollama cloud features.

For Gemini verification, add `GEMINI_API_KEY` to `.env`. The defaults are
`GEMINI_MODEL=gemini-3.6-flash` and `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`; the
[2026-12-10 model comparison](docs/superpowers/gemini-model-choice-2026-12-10.md)
explains the choice. Use a Google project on the free tier and
check its current model availability and quotas in AI Studio. **An API key does
not indicate its billing tier: this application cannot enforce free-tier billing.**
Quota errors do not upgrade the account or switch providers to a paid service.
Local inference has no cloud AI usage fee, but uses your hardware and electricity.

Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms) require you to be 18 or
older, and bar apps directed at, or likely to be used by, people under 18. So `/terms` says
first that the bot is for adults, and the bot's Telegram description says it is for users 18
and older.

## Free searches and paid credits

Every user gets `FREE_SEARCHES` free searches (default 5). After that, searches are
sold in packs for Telegram Stars, which Telegram requires for digital goods sold in
bots. A search is used only when the bot shows a movie or series card, from any source;
misses, unverified guesses and errors cost nothing, and a card that cannot be delivered
gives its search back. The balance appears under each answer.

- `CREDIT_PACKS` lists the packs as `credits:stars` pairs (default `10:30,50:120`).
  Paid searches never expire. Telegram asks the bot to confirm each checkout; an
  invoice whose pack or price has since changed is declined.
- Each payment is credited exactly once, keyed by Telegram's charge id, and the buyer
  gets a receipt to quote in support requests.
- Everyone can use `/balance`, `/buy`, `/terms`, `/paysupport` and `/language`. Set `SUPPORT_CONTACT`
  (for example `@your_username`) so `/paysupport` tells buyers whom to contact.
- `ADMIN_USER_IDS` (comma-separated Telegram user ids; `/balance` shows yours) get
  unlimited searches and three commands: `/refund RECEIPT` returns the Stars through
  Telegram and removes that purchase's unused searches, `/stats` shows users,
  searches, the share found, payments and [votes](#votes-on-answers), and `/wrong` lists
  answers to links that users voted wrong.
- Balances, payments and a search log (user id, time, source and charge; no media or
  links) live in SQLite at `DATABASE_PATH` (default `data/bot.sqlite`, git-ignored).
  Back this file up: it records what users have paid for. The same file holds the
  [answer cache](#answer-cache), which stores links with their answers but not who sent them,
  the [language](#languages) each user picked, and [votes on answers](#votes-on-answers).
- To test a real payment cheaply, set `CREDIT_PACKS=1:1`, buy the pack, then
  `/refund` its receipt.

Before charging money, check the providers' terms: TMDB's API is free for
non-commercial use, so a paid bot needs TMDB's commercial terms, and Gemini's free
tier has low limits and different data terms from its paid tier.

## Languages

The bot speaks Uzbek (Latin script), Russian and English. Each user starts in their
Telegram app's language: `uz` gives Uzbek, `ru` Russian, and anything else English.
`/language`, and the buttons under `/start`, switch it. The choice is stored in the
`user_languages` table of the SQLite database and applies to every reply after that,
whatever the app's language; a user who never picks one follows the app.

- Every message users see is in `src/i18n.ts`, English first. `npm run typecheck` fails
  when Uzbek or Russian lacks a message, and `npm test` also fails when a translation
  leaves out a number, HTML tag or command that the English message shows. Russian
  nouns change form with the number (1 поиск, 2 поиска, 5 поисков); Uzbek ones do not.
- Movie cards take the title and plot from TMDB's Russian or Uzbek translation where
  one exists, field by field, and English otherwise. TMDB has few Uzbek translations,
  so Uzbek cards often show the English title and plot. The original title keeps its
  own line, and a Russian-language film keeps its Russian title for Russian readers.
  Details are requested in English with TMDB's translations appended, because TMDB does
  not document what it returns in place of a missing translation.
- Trailers: Russian readers get the Russian trailer with the English one beside it, and
  Uzbek readers the English one with the Russian one beside it (an Uzbek one first, where
  TMDB has it). English readers get one trailer, as before.
- Genre names come from a table in `src/i18n.ts` and country names from Node's built-in
  Unicode data. Cast and crew names stay as TMDB lists them.
- Telegram picks the command menu by the app's language, so it can differ from a
  language chosen with `/language`.
- Logs, `npm run identify` and the other scripts stay in English.

## Answer cache

The same viral reels arrive again and again. When the bot delivers an answer for an
Instagram or YouTube link, it keeps that answer for `ANSWER_CACHE_DAYS` days (default 30)
in the `answer_cache` table of the SQLite database. Anyone who sends the same link in
that time gets the card at once: the bot fetches current TMDB details, but downloads
nothing and makes no AI or Cloud Vision requests.

- Instagram links match by post id, so the `/p/`, `/reel/`, account-name and tracking
  forms of one post share an answer. YouTube links match by their cleaned URL.
- Only delivered answers are kept: the TMDB reference, any episode, the source, and the
  evidence the reply quoted. Misses, unverified local guesses and errors are never
  cached. Neither is a recognition answer for a link sent with the user's own clue
  text, because that text may have steered the models.
- The reply starts with "♻️ Found earlier for this link", in the user's language, and
  repeats the original source's disclaimer. It uses one search, like any other answer.
- Owner-confirmed links in `data/confirmed-matches.json` are checked first, so adding a
  link there also overrides a wrong cached answer; `/wrong` lists the links users voted
  wrong (see [Votes on answers](#votes-on-answers)). To drop one answer, delete its row
  (`link_key` is `instagram:<post id>` or the YouTube URL); `ANSWER_CACHE_DAYS=0` turns
  the cache off.

## Votes on answers

Every movie card, from any source, has two buttons under it: 👍 and 👎, labelled "Right" and
"Wrong" in the user's language. A tap is acknowledged with a short pop-up, and the chosen
button gets a ✓; tapping the other one changes the vote. Each user has one vote per card, and
a later tap replaces it. Voting doesn't change anyone's balance: a 👎 does not give the search
back, so nobody gains from marking a right answer wrong. In the first live test one answer in
three was wrong and nobody could say so; votes measure accuracy on real requests, before
searches are sold.

- `/stats` (owner only) adds the votes: 👍, 👎, the share right, and the share right for each
  source that has votes: `confirmed`, `cached`, `caption`, `web`, `subtitle` and `vision`
  (AI recognition). A `cached` answer repeats an earlier answer to the same link, so it counts
  apart from the source that first found it.
- `/wrong` (owner only) lists answers to links that users voted wrong, newest vote first, at
  most 20: the link, in the form `data/confirmed-matches.json` takes; the title the card showed;
  its TMDB reference, such as `movie/603`; the sources; how many users voted 👎; and the date of
  the last 👎. To correct one, watch the clip, find the right film on TMDB, and add the link to
  `data/confirmed-matches.json` with that film's `id` and `type`. Once that is deployed, the next
  sender of the link gets the confirmed film (the registry comes before the answer cache) and
  `/wrong` leaves the link out. A 👎 on an owner-confirmed answer stays listed. Uploads and
  screenshots have no link, so their votes count only in `/stats`.
- Storage, in the same SQLite file. Telegram allows 64 bytes of data per button, so each card
  is kept in `answer_cards` under a random token that its buttons carry: the source, the TMDB
  reference, the title as shown, the year and, for a link, its key (`instagram:<post id>` or
  the cleaned YouTube URL, never the link as sent). A card row has no user id and no time, and
  its random key keeps no order of sending, so cards alone don't show who searched which link.
  A tap is kept in `answer_votes`: the card's token, the voter's user id, 👍 or 👎, and the time.
  A vote therefore ties the voter to the answer and its link, as `/terms` tells users. Cards are
  kept for good, so buttons keep working on old cards and after a restart.
- If a card can't be recorded, it is sent without buttons: votes never hold up an answer. A tap
  on a card the database doesn't have, as after restoring an older backup, records nothing.

## Confirmed AI answers

A model's confidence is its own guess. On 2026-12-19, two kino reels showed films neither
Gemini model knew: a CGI drone battle, and a low-budget film with a Belgian Malinois. Over four
tries, Gemini 3 Flash named four different famous films for each, always at 0.95 to 1.0 (for
the drone reel: Captain America: Civil War, Club Zero, Hobbs & Shaw, The Outpost), and the bot
showed its first guesses as answers. Gemini 3.5 Flash-Lite said it was not sure every time.

So an AI answer is shown only when a second answer names the same TMDB title, at 0.90 or more
(`confirmAnswer` in `src/services/confirm.ts`):

1. Both Gemini models are asked at once, so the other model's answer is already there. If it
   names the same film, the answer is shown at once.
2. If the other model is not sure, or gave no answer, the model that answered is asked once more.
   Gemini samples its answers, so a film it knows comes back while a guess changes. If it names
   the same film again, the answer is shown, logged as "Confirmed an AI answer by asking its
   model again". That costs one more request and a few seconds.
3. If the other model names another film just as surely, the answer is not shown, and the first
   model is not asked again: a model can repeat a look-alike.

Otherwise the bot replies that it couldn't identify the clip reliably, and no search is used.
The log line "Withheld an AI answer that no second answer confirms" names the answer, the other
model's answer and the second try. Without `GEMINI_FALLBACK_MODEL`, the main model must name the
film twice; in hybrid mode, the local model naming the same film is the second answer.

Tried on the bot's earlier AI answers, both models agreed on Spider-Man: No Way Home (voted 👍),
Bridge to Terabithia and The Client. Gemini 3 Flash named The Boy in the Striped Pyjamas on both
of its tries while Flash-Lite was not sure, so it should pass the second try. All three answers
users had found wrong would have been held back, and so would two more for which Gemini 3 Flash
now names other films (Lou and Gifted Hands).

## New releases

Vision models know only the films released before they were trained. Shown a clip from a
brand-new film, they can name an older film that looks like it, with high confidence. In the
first live test, Yangi TV's reel "Arvoh askar - PREMYERA!" (Ghost Soldier, released 2026-11-04)
came back as The Beekeeper (2024), above the 0.90 bar, and the user was charged for it.

So when a link's caption presents the clip as a premiere or a new film, the bot checks the AI
answer's release date on TMDB. If the film came out more than 12 months earlier, the bot does
not show it: it replies that the post presents a new release it can't identify yet, and no
search is used. For a series the newest episode counts, so a new season of a running show
still gets its answer. The rule and its word lists are in `src/services/premiere.ts`.

- Markers: Uzbek premyera (premyerasi, prem’yera…), Russian and Uzbek Cyrillic премьера
  (премьеры, премьерный, премьераси…) and English premiere, also as kinopremyera or
  кинопремьера; in the singular, English "new film" or "new movie" and Russian "новый фильм".
- Not markers, because kino captions are noisy: Premier League (Premyer liga, Премьер-лига), the
  prime minister and the PREMIER streaming service; Premiere Pro; "premiered"; TV premieres
  (телепремьера, telepremyera), which come long after a film's release; Uzbek "yangi film" or
  "yangi kino", which channels use for any newly uploaded dub, and the channel name Yangi TV;
  plurals such as "new movies every day"; and hashtags, @accounts and links.
- Only AI answers are checked: confirmed links, caption titles, web pages and subtitles name the
  film themselves. Only a link's platform caption counts; uploads have none.
- A channel may also announce its first showing of an older dubbed film as a "premyera". Those
  answers are withheld too, at no charge. Each withheld answer is logged as "Withheld an older
  AI answer…" with the marker, the release date and the TMDB id, to review how often it happens.
- The [answer cache](#answer-cache) reuses an answer without reading the caption again, so a
  wrong answer cached before this check existed is repeated until it expires or its row is deleted.

### The year in the caption

Kino captions often name the film with its year, as in "🎞️ 30 Days (2026)". When TMDB has no
such title, the caption step finds nothing and the AI answers, but the year still rules films
out. An Instagram reel captioned that way showed Colony (2026), and Gemini answered The Legend of
the Blue Sea, a series that aired in 2016 and 2017.

So when a caption line is a title with a year in brackets, the lines the caption step reads, an
AI answer must have come out within a year of one of those years; a series fits every year from
its first episode to its newest. Years elsewhere in the caption (hashtags, links, @accounts,
running text) don't count. The rule is `captionYearConflict` in `src/services/premiere.ts`.

Captions are often pasted from other posts, though. Another reel's title line said "🎬 Stels
(2025)" while the rest of its caption described a 2023 Chinese drama, and the clip was The Client
(1994): the check held back a right answer. The two cases differ in a way the bot can see. Asked
on their own, both Gemini models named The Client (0.99 and 1.0), while on the Colony reel each
named a different look-alike (Happiness and Train to Busan). So when the year disagrees, only the
other Gemini model can [confirm the answer](#confirmed-ai-answers); the same model is not asked
again, since it can repeat a look-alike. If the other model names the same TMDB title, at 0.90 or
more, the answer is shown and logged as "Kept an AI answer from another year…". Otherwise the bot
replies that the post names another year, and no search is used; that is logged as "Withheld an
AI answer from another year…" with the caption's years, the release dates, the TMDB id and the
second opinion. Both models are asked at once, so this costs no extra request.

## Web image search (optional)

When `VISION_API_KEY` is set, clips that the confirmed registry and caption lookup do
not resolve are searched on the web with Google Cloud Vision web detection, before the
slower local OCR/speech step. Pages that show the same image often name the film with
its year (IMDb, TMDB, Letterboxd, reposts), and the live web index also covers films
that vision models were never trained on.

A web result is source evidence, not visual confirmation, and is accepted only when:

- a page title contains `Title (Year)`, as captions must;
- that title is named by at least two sites, or Google's own description of the image
  (a web entity or best-guess label) names it as well;
- it resolves through the same strict TMDB check as captions, including owner-reviewed
  aliases and episode titles;
- no other supported title resolves to a different film. Conflicts stay unresolved.

The reply says that web pages showing the image name the title, names up to three sites
without linking them, and keeps the scene-not-verified disclaimer. Search failures are
logged and the pipeline continues with the next step.

Setup and cost: enable the Cloud Vision API in a Google Cloud project with billing,
create an API key restricted to that API, and set `VISION_API_KEY`. Keep it separate
from the free-tier Gemini key. Each clip uses up to three billed units (the middle
frames; one for a screenshot). Web detection includes 1,000 free units a month, then
costs about $3.50 per 1,000 units; check current pricing. Cloud Vision quotas are per
minute, not per day, so they limit bursts rather than monthly spend. Set a billing
budget with email alerts to watch costs: budgets alert but do not stop charges.

The bot's own limit does stop them. It counts Vision units in `data/vision-usage.json`,
shared by the bot, `npm run check` and evaluations, and pauses web search for the rest
of the billing month (Pacific Time, as Google bills) once `VISION_MONTHLY_UNITS` is
used. The default is 1000, the free allowance. Raise it to allow paid usage, or set it
to 0 to pause web search. Units are recorded before each request is sent, and an
unreadable count file pauses searching rather than starting again from zero. The
startup log and `npm run check` show this month's usage.
Web search sends those frames to Google Cloud Vision.

`npm run eval -- CASE_ID --web` measures web search on a labeled clip, separately from
visual recognition. It never uses captions or the confirmed-link registry, and reports
`correct`, `wrong`, `unidentified` or `unavailable` along with the candidate page titles.

## Local dialogue and on-screen text

Run `npm run setup:local` on Windows after `npm install`. It downloads a pinned,
checksum-verified Whisper.cpp CPU release, the multilingual small speech model
(about 488 MB), and English/Uzbek Tesseract data (about 11 MB). Everything stays
under ignored `tools/bin/`, `tools/models/`, and `tools/downloads/`. The installer
uses Windows' `tar.exe`; it does not require Python or change system settings.
Runtime extraction never downloads a model or invokes a cloud speech/OCR API.

After confirmed-source and caption lookup fail, the bot reads five frames with
Tesseract and transcribes up to the first 60 seconds of audio using Whisper on the
CPU. Video-only downloads are permitted, and missing audio or extractor failure
does not discard usable frames. OCR and speech have 45-second and 120-second
process limits; temporary files are removed afterward. Observations are bounded,
deduplicated, and supplied as untrusted clues to the existing vision providers.
Hybrid mode therefore sends these extracted clues, as well as frames, to Google.

For title retrieval, put subtitle files and their real TMDB metadata in
`data/subtitles/`; see [catalog setup](data/subtitles/README.md). The initial
catalog is empty. This release does not include an OpenSubtitles account,
subtitle corpus, or web-search service. One distinctive exact quote of at least
ten words, or two separate quotes of at least six words, must match a single
indexed title. Shared quotes remain unresolved. A title/year/id check against
TMDB follows, and the reply retains a subtitle-source disclaimer. OCR/ASR errors
and dubbing differences will cause misses; extracted dialogue is not title proof.

`npm run evidence -- --all` runs local extraction on the three confirmed clips,
excluding captions, saved corrections, and expected titles. It makes no vision
or cloud AI calls. `npm run eval -- CASE_ID --evidence` measures vision with
extracted clues; it uses the configured providers and may consume Gemini quota.
For a local-only test, set `IDENTIFICATION_PROVIDER=ollama` in the command's
environment. `candidateOutcome` records wrong guesses even when publication is
blocked and the overall result is `unverified`.

Initial extraction took 17–20 seconds per clip on this machine. English dialogue
from Cold Mountain was usable; automatic speech-language detection on the Uzbek
clips was unreliable. Evidence-assisted Gemma still guessed incorrectly on all
three clips. These failures are recorded in the
[evidence evaluation notes](docs/superpowers/dialogue-evidence-results-2026-10-29.md).
The publication guard prevents those guesses becoming movie cards; broader title
accuracy remains unresolved. `WHISPER_LANGUAGE=uz` is available for experiments,
but forcing a language is not a verified accuracy fix.

`npm run check` checks local image support, TMDB and Telegram, and sends one tiny
Gemini generation request per configured model, main and fallback (consuming quota),
to detect models that list successfully but reject generation. A success only
confirms quota at check time. Hybrid and Gemini modes require the main Gemini check
to succeed; a failing fallback is reported but does not block. When `VISION_API_KEY`
is set, it also sends one tiny web-detection request (one billed unit) to confirm the
Cloud Vision API and billing are enabled. No Anthropic key is needed.

## Deploy on a Linux server

The bot can run around the clock on a small Linux server (VPS) with Docker. The
`Dockerfile` builds the TypeScript and adds ffmpeg/ffprobe, the newest yt-dlp release,
and Deno, which yt-dlp needs to solve YouTube's JavaScript challenges.
`docker-compose.yml` holds the server's settings, and they override `.env`:

- `IDENTIFICATION_PROVIDER=gemini`: there is no GPU for Ollama. Gemini answers need at
  least 0.90 confidence (`GEMINI_ONLY_MIN_CONFIDENCE`), the bar hybrid mode applies when
  the local model does not agree. Weaker answers are withheld and cost the user nothing.
- `LOCAL_EVIDENCE_ENABLED=false`: Whisper and Tesseract are not installed
  (`npm run setup:local` is Windows-only), so there is no local OCR or speech, and the
  subtitle catalog, which matches that evidence, finds nothing. Gemini gets frames cropped
  to the film, so a caption in the black bars of a repost is not read.
- `DATABASE_PATH` and `VISION_USAGE_PATH` point into the `state` volume at `/app/state`,
  which keeps `bot.sqlite` (balances, Stars payments, search log, language choices, votes) and `vision-usage.json`
  across restarts and redeploys. `data/confirmed-matches.json` and `data/subtitles/` come
  from the image, so edits to them arrive with the next update.
- `YTDLP_PATH`, `FFMPEG_PATH` and `FFPROBE_PATH` point at the image's own tools.

A copy of the PC's `.env` therefore works as it is: its provider, Ollama settings and
Windows tool paths are ignored. To change one of these settings on the server, edit
`docker-compose.yml`.

The Compose file also keeps the bot from crowding out other programs on a shared server:
it may use 1.5 GB of memory and no swap, and when the CPU is busy it gets half the share
of a default container. Re-encoding a clip takes about 300 MB and the bot runs at most two
at once, so normal use stays well under the cap; keep about 1.5 GB of memory free for it.
If the cap is ever reached, the kernel ends the largest process in the container, usually
ffmpeg: that search fails and is not charged. If the bot itself is ended, Docker restarts
it. `docker stats --no-stream` shows its memory use next to the limit.

### Requirements

- A Linux VPS (x86-64 or ARM64) with [Docker Engine and the Compose plugin](https://docs.docker.com/engine/install/).
  No GPU and no open ports: the bot polls Telegram over outbound HTTPS.
- 2 vCPUs and 2 GB of RAM are comfortable. Re-encoding a downloaded clip is the heaviest
  step: on a desktop CPU, a two-minute 1080×1920 clip took 31 s and 260 MB of memory on
  one core, 17 s and 300 MB on two. The bot runs up to two searches at once and each link
  download must finish within 120 seconds, so one slow core risks timeouts on long clips.
- The image is about 1.3 GB. Allow 5 GB of free disk for it, rebuilds and backups.
- Only one bot process may poll Telegram at a time. Stop the bot on the PC before
  starting it on the server; while two run, they knock each other off with
  `409: Conflict` errors in the log.
- YouTube and Instagram often refuse downloads from data-centre IP addresses, so a link
  that works at home can fail on a server. Uploaded clips and screenshots don't depend on
  this; try a few links after deploying.

### First deploy

On the server (a private repository needs a deploy key or access token there):

```bash
git clone https://github.com/AkhrorbekAbdurakhimov/movie_shazam.git
cd movie_shazam
```

Copy `.env` from the project folder on the PC, then run `chmod 600 .env` on the server:

```powershell
scp .env user@your-server:movie_shazam/.env
```

Build the image (a few minutes) and check the credentials. The check sends one tiny Gemini
request per model and, when `VISION_API_KEY` is set, uses one billed Vision unit:

```bash
docker compose build
docker compose run --rm bot node dist/check.js
```

Stop the bot on the PC. If the PC has user balances or payments in `data\bot.sqlite`,
move them now, before the server bot starts. The command copies `bot.sqlite`,
`bot.sqlite-wal` and `vision-usage.json`; leave out any that don't exist. Never copy
`bot.sqlite` without its `-wal` file: after an unclean stop, recent payments may be only
in the `-wal` file.

```powershell
ssh user@your-server mkdir -p movie_shazam/import
scp data\bot.sqlite data\bot.sqlite-wal data\vision-usage.json user@your-server:movie_shazam/import/
```

Then load them into the state volume on the server:

```bash
docker compose run --rm -u root -v "$PWD/import:/import:ro" bot \
  sh -c 'rm -f /app/state/bot.sqlite* && cp /import/* /app/state/ && chown -R node:node /app/state'
```

Start the bot and follow its log:

```bash
docker compose up -d
docker compose logs -f
```

The log shows `Movie Shazam running as @…`, `ready` for yt-dlp, ffmpeg and ffprobe, and
`Identification: gemini; answers need 0.9 confidence or more`. Ctrl+C stops following
the log; the bot keeps running. Send it a screenshot to confirm, and check `/balance`
(or `/stats` as an admin) before deleting `import/`.

### Running and updating

- `docker compose ps` shows whether the bot is running; `docker compose logs --since 1h`
  shows recent output. Logs rotate, so they cannot fill the disk.
- A search that fails unexpectedly is logged as "media handler failed" with the error's
  kind and message. The bot token and API keys in that text are masked
  (`src/services/failure.ts`).
- The bot restarts after a crash or a server reboot. `docker compose stop` stops it until
  `docker compose start`, and `docker compose restart` restarts it.
- `docker compose down` removes the container but keeps the state volume. **Never add
  `-v`**: `docker compose down -v` deletes every balance and payment record.

To update after pushing changes from the PC:

```bash
git pull && docker compose up -d --build
```

A rebuild also fetches the newest yt-dlp release when there is one, so when YouTube or
Instagram links start failing, `docker compose up -d --build` alone updates it. The bot
restarts on every rebuild, even when nothing changed; a search in progress gets up to a
minute to finish. About once a month, pick up security updates for Node, ffmpeg and the
other Debian packages with a full rebuild:

```bash
docker compose build --pull --no-cache && docker compose up -d
```

### Back up the state volume

The state volume holds what users paid for: back it up regularly and keep copies off the
server. The bot stops while the files are copied, so the database is consistent; Telegram
keeps new messages until it is back a few seconds later. `docker compose stop` waits up to
a minute for a search in progress.

```bash
mkdir -p backups
docker compose stop
docker compose run --rm -u root -v "$PWD/backups:/backups" bot \
  tar -czf "/backups/state-$(date +%F-%H%M).tar.gz" -C /app/state .
docker compose start
```

To restore an archive, replacing the current state:

```bash
docker compose stop
docker compose run --rm -u root -v "$PWD/backups:/backups:ro" bot \
  sh -c 'rm -f /app/state/* && tar -xzf /backups/state-YYYY-MM-DD-HHMM.tar.gz -C /app/state && chown -R node:node /app/state'
docker compose start
```

### YouTube links on a server

YouTube asks servers in data centres to sign in ("Sign in to confirm you're not a bot"), so
on a VPS its links fail until the bot has cookies from a YouTube account. Instagram links and
uploads don't need this, and the bot never sends the cookies anywhere but YouTube.

Use a **spare Google account, never your main one**: YouTube may restrict an account that
signs in from a server. The cookies file signs in as that account, so treat it like a password.

1. Export the cookies the way yt-dlp recommends, so the browser never replaces them: open a
   private (incognito) window, sign in to YouTube with the spare account, open a new tab and
   close the YouTube tab, export the youtube.com cookies in Netscape format with a cookies.txt
   extension such as "Get cookies.txt LOCALLY", then close the private window without signing
   out. See yt-dlp's [YouTube cookies guide](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies).
2. Copy the file to the server as `secrets/youtube-cookies.txt` in the project folder:

   ```powershell
   ssh user@your-server mkdir -p movie_shazam/secrets
   scp youtube-cookies.txt user@your-server:movie_shazam/secrets/youtube-cookies.txt
   ```

3. On the server, let only the bot read it (the image runs as user 1000), then apply:

   ```bash
   chown 1000:1000 secrets/youtube-cookies.txt && chmod 600 secrets/youtube-cookies.txt
   docker compose up -d
   ```

The log then shows `YouTube cookies: N youtube.com cookies in /app/secrets/youtube-cookies.txt`.
`secrets/` is ignored by git and kept out of the image; Compose mounts it read-only, and each
download uses its own copy, so the file is never changed.

Cookies stop working after a while. When YouTube refuses again, users are asked to send the
video as a file or a screenshot, and the log says `YouTube refused the server`. Export new
cookies and copy them over the old file; the next download uses them without a restart.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Run with reload on change |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled build |
| `npm run typecheck` | Types only, no output |
| `npm run identify -- <image>` | Identify a local image from the terminal — no Telegram needed |
| `npm run check` | Verify each credential works, before running anything else |
| `npm run setup:local` | Install/check local speech and OCR assets on Windows |
| `npm run evidence -- --all` | Extract local dialogue/OCR from confirmed clips, with no cloud AI calls |
| `npm test` | Unit tests, with no network or media tools |
| `npx tsx tools/verify-media.ts` | Real FFmpeg/yt-dlp checks on generated media: excerpts, audio, film cropping, stream choice; no network |

### Testing without Telegram

The fastest loop for tuning identification. Needs Ollama and/or `GEMINI_API_KEY`, plus `TMDB_ACCESS_TOKEN`:

```bash
npm run identify -- ./screenshot.jpg
```

Pass several frames from the same clip to see how much a second angle helps:

```bash
npm run identify -- frame1.jpg frame2.jpg frame3.jpg
```

## Layout

```
src/
  index.ts              entry point
  bot.ts                Telegram handlers and the recognition pipeline
  config.ts             env loading, validated at boot
  format.ts             Telegram HTML reply building
  i18n.ts               every message users see, in Uzbek, Russian and English
  ratelimit.ts          per-user throttle
  cli.ts                terminal harness for testing identification
  check.ts              credential preflight
  payments.ts           /buy, Stars invoices, /balance, /terms, /paysupport, /refund, /stats
  feedback.ts           👍/👎 buttons under movie cards, vote taps, /wrong
  evaluate.ts           labeled-clip recognition evaluation (npm run eval)
  evidence.ts           offline OCR/speech extraction diagnostic (npm run evidence)
  services/
    confirmed.ts        owner-confirmed source links and caption aliases
    caption-match.ts    explicit "Title (Year)" and episode captions
    local-evidence.ts   local Tesseract OCR and Whisper speech
    subtitle-match.ts   local subtitle catalog lookup
    web-match.ts        optional web image search (Cloud Vision)
    vision-budget.ts    monthly Cloud Vision unit limit
    ledger.ts           free searches, credits and payments (SQLite)
    answer-cache.ts     answers reused when the same link is sent again (SQLite)
    user-languages.ts   the language each user picked with /language (SQLite)
    votes.ts            movie cards sent and users' 👍/👎 votes on them (SQLite)
    pricing.ts          credit packs, checkout rules and balance messages
    identify.ts         Ollama / Gemini vision → title + confidence
    publication.ts      when a vision result may be shown
    premiere.ts         premiere captions against the AI answer's release date
    media.ts            video download, frame extraction, image uploads
    media-tools.ts      yt-dlp / ffmpeg / ffprobe discovery
    scene-crop.ts       finds the film inside letterbox bars
    tmdb.ts             movie / TV metadata lookup
    *.test.ts           unit tests (npm test)
tools/                  local setup, OCR worker, real-media checks
eval/                   labeled clips and model-comparison results
data/                   confirmed matches and the subtitle catalog
Dockerfile              server image: Node, ffmpeg, yt-dlp, Deno
docker-compose.yml      server settings and the state volume
```

## Roadmap

### Recognition evaluation

User-labeled clip cases are kept in `eval/cases.json`. These are evaluation data;
the bot does not use them as a title lookup or expose expected answers to models.
List cases without network calls with `npm run eval -- --list`. Run a case with
`npm run eval -- india-story-2026`; this downloads the clip and calls the configured
providers, consuming their quotas. Outcomes are `correct`, `wrong`, or
`unidentified`, or `unverified` for local-only/outage diagnostics. `candidateOutcome`
separately records whether the actual candidate was correct or wrong. Wrong answers, abstentions, and unverified local fallbacks exit with status 1: abstaining
is safer but does not demonstrate recognition. Exact title/alias and release-year
matching is used, so inspect results for legitimate alternate titles.

The India Story (2026), TMDB 1682974, is the first user-labeled case. The previous
local guesses were wrong and the updated hybrid mode abstained; recognition of
this film is still an open accuracy issue. As of 2026-12-09, Instagram refuses
anonymous access to this post, so the case cannot be downloaded without a login.
`glass-onion-2022` is a second user-confirmed case. A blind local run reproduced
the incorrect `The Matrix (1999)` answer at 0.95 self-reported confidence. The
confirmed-link and Uzbek-caption corrections are deliberately excluded from this
visual evaluation.

In the [2026-12-09 hybrid evaluation](docs/superpowers/gemini-hybrid-eval-2026-12-09.md),
Gemini identified `glass-onion-2022` and `cold-mountain-2003` correctly and blind
(0.98–0.99), with and without local evidence. The original video pipeline gave the
same answers, so these well-known films show no accuracy gain from the newer video
input. These were single runs; the earlier local-only Gemma answers on both clips
were wrong.

`ghost-soldier-2026` is the bot's first live-test miss: a reel of a film released
after the models, which Gemini answered with an older film at 0.90 or more. The
[2026-12-10 model comparison](docs/superpowers/gemini-model-choice-2026-12-10.md)
ran `gemini-3.6-flash`, `gemini-3.8-flash` and `gemini-3.5-flash-lite` on the three
downloadable cases. 3.6 Flash identified both older films but named another wrong film
at 0.95 for Ghost Soldier. Flash-Lite gave no wrong answer: it identified Cold Mountain
and abstained on the other two. 3.8 Flash answered no request that day: Google reported
high demand, or the request timed out. 3.6 Flash stayed the main model and Flash-Lite
became the fallback.

The [local model comparison](docs/superpowers/local-model-comparison-2026-10-29.md)
records Gemma 4B and Qwen3-VL 8B results on six saved clips. Neither identified the
one user-confirmed film correctly. Qwen was not promoted; the local default remains
Gemma 4B. Fixing episode-caption lookup improves source-clue retrieval, but does
not demonstrate improved visual recognition.

- [x] **V1** — screenshot → movie details
- [x] **V2 basic** — video upload and ffmpeg frame extraction, bounded background jobs
- [ ] **V2 durable processing** — persistent job queue and restart recovery
- [x] **V3 extraction** — local Whisper speech and Tesseract OCR; local subtitle matcher
- [ ] **V3 retrieval coverage** — populate subtitle catalog and evaluate dubbed dialogue; external subtitle-provider integration remains unimplemented
- [x] **V4 basic** — public Instagram / YouTube link ingestion with yt-dlp
- [x] **Web image search** — optional Cloud Vision web detection with strict TMDB resolution; not yet measured on labeled clips
- [x] **V5 first step** — answer cache by video link (`ANSWER_CACHE_DAYS`)
- [x] **Live accuracy** — 👍/👎 votes under every card; `/stats` shows the share right per source and `/wrong` the links to correct
- [ ] **V5** — result caching by perceptual hash

### Notes for the next stages

**V2 durable processing** can use BullMQ + Redis to preserve jobs across restarts.
The current bot uses long polling and starts bounded work outside the update
handler. A webhook deployment should persist and deduplicate updates before
acknowledging them.

**V3 retrieval coverage** is the next recognition task. Local extraction and exact
subtitle matching now exist, but the empty catalog cannot identify films. Add
subtitle files with known provenance and evaluate quote coverage before enabling
an external service. Transcription errors and dubbed dialogue require separate
measurement.

**V5** matters more than it looks. Viral clips repeat enormously — the same scene
will arrive hundreds of times. Hashing frames and caching the result keeps most of
that traffic off the API entirely. The answer cache already covers the same link sent
again; perceptual hashes would extend it to uploads and reposts of a clip under other links.
