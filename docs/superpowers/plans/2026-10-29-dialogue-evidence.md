# Dialogue Evidence Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task by task, with test-driven-development and final independent review.

**Goal:** Replace unsupported local cards with bounded local speech/text evidence and source-backed subtitle retrieval.

**Architecture:** Prepare optional audio alongside frames; run offline extractors only after confirmed/caption lookup; retrieve from owner-supplied local subtitles; otherwise supply untrusted observations to existing providers. Keep diagnostics separate from publication.

**Tech Stack:** TypeScript/Node, Whisper.cpp CPU, Tesseract.js, local SRT manifest, existing TMDB API.

**Spec:** docs/superpowers/specs/2026-10-29-dialogue-evidence-design.md

## Constraints and review focus

No history writes/deployment. Existing initial uncommitted workspace must be preserved; no Git base exists for skill history scripts. Track progress here instead. Missing assets/audio must not break existing recognition. Runtime stays offline for extraction. Reject subtitle path escapes and ambiguous matches. Bound subprocess/worker time, audio and text sizes. Never publish tentative local results or treat guesses as evaluation truth.

## Tasks

- [x] 1. Publication guard: regression for high-confidence tentative/outage/local-only guesses; shared policy in bot and CLI. Keep diagnostics available.
- [x] 2. Local evidence: tests for noisy/empty/bounded OCR/ASR output and prompt handling; install pinned CPU Whisper assets and local OCR data; implement extraction with timeouts/cleanup and optional media audio.
- [x] 3. Subtitle retrieval: failing tests for distinctive evidence, ambiguous/common lines and path escapes; implement bounded local SRT manifest matching and source attribution. Bot cross-checks title/year/id in TMDB.
- [x] 4. Integration and evaluation: wire caption-first pipeline and diagnostic CLI, add the confirmed Cold Mountain case, run actual extraction on all three confirmed clips. No seeded answer lookup in extraction evaluation.
- [x] 5. Verify suite/build, document setup/limits and measured results, obtain independent review and fix material findings. Stop ready to commit.

Interfaces: Task 2 exports LocalEvidence {ocrLines, speechSegments, language?, warnings} and evidencePrompt; media gains optional audio bytes. Task 3 consumes LocalEvidence and returns a unique subtitle reference with quote evidence. Task 4 invokes these after caption lookup and before existing identifyFromFrames; Task 1 supplies canPublishIdentification.

Progress: 56/56 full tests pass; TypeScript build passes; actual media integration passes. Real extraction completed in 17–20 seconds on three clips, and all three evidence-assisted Gemma candidates remain wrong (blocked from publication). Empty subtitle catalog produced no matches. Full results are documented separately.

Final review found three material issues, all fixed in one pass: overlapping subtitle fragments counted twice; generic long dialogue qualified without a content check; nested SRTs were not ignored. New quote regressions failed before fixes. Matcher now requires disjoint matched spans and three distinct content words outside a conservative common English/Uzbek list. Recursive ignore was verified with git check-ignore. Final suite 59/59, TypeScript build and actual media integration all pass. No deferred findings or rejected review findings remain; no commits/push/deployment performed.

Implementation decisions: native Whisper.cpp instead of Python (Python absent); CPU and greedy decoding bound runtime/GPU contention at a possible transcription-quality cost. Pinned asset installer uses Node and Windows tar; nested legacy PowerShell lacked required modules. No Git-based skill scripts or commits are used because no history writes are authorized. Actual integration exposed low-FPS/color-range extraction bugs; explicit full-range JPEG format and frame-rate-aware last-frame clamping were verified against the failing fixture. User's 147-second YouTube Short exceeds the unchanged 120-second input limit.
