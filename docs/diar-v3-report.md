# Speakers v3 (overlap-aware) - measured report

Branch `diar-v3`, 2026-12-08. Baseline = 2.2.0 `app/diarize.py` ("v2"), new = "v3".

## Test data

AMI corpus, test set, **Array1-01** (one far-field table microphone, 16 kHz), first 15 min of
ES2004a, IS1009a, TS3003a, EN2002a, IS1009b (75 min, 4 people each). References: pyannote
`AMI-diarization-setup` `only_words` RTTMs. Data in `C:\dev\hw2-models\ami-eval` (not in git).
Scorer: `tests/ami_eval.py` (self-written, numpy only, runs in the app's Python):
10 ms frames, no collar, overlap scored, best one-to-one speaker mapping.

- DER = miss + FA + confusion (share of reference speech; 2 talkers = 2x).
- spk = speakers in the reference / found.
- turn = reference changes of speaker between two solo runs (one talker, >= 0.5 s, <= 3 s apart):
  share where the label shown in the transcript differs on the two sides ("several" or nothing
  heard counts as a miss).
- same = same check for two solo runs of the SAME person: share wrongly split (lower = better).
- ovl P/R = frames shown as "כמה דוברים" vs reference frames with >= 2 talkers.
- For v3 DER, an overlap frame carries the voices just before and after it (the UI shows
  "several").

## Results (auto speaker count)

| meeting | method | DER | miss | FA | conf | spk ref/found | turn | same | ovl P | ovl R |
|---|---|---|---|---|---|---|---|---|---|---|
| ES2004a | v2 | 48.7 | 34.1 | 2.7 | 11.9 | 4/8 | 48% | 11% | - | 0% |
| ES2004a | v3 | 28.2 | 20.4 | 3.9 | 3.9 | 4/4 | 61% | 5% | 83% | 37% |
| IS1009a | v2 | 36.6 | 17.9 | 5.4 | 13.3 | 4/11 | 67% | 24% | - | 0% |
| IS1009a | v3 | 27.0 | 12.5 | 4.9 | 9.6 | 4/3 | 56% | 12% | 73% | 66% |
| TS3003a | v2 | 71.9 | 62.4 | 1.1 | 8.4 | 4/4 | 0% | 3% | - | 0% |
| TS3003a | v3 | 23.3 | 16.8 | 1.9 | 4.5 | 4/1 | 0% | 0% | 76% | 10% |
| EN2002a | v2 | 50.6 | 28.6 | 2.9 | 19.0 | 4/16 | 73% | 38% | - | 0% |
| EN2002a | v3 | 25.8 | 15.0 | 2.4 | 8.4 | 4/4 | 73% | 7% | 90% | 75% |
| IS1009b | v2 | 18.2 | 11.2 | 1.8 | 5.2 | 4/5 | 44% | 24% | - | 0% |
| IS1009b | v3 | 12.4 | 8.4 | 1.5 | 2.6 | 4/3 | 61% | 6% | 80% | 74% |
| **mean** | v2 | **45.3** | | | 11.5 | abs err 4.8 | 46% | 20% | | |
| **mean** | v3 | **23.3** | | | 5.7 | abs err 1.0 | 50% | 6% | | |

(DER mean weighted by duration; turn/same = mean over meetings. TS3003a: one person talks 90% of
the 15 min, the others 47 s / 12 s / 1.6 s; v3 finds only the main one.)

With the participant count given (`--num`, the app's "משתתפים" box): v2 mean DER 44.4, v3 25.5
(conf 8.0, turn 53%, same 13%). Giving the count does not help v3 on these meetings (auto is
23.3); it never splits one person into two groups whose voices are alike (centre cosine >= 0.7).

Synthetic Hebrew TTS dialogs (`tests/diar_eval.py`, 7 dialogs, 1-4 voices):
v2 97.0% frames, right count 7/7; **v3 97.2-97.7%, right count 6-7/7** (two runs; the 5-for-4
case is one tiny extra group). With Whisper (`--whisper`), segments right: v3 94.9-100% per dialog.
Voice library (`tests/test_audio_voices_eval.py`): v2 and v3 both 12 right / 0 wrong / 0 missed.

### Owner's 4 complaints, on AMI

- (a) wrong person: confusion 11.5% -> 5.7% of speech.
- (b) one person split: found-speaker error 4.8 -> 1.0 per meeting; same-person split 20% -> 6%.
- (c) overlap: now shown as "כמה דוברים", precision 73-90%, recall 37-75% (10% on the
  monologue meeting); miss (mostly overlap + quiet far speech) 30.8% -> 14.6% of speech (mean of meetings).
- (d) clean turn change kept as one person: turn recall 46% -> 50% only. Misses (earlier run, 3 meetings,
  189 changes): ~28 same label (confusion), ~25 shown as "several" at the boundary, ~11 nothing
  heard. Also: the transcript now cuts a Whisper segment at a speaker change inside it
  (`split_at_turns`, word times, both sides >= 1 s); 2.2.0 gave one label to such a segment.

## Timing (CPU only, AMD Ryzen 5 3600, 6 cores / 12 threads)

| audio | v2 | v3 |
|---|---|---|
| 59 min (4 AMI meetings back to back) | 55 s (1.6%) | 88 s (2.5%) |
| 15 min meetings (mean rtf) | 1.4% | 2.4% |

v3 runs on CPU on every PC (onnxruntime CPU + sherpa-onnx CPU); there is no GPU path, so the
A5000 PC gets the same numbers (depends on its CPU). Target <= 10% met.

## Settings chosen (and why)

- Segmentation: pyannote segmentation-3.0 ONNX, 10 s chunks every **1.25 s** (vs 2.5 s: DER 23.3
  vs 24.4, overlap precision 81 vs 78; 5 s: 26.2). Cost ~15 ms per chunk.
- Frames: talkers per frame = mean over covering chunks, rounded; >= 2 -> "several", unless the
  run is < **0.3 s** (then the voice before it; 0/0.3/0.5/1.0 s changed turn recall by +-2 only).
- Prints: solo talk cut at segmentation changes (heard by >= 30% of covering chunks) **and at
  Silero-VAD pauses**, pieces <= **3 s** (2 s: same; 5 s: worse). VAD cuts were needed for the
  TTS dialogs (the segmentation model misses changes between clean TTS voices with short gaps:
  synthetic 74.6% without, 97.7% with); on AMI they cost ~1 DER point.
- Embeddings: CAM++ (already shipped). ERes2NetV2 (best DER 29.3) and WeSpeaker ResNet34
  (best 47.3) were worse on these pieces.
- Clustering: **spectral** (keep each print's 10% nearest neighbours, k from the biggest
  eigen-gap for k >= 2, k-means on the eigenvectors, then merge groups with centre cosine
  >= 0.7, so one voice stays one). Average-linkage (v2's) on the same pieces: DER 24.6-35.7,
  jumping with the threshold; spectral 24.0-24.8 for p 0.05-0.2. A per-piece re-assignment to
  the nearest centre made it worse (+2 DER).
- Saved people (voice library pins): v2's library-guided average linkage (threshold 0.65) on the
  v3 pieces, so pins keep working.
- First try "v3c" (one print per chunk-voice, pyannote style): mean DER 25.6, turn 49%, but the
  synthetic dialogs fell to 60-63% (the segmentation model merges the TTS voices inside a chunk).
  Dropped.

## What ships

- `<install>\model-diar\segmentation.onnx` = sherpa-onnx export of pyannote segmentation-3.0
  (MIT), 5,992,913 bytes, SHA-256
  `220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079`, downloaded by
  `scripts/prepare.ps1` from
  `huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0` at revision
  `9403a6902bb58e3d5ae8c7e77c3422de279db2e0` (hash checked). It is in the bundle, so it is in
  `manifest.sha256` and the next update kit carries it like any new file.
- No new Python package (onnxruntime comes with faster-whisper; sherpa-onnx as before).
- Fail soft: model missing, or any error in v3 -> v2 (tested); self-test says which one runs.
- Label -2 = "כמה דוברים": `transcribe.spk_name/plain_text/labeled` ("(כמה דוברים): ..." for the
  AI, plus a line in the summary prompt), search, speaker counts, UI (grey striped chip, not
  clickable, no lane, not in the speakers list). Saved in projects as a normal number.

## Tests run

- `tests/test_audio_units.py` 13/13 (2 new: several-speakers label, split at turns).
- `tests/test_audio_e2e.py` 27/27 (with `HW_MODEL_DIR`, `HW_DIAR_MODEL`, `HW_SEG_MODEL`).
- `tests/test_audio_voices_eval.py` 12/0/0 for v2 and v3.
- AI tests (`test_ai_*`) not run (need Ollama; not touched beyond one prompt line).

## Known limits

- Turn changes: only 50% of clean changes are shown (v2 46%). The main loss is two people with
  similar far-field voices getting one label, and the segmentation counting 2 talkers right at
  a quick hand-over.
- A person who talks very little next to a dominant speaker (TS3003a: 47 s vs 565 s) is folded
  into the dominant one.
- Overlap recall is low when the overlap is short back-channel ("yes", laughs) under a long
  monologue.
- AMI is English; the speaker models are language-independent, but no real Hebrew meeting
  with a reference was available.
- Speaker numbers are per recording; "redo speakers" (הפרדה מחדש) does not re-cut segments.
