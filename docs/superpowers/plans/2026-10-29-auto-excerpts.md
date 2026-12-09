# Automatic video excerpts

User clarified the bot must automatically crop long inputs, not require manual file trimming. Use the first two minutes by default and disclose the excerpt. Preserve <=20 MB uploaded files, supported public URLs, live-stream rejection, output-size validation, subprocess timeouts, temporary cleanup and local speech's separate 60-second cap. No history writes or deployment.

- [x] Reproduce the old rejection with a 147-second synthetic upload, including a distinct scene after 120 seconds that must not appear in sampled frames.
- [x] Public links: request only the first 119.9 seconds with yt-dlp/FFmpeg and bounded output encoding; retain original duration for provenance. Avoid whole-source size filters that wrongly reject a small excerpt of a large source.
- [x] Uploads: accept long files within 20 MB and bound frame sampling to the first 120 seconds without re-encoding the entire source. Return explicit excerpt metadata.
- [x] Remove the bot's duration pre-rejection, explain first-two-minute behavior, and notify users when a known longer source is excerpted.
- [x] Verify synthetic short/silent/long media, actual reported YouTube URL, full tests/build and independent review. Update setup/help documentation, retaining older evaluation results as historical.

Verification so far: regression initially failed on old 147-second upload rejection. Synthetic media now verifies all five frames are blue from 0–120 seconds, excluding the red 120–147-second scene. The real YouTube URL returns five frames, 1,920,078 audio bytes, original duration 147 and analyzed end 120, with trimmed=true. Full 59-test suite and TypeScript build pass. Full YouTube info JSON was 4.2 MB and exceeded the earlier metadata read bound; small before_dl metadata files now retain duration/title/caption without reading the full format catalog. No cloud AI or Telegram messages were sent for testing.

Final review: independent reviewer found no actionable issues and independently passed the 59 tests, TypeScript build and synthetic media integration. A real Instagram regression also returned five frames from its 93-second clip and preserved the correct Cold Mountain caption lookup (TMDB 2289). Ready to commit the automatic-excerpt change, tests and documentation; no commits, pushes or deployment performed.
