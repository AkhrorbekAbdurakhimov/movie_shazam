# Dialogue evidence results — 2026-10-29

The publication guard now withholds unsupported local-only/outage movie cards even at confidence 1.0. Hybrid HTTP 429 failures retain local diagnostics without retrying the exhausted quota. Confirmed-source, caption and validated local-subtitle paths remain separate.

Local setup: official Whisper.cpp v1.9.2 Windows CPU executable, multilingual small model, Tesseract.js 7.0.0 with local English/Uzbek fast models. The installer pins SHA-256 values, and runtime has no model downloads or new cloud API. Speech uses six CPU threads and greedy decoding, avoiding contention for GPU model memory. OCR and speech subprocesses run concurrently with independent timeouts and cleanup.

Each confirmed clip was downloaded, bounded to five frames and 60 seconds of 16 kHz mono PCM audio, and processed without caption text, the confirmed-source registry, or expected titles. Timings include download/preparation and extraction. These are observations from single runs, not a general benchmark.

| Case | Extraction time | OCR lines | Speech segments | Automatic language | Evidence-assisted Gemma candidate | Result |
|---|---:|---:|---:|---|---|---|
| The India Story (2026) | 20.3 s | 19 | 1 | Armenian (`hy`) | Dehqon (2018) | Wrong; publication blocked |
| Glass Onion (2022) | 18.8 s | 22 | 20 | Azerbaijani (`az`) | The Matrix (1999) | Wrong; publication blocked |
| Cold Mountain (2003) | 17.2 s | 8 | 32 | English (`en`) | The Sixth Sense (1999) | Wrong; publication blocked |

Cold Mountain's extracted English includes a usable line, “I need to believe you mean no harm.” Uzbek transcription/language detection was unreliable, and OCR included scene clutter alongside visible captions. No claim of improved title accuracy is justified: all three evidence-assisted local candidates were wrong. Their `candidateOutcome` values remain `wrong` even though the publication outcome is `unverified`.

All three local subtitle lookups returned no match because the catalog is empty. No lookup entries were seeded with evaluation answers. Real subtitle files, corpus coverage, and dubbed-language evaluation remain the next required work for source-backed title retrieval.

Ignored local diagnostics: `tmp/evidence-runs/*.json` for extraction and `*-recognition.txt` for evaluated candidates. Repeat extraction with `npm run evidence -- --all`. Repeat recognition with `npm run eval -- CASE_ID --evidence` and `IDENTIFICATION_PROVIDER=ollama`; other provider modes can consume cloud quota.

Additional real-media checks generate clips using the installed FFmpeg. They cover audio truncation at 60 seconds, no-audio videos, five-frame extraction at low frame rate, and rejection of a 147-second clip. The low-frame-rate fixture exposed JPEG color-range and end-seek problems; explicit full-range JPEG output and frame-rate-aware seek clamping fixed both. `npx tsx tools/verify-media.ts` passes on this machine.

The user-reported YouTube Short `Rb0eNLLTfHk` has a reported duration of 147 seconds and exceeds the existing 120-second input limit. It was not silently trimmed or treated as a recognition failure. The bot's no-download message now explicitly mentions that Shorts can exceed the limit.

Historical policy note: a subsequent user clarification requested automatic cropping inside the bot. The automatic-excerpt change now analyzes the beginning of longer sources instead of rejecting their duration. See `plans/2026-10-29-auto-excerpts.md`; the input-duration rejection described above records the earlier extraction stage, not the current bot behavior.

Final verification: 59/59 tests passed, TypeScript build passed, and the actual-media integration passed. Independent review exposed partial quote overlap, overly generic long dialogue, and a missing nested-SRT ignore pattern. All three were corrected after reproducing failures; no findings were deferred. The common-word filter is an English/Uzbek precision heuristic, not a universal distinctiveness guarantee. The subtitle-source disclaimer remains required.
