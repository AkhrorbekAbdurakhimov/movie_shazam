# Local Model Comparison Implementation Plan

Goal: reduce incorrect local suggestions, especially the user-rejected Unfaithful result.

Architecture: compare Gemma 3 4B with Qwen3-VL 8B Instruct using identical saved frames, prompts, and output schemas. Keep labels outside prompts. Use only local inference; no cloud calls during comparison. Promote a model only if the observed results justify it; preserve unverified fallback labeling.

Authorization: user delegated implementation choices with "choose and proceed". No commits, pushes, deployment, or history changes are authorized.

- [x] Download Qwen3-VL 8B Instruct and validate local image support.
- [x] Capture the rejected clip and baseline results alongside existing cases.
- [x] Run models serially to avoid competing for 12 GB VRAM; record timings and raw outputs.
- [x] Distinguish user-confirmed labels, excluded wrong titles, and provisional model predictions. Do not present provisional labels as ground truth.
- [x] Apply the measured choice: retain Gemma; implement the episode-caption follow-up after observing the missing-resolution regression fail.
- [x] Run full tests/build and review changes; report accuracy limits and remaining failures.

Review focus: malformed JSON, model hallucinations despite high confidence, missing/unknown release year, episode titles versus series titles, GPU memory contention and inference timeout.

Workspace ruling: this comparison uses the existing task workspace and ignored temporary media. The repository contains uncommitted initial files; no Git history operations will be used to create an isolation base.

Baseline: Gemma 4B, 4096 context, repeated Unfaithful (2002) with confidence 1.0; missed the one user-confirmed title. 8192 context changed the rejected clip guess to Uncut Gems (2019), which is still unverified. Prompt token counts were 1735, so these cases were not demonstrably context-truncated.
Spec: docs/superpowers/specs/2026-10-29-local-model-design.md

Measured decision: Qwen also missed The India Story and guessed Upgrade for the rejected clip. Do not promote it. Keep Gemma configured; neither experiment demonstrates improved visual accuracy.

Evidence-led follow-up: the rejected clip caption names a series and episode, a format the current caption resolver misses. Add exact episode-name and air-year validation under an exact series title, returning a caption-sourced series reference. Bound lookups, reject ambiguous matches, and preserve the source disclaimer. This improves source-clue retrieval without claiming local visual accuracy improved.

Completed: live caption lookup returned Accused, series 202097, S2E8 Megan's Story (2024), using nine TMDB reads and zero AI requests. All 39 tests and the TypeScript build passed. Independent review found no actionable issues. Full comparison records and limitations are in docs/superpowers/local-model-comparison-2026-10-29.md. Visual recognition of the user-confirmed India Story remains unresolved.
