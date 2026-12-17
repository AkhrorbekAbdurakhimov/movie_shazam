# Gemini model choice — 2026-12-10

Google retired `gemini-3.5-flash`, the default `GEMINI_FALLBACK_MODEL`. Its deprecations page says the model "is no longer available" and that its endpoint routes requests to `gemini-3.6-flash`, the main model, so the fallback no longer protected anything. `gemini-3.6-flash`, `gemini-3.8-flash` and `gemini-3.5-flash-lite` were compared on the labeled clips that can still be downloaded. The main model stays `gemini-3.6-flash`, and the fallback default is now `gemini-3.5-flash-lite`. `gemini-3.8-flash` could not answer a single request that day.

## Method and evidence limits

Each model ran `npm run eval -- CASE_ID` once per clip, visual-only as on the server (no local evidence), with `IDENTIFICATION_PROVIDER=gemini`. `GEMINI_FALLBACK_MODEL` was set to the model under test, so no other model could answer. `GEMINI_ONLY_MIN_CONFIDENCE=0` kept the raw top candidate, which was then scored at the server's 0.90 bar: a right answer at or above the bar is *correct*, a wrong one is a *confident wrong* answer, and anything below it is withheld. Expected titles, captions and the confirmed-link registry were withheld from the models as usual.

The clips were `glass-onion-2022`, `cold-mountain-2003` and the new `ghost-soldier-2026`, the reel from the bot's first live test that `gemini-3.6-flash` answered as The Beekeeper (2024). Ghost Soldier premiered on 2026-11-04, after these models were released, so abstaining is the best a model can do there. `india-story-2026` still cannot be downloaded without an Instagram login.

Latency is the Gemini request alone, logged by wrapping `fetch` outside the bot (`NODE_OPTIONS=--import`), so downloads are not included. Cost uses the response's token counts and the paid Standard prices on the pricing page that day. Thinking tokens are billed as output. Every request had about 5,800 input tokens: five frames plus the prompt. 3.6 Flash and 3.8 Flash cost $0.75 per 1M input tokens and $3.75 per 1M output tokens until 2026-12-31, and $1.50 and $7.50 from 2027-01-01. 3.5 Flash-Lite costs $0.30 and $2.50, with no change announced.

These are single runs on three clips: observations, not a benchmark. The bot asks for `temperature: 0`, but Google's [What's new in Gemini 3.6 Flash and 3.5 Flash-Lite](https://aistudio.google.com/docs/whats-new-gemini-3.6) page says both models ignore it, so repeated runs can give different answers.

## Results

| Model | Glass Onion (2022) | Cold Mountain (2003) | Ghost Soldier (2026) | Correct at 0.90 | Confident wrong | Gemini latency | Cost per request, now → from 2027-01-01 |
|---|---|---|---|---|---|---|---|
| `gemini-3.6-flash` | Correct, 0.98 | Correct, 0.99 | **Wrong: Hounds of War (2024), 0.95** | 2 of 3 | 1 | 4.5–20.6 s | $0.005–0.010 → $0.011–0.021 |
| `gemini-3.8-flash` | No answer | No answer | No answer | 0 of 3 | 0 | none answered | same prices as 3.6 Flash |
| `gemini-3.5-flash-lite` | Abstained | Correct, 0.95 | Abstained | 1 of 3 | 0 | 3.2–4.1 s | $0.0019 → $0.0019 |

- **3.6 Flash** named the lead actors in both well-known films, as on 2026-12-09. On Ghost Soldier it named Frank Grillo and Hounds of War (2024) at 0.95. In the live test it said The Beekeeper (2024). Both answers were wrong, and both passed the 0.90 bar. That reel was the slowest and most expensive request: 1,470 thinking tokens and 20.6 s, against 157–218 thinking tokens and 4.5–10.0 s for the others.
- **3.5 Flash-Lite** made no confident wrong answer. It abstained on Ghost Soldier ("generic action scenes with unknown actors"). On Glass Onion it named Dave Bautista but called the stylised reel AI-generated and abstained, as it did on 2026-12-09. It reported no thinking tokens, wrote 51–93 output tokens, and was the fastest.
- **3.8 Flash** answered nothing. Between 10:56 and 11:08 UTC, seven of its ten image requests got HTTP 503 "This model is currently experiencing high demand" within 1–5 s. The other three got no response before the bot's 90-second timeout. Two tiny text requests also got 503, while 3.6 Flash answered the same text request. One timed-out request was sent without `temperature`, so that parameter did not cause the failures.

Raw results are in `eval/gemini-models/2026-12-10/`.

## Choice

- **Main: `gemini-3.6-flash`, unchanged.** It answered every request and identified both well-known films. Its known weakness is films newer than the model. The premiere check withholds such answers only when the post announces a premiere.
- **Fallback: `gemini-3.5-flash-lite`.** It is a different model with its own quota. It answered every request in about 4 s and gave no confident wrong answer; it abstained where 3.6 Flash was wrong. It costs less, and its price does not double. It finds fewer films (it missed Glass Onion). It is asked only when 3.6 Flash is out of quota or overloaded, and an abstention there is safe: the user is not charged. On 2026-12-09 the owner chose recognition for the fallback (`gemini-3.5-flash`). That model is gone, and 3.8 Flash, which Google calls its most intelligent Flash model, could not answer at all that day.
- **Not `gemini-3.8-flash` for now.** It costs the same as 3.6 Flash before and after 2027-01-01, and its recognition is unmeasured. Repeat this comparison when it answers, for example: `IDENTIFICATION_PROVIDER=gemini GEMINI_ONLY_MIN_CONFIDENCE=0 GEMINI_MODEL=gemini-3.8-flash GEMINI_FALLBACK_MODEL=gemini-3.8-flash npm run eval -- ghost-soldier-2026`.
- **Cost.** At these token counts, 1,000 vision requests cost about $5–10 with 3.6 Flash, and $11–21 from 2027-01-01. With Flash-Lite they cost about $2. Free-tier requests are not charged, but each model's free quota applies. Making Flash-Lite the main model would cut cost and confident wrong answers, but it would also miss well-known films such as Glass Onion.

Startup now logs a warning when `GEMINI_FALLBACK_MODEL` names `GEMINI_MODEL`: such a fallback is never asked. The warning compares names only. It cannot see that Google routes a retired name to another model, as with `gemini-3.5-flash`.

## Follow-ups (not done)

1. A timeout does not reach the fallback. Only HTTP 429 and 500–504 count as unavailable. When a model hangs, as 3.8 Flash did three times, the user waits 90 s for an error and the fallback is never asked.
2. The bot sends `temperature: 0`. The same Google page says 3.6 Flash and 3.5 Flash-Lite ignore it, that "in future model generations" it returns HTTP 400, and that it should be removed from all requests. The bot does not treat HTTP 400 as an outage, so on such a model every request would fail and the fallback would not be asked either.

Update, 2026-12-10: both are done. A main model that gives no answer within 45 s, including its retry, now counts as unavailable, and the fallback is asked with its own 45 s. Gemini requests no longer set `temperature`.

Update, 2026-12-17: a live search failed that morning, and from the server 3.6 Flash then gave no answer within 45 s to two tiny requests in a row while 3.5 Flash-Lite answered in 0.3 s. Both models are now asked at once: the main model's answer is used if it comes within 30 s, otherwise the first answer either model gives. Asking both adds Flash-Lite's cost, about $2 per 1,000 vision requests, to every search.
