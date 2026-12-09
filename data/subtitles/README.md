# Local subtitle catalog

`index.json` starts empty. No film dialogue, expected evaluation answers, or inferred movie labels are bundled into the retrieval catalog.

Place UTF-8 SRT files in this directory (or its subdirectories), then add their actual TMDB metadata to `index.json`. Example shape, with placeholder values to replace:

```json
[
  { "id": 123, "type": "movie", "title": "Your film's exact TMDB title", "year": 2022, "file": "your-film.srt" }
]
```

`id` and `type` must identify that film/series in TMDB. `year` is its release/premiere year. For TV, supply the series reference even if the subtitle file belongs to a particular episode. Only files inside this directory are allowed; absolute paths, parent traversal and symlinks/junctions leading outside it are rejected. SRT contents are ignored by Git.

The limits are 50 entries, 2 MB per subtitle file, 20 MB combined, and a 64 KB manifest. A distinctive exact quote of at least ten words or two non-overlapping quotes of six words each must occur in exactly one title. Repeated OCR text does not count twice; matched subtitle spans cannot overlap. The evidence must also contain at least three distinct words of five or more characters outside a common English/Uzbek word list. This is a conservative heuristic, not a universal test of distinctiveness. The bot verifies the selected title/year/id in TMDB before replying with a subtitle-source disclaimer. A matching subtitle line does not independently establish the scene identity.

The current matcher does not translate or fuzzily align dubbed speech. Use subtitles in the spoken/visible language and inspect transcription quality. Do not add a transcript generated from a test clip with its expected label and then count that as blind recognition success. New corpus matches should be evaluated separately from visual-only and caption-source outcomes.
