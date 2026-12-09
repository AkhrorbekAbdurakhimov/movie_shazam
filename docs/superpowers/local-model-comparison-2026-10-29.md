# Local recognition comparison — 2026-10-29

Decision: keep Gemma 3 4B configured. Qwen3-VL 8B Instruct was downloaded and tested, but did not demonstrate improved recognition on the labeled cases. Increasing Gemma's context alone did not resolve its errors. No cloud AI calls were used in this comparison.

## Method and evidence limits

Each run used the same five saved JPEG frames per clip, the production recognition prompt and JSON schema, temperature 0, and no captions or expected answers. Requests ran serially on an RTX 3060 12 GB, with 32 GB system RAM. Ollama was version 0.40.12. These are single-run observations on six selected clips, not an accuracy benchmark representative of arbitrary films.

The India Story (2026) is the only user-confirmed positive label. The user rejected Unfaithful for the second clip; a different answer there is not automatically correct. Other labels are provisional, caption-derived, or unknown and are not counted as correct identifications.

| Case | Gemma 4B, context 4096 | Gemma 4B, context 8192 | Qwen3-VL 8B Instruct, context 8192 |
|---|---|---|---|
| The India Story, user-confirmed | Dushman (2019), wrong | Zindagi Gulzar (2014), wrong | Kalki (2023), wrong |
| User-rejected Unfaithful clip | Unfaithful (2002), repeats rejected answer | Uncut Gems (2019), unverified | Upgrade (2018), unverified |
| Provisional Pain & Gain clip | Fast & Furious 9 (2021) | Fast & Furious 9 (2021) | Central Intelligence (2018) |
| Provisional Narnia clip | Lion, Witch and Wardrobe (2005) | Lion, Witch and Wardrobe (2005) | Lion, Witch and Wardrobe (2005) |
| Unknown historical clip, uploader code 185 | The Khan (2015) | The Khan (2015) | Legend of the White Snake (2021) |
| Caption-derived Cupertino clip | Succession (2018) | Succession (2018) | The Dropout (2022) |

Gemma returned self-reported confidence 1.0 on the labeled errors. Qwen reported 0.95 on the wrong India Story answer and 0.99 on its unverified Upgrade suggestion. Raising the confidence threshold cannot establish accuracy.

Gemma used 1735 prompt tokens in these runs, below either context limit. Qwen used approximately 5535 tokens and occupied 6,639,017,000 bytes of VRAM with all model memory on the GPU. Qwen's first case took 36 seconds including 12.8 seconds loading; subsequent cases took about 10–11 seconds. Gemma's later 8192-context cases took about 6–7 seconds; one 4096-context case took 2.3 seconds. These runs did not control for cache state and are not an uncached speed benchmark.

Raw parsed responses and timing records are in `eval/local-model-comparison/2026-10-29/`. The harness is `eval/compare-local-model.ts`; it requires the saved frames under the ignored `tmp/` paths listed in that script. Run `npx tsx eval/compare-local-model.ts MODEL CONTEXT` to repeat on this workspace. It writes results under `tmp/ollama-eval/results/`, forces local-only inference, and never supplies case labels to the model. Qwen's installed model digest is `70e58e37beb15464e19aa903dedb2cba828b89c0fb186f75ff2738c7347b96eb`.

## Implemented follow-up

The rejected clip's current public caption explicitly names `Accused: Megan’s Story (2024)`. The old caption resolver treated this as one title and missed the series/episode relationship. The new resolver validates the exact series name, exact episode name, and episode air year. A live TMDB read resolved series 202097, season 2, episode 8, aired December 3, 2024; the series premiered in 2023. The end-to-end resolver used nine TMDB reads and no AI calls.

The bot now shows this as a caption-sourced episode match, retains the visual-verification disclaimer, and labels series details separately. This is source-clue retrieval, not proof of improved Ollama recognition. Caption errors remain possible. No guessed answer was added to the confirmed registry or used as evaluation ground truth.

The resolver rejects wrong episode years, non-exact episode names, unrelated series, and multiple matching series. Catalog scanning is bounded to three series and three seasons each, with season start years limited to the episode year or preceding year; older/missing dates remain unresolved. Each TMDB request has a 10-second timeout.

Validation: focused tests were observed failing on the missing episode resolution before implementation. After implementation, all 39 tests and the TypeScript build passed. Independent code review found no actionable issues in the episode-caption change. No commits, pushes, or deployment were performed.
