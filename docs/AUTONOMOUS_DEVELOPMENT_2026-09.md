# Autonomous development checkpoints — September 2026

The September 30 developer assignment starts from `78ed05f` on `codex/development-workflow`. Current ownership and authorization belong to the [live manager request](/Users/hokomili/Secretary/shared/requests/2026-09-30-aidraw-autonomous-development.md). This file records implementation and bounded maintainer evidence; it does not replace shared project context or establish native/release acceptance.

## Frame range timing

The sprite timeline's Timing button opens an inclusive range editor, initially covering the selected tag or the whole animation. First/last frame and per-frame milliseconds retain raw drafts until confirmed. All frames restores the complete range without changing artwork. The preview reports the exact number of frames, original and proposed duration per forward pass, and uniform playback rate. Timing pauses playback before editing.

The planner retains the original frame order and durations, refuses structural drift or changed timing inside the selected range, and reads the latest canonical sprite before replacing only the requested duration fields. Newer artwork, names and timing outside the range are preserved. One existing `pixel.asset.replace` transaction carries both the current sprite and document revision guards; no document schema or public operation changes. Exact-content Undo/Redo covers the complete change. An unchanged range produces no transaction. Existing transaction byte limits still apply to the complete sprite payload.

Each opening belongs to an exact document/asset visit and has a fresh identity. Pending saves are serialized with the existing frame-edit lane; retired Save, Cancel and completion callbacks cannot clear a successor. Refused or uncertain results preserve the draft for deliberate retry. The dialog reuses the modal focus route and adapts its field/preview/action typography to the current root size.

### Validation

All 105 distinct focused checks pass across the three new timing suites and the existing frame-properties/dialog/creation suites; 29 checks are new. They cover inclusive boundaries, 300-frame authoring, unchanged edits, exact content Undo/Redo, invalid values, source/order/timing races, preservation of newer work, pending serialization and retired openings. Typecheck and warning-free targeted lint pass. The initial two failed focused attempts were test-fixture issues: a map factory does not create a tileset, and a VM callback needs the host Error constructor to classify the planner's exception. Production assertions were retained.

Headless static source rendering contains the 300-frame/60,000-ms dialog at 1,520×940 and 980×640 with 16 px root text, and at 980×640 with a 32 px root. The enlarged view scrolls locally to expose its footer. Screenshots and geometry are retained under `test-results/autonomous-development-20260930/ui/`; the harness disables entrance animations for a settled geometry sample. This is source layout evidence, with no AIDraw launch, native input, focus, assistive or package acceptance. The existing P1 consumer app and development package slot are unchanged.

## Frame insertion at the active position

Add and Alt-Add now supply the existing canonical `pixel.frame.add.index` immediately after the observed active frame. The duplicate helper already supplies that index and is unchanged. Blank cels remain empty; linked cels retain the active frame's resolved source. Confirmation still selects the new frame only while the initiating action owns the follow-up. The existing pending lane and source/revision checks remain in force.

Tag endpoint IDs remain unchanged. Inserting between those endpoints includes the new frame; inserting after the last endpoint excludes it. Four new first/middle insertion cases fail on `564889a`, while both end controls pass. All 116 focused checks pass across frame creation/strip, cel admission, duplicate palettes, tag deletion and animation kernels, including six new order/link/tag/Undo cases. Typecheck and warning-free targeted lint pass. This uses the existing canonical insertion/inverse contract; no persisted or public operation shape changes. Native pointer/modifier/focus acceptance remains deferred.

## Current continuation

Continue focused workspace/animation authoring review from this checkpoint. Do not repeat the passed timing check set without a relevant source change or unresolved concern. Native and pre-RC acceptance remain deferred; no release action follows from this source checkpoint.
