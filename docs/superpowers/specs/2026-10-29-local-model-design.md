# Local recognition accuracy comparison

The user delegated choices and execution. The goal is fewer incorrect local suggestions during Gemini outages, with no additional cloud service fees.

Compare the existing Gemma 3 4B model with Qwen3-VL 8B Instruct. Qwen is the chosen first experiment because its roughly 6.2 GB quantized package leaves more room for vision processing and context than the 8.2 GB Gemma 12B alternative on a 12 GB GPU. Hardware fit and accuracy must be measured, not assumed.

Run the same five saved frames per case through the same production prompt and JSON schema. Exclude captions, reference pages, confirmed-link registry, and expected answers. Use serial requests, explicitly controlled context, and raw response/timing records. Compare the original 4096 context baseline and an 8192-context control before attributing changes to model family.

The India Story is user-confirmed ground truth. Unfaithful is a user-rejected answer; a different guess on that clip is not automatically correct. Other model-generated identifications remain provisional. Caption-sourced labels are tracked separately from user confirmation.

Promote a replacement only if the measurements show a useful improvement. Keep local fallback answers explicitly unverified. Preserve the current model and report limitations if the replacement does not improve the observed outcomes.

Deliverables: model installed locally, comparison records and human-readable findings, measured configuration decision, regression checks for any new inference settings, full existing test/build verification. No commits, pushes, or deployment.
