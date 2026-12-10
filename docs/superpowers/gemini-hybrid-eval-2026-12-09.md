# Hybrid recognition evaluation — 2026-12-09

Gemini identified both downloadable owner-confirmed clips correctly and blind, with and without local OCR/speech clues. The original video pipeline produced the same correct answers, so these runs show no accuracy gain from the 2026-12-09 video-input changes. They do establish that blind recognition of these two films works with Gemini, which earlier records had not shown: the earlier failures on these clips came from local-only Gemma runs and a Gemini outage, not from Gemini answers.

## Method and evidence limits

Configuration: `IDENTIFICATION_PROVIDER=hybrid`, Gemini `gemini-3.6-flash`, Ollama 0.40.20 with `gemma3:4b`. Each case ran once with `npm run eval -- CASE_ID` (visual-only) and once with `--evidence` (frames plus local OCR/speech clues, as in the bot). Captions, the confirmed-link registry and expected titles were withheld as usual. To separate the effect of the new video input (720p-class stream choice, 10 fps excerpt within a 1280-pixel box, frames cropped to the film), the visual-only runs were repeated once with the original `media.ts`, `identify.ts` and `evaluate.ts` temporarily restored. Six Gemini requests were used in total.

These are single runs on two well-known films with recognisable lead actors. They are observations, not an accuracy benchmark, and say nothing about lesser-known or recent films.

| Case | New pipeline, with local evidence | New pipeline, visual-only | Original pipeline, visual-only |
|---|---|---|---|
| Glass Onion (2022), owner-confirmed | Correct, 0.98, 51 s | Correct, 0.98, 16 s | Correct, 0.98, 133 s |
| Cold Mountain (2003), owner-confirmed | Correct, 0.98, 28 s | Correct, 0.99, 16 s | Correct, 0.99, 24 s |

Times are wall-clock per run, including download, local evidence extraction where used, and model calls. They were not controlled for network or model-load state.

## Findings

- Gemini named the lead actors (Dave Bautista; Jude Law, Natalie Portman, Nicole Kidman) and described the matching scenes, such as Miles Bron's puzzle box. Self-reported confidence was 0.98–0.99 in every run.
- Gemini's confidence was at least 0.90 in every run, so the local Gemma answer was not needed, and the new code cancelled the local request. The earlier recorded failures on these clips, `The Matrix (1999)` and `The Sixth Sense (1999)`, were local-only Gemma answers.
- The new pipeline cropped the film area in both clips: Glass Onion uses black bars, Cold Mountain white bars and a white caption box. The original pipeline sent uncropped frames from a 406×720 excerpt and still answered correctly, so these clips cannot show whether the input changes improve accuracy. Harder cases (lesser-known or recent films, low-resolution sources) are needed to measure that.
- The original pipeline's Glass Onion run took 133 s against 16 s for the new one. The original code waits for Ollama before asking Gemini; a single run cannot separate that wait, including any model loading, from download time.
- `india-story-2026` could not be evaluated. Instagram now refuses anonymous access to that post (yt-dlp: "Instagram API is not granting access"), with the original and the new code alike.

## Fallback model check

`GEMINI_FALLBACK_MODEL` was added the same day, first defaulting to `gemini-3.5-flash-lite`. To confirm that candidate fallback models accept the full request (five images, JSON schema, low thinking) and to compare their recognition, each was run as the main model with no further fallback, visual-only, once per clip.

| Model, visual-only | Glass Onion (2022) | Cold Mountain (2003) |
|---|---|---|
| `gemini-3.6-flash` (main, from the table above) | Correct, 0.98 | Correct, 0.99 |
| `gemini-3.5-flash` (default fallback after this comparison) | Correct, 0.98 | Correct, 0.98 |
| `gemini-3.5-flash-lite` (first default fallback) | Abstained | Correct, 0.95 |

Flash-Lite abstained on Glass Onion, describing the stylized reel as AI-generated content, and named no wrong title. `gemini-3.5-flash` matched the main model on both clips. Flash-Lite models usually get higher free-tier request limits than full Flash models, so the choice trades recognition against how many requests the fallback can serve; check current quotas in AI Studio. The project owner chose recognition, and the default fallback became `gemini-3.5-flash`. Two clips cannot rank the models in general. Repeat with `GEMINI_MODEL=MODEL GEMINI_FALLBACK_MODEL= npm run eval -- CASE_ID`.

Update, 2026-12-10: Google retired `gemini-3.5-flash` and now routes its requests to `gemini-3.6-flash`, so this fallback no longer backed anything up. The default fallback is now `gemini-3.5-flash-lite`; see [the model comparison](gemini-model-choice-2026-12-10.md).

Raw results are in `eval/gemini-hybrid/2026-12-09/`. Repeat with `npm run eval -- glass-onion-2022` (add `--evidence` for local clues); each run consumes Gemini quota.
