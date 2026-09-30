# Autonomous development checkpoints — September 2026

The September 30 developer assignment starts from `78ed05f` on `codex/development-workflow`. Current ownership and authorization belong to the [live manager request](/Users/hokomili/Secretary/shared/requests/2026-09-30-aidraw-autonomous-development.md). This file records implementation and bounded maintainer evidence; it does not replace shared project context or establish native/release acceptance.

## Frame range timing

The sprite timeline's Timing button opens an inclusive range editor, initially covering the selected tag or the whole animation. First/last frame and per-frame milliseconds retain raw drafts until confirmed. All frames restores the complete range without changing artwork. The preview reports the exact number of frames, original and proposed duration per forward pass, and uniform playback rate. Timing pauses playback before editing.

The planner retains the original frame order and durations, refuses structural drift or changed timing inside the selected range, and reads the latest canonical sprite before replacing only the requested duration fields. Newer artwork, names and timing outside the range are preserved. One compact `pixel.frames.timing.replace` transaction carries both current sprite and document revision guards; the compact operation below supersedes `564889a`'s complete-asset payload without changing document shape. Exact-content Undo/Redo covers the complete change. An unchanged range produces no transaction. Existing transaction byte limits apply to the compact metadata payload.

Each opening belongs to an exact document/asset visit and has a fresh identity. Pending saves are serialized with the existing frame-edit lane; retired Save, Cancel and completion callbacks cannot clear a successor. Refused or uncertain results preserve the draft for deliberate retry. The dialog reuses the modal focus route and adapts its field/preview/action typography to the current root size.

### Validation

At checkpoint `564889a`, all 105 distinct focused checks pass across the three new timing suites and the existing frame-properties/dialog/creation suites; 29 checks are new. They cover inclusive boundaries, 300-frame authoring, unchanged edits, exact content Undo/Redo, invalid values, source/order/timing races, preservation of newer work, pending serialization and retired openings. Typecheck and warning-free targeted lint pass. The initial two failed focused attempts were test-fixture issues: a map factory does not create a tileset, and a VM callback needs the host Error constructor to classify the planner's exception. Production assertions were retained.

Headless static source rendering contains the 300-frame/60,000-ms dialog at 1,520×940 and 980×640 with 16 px root text, and at 980×640 with a 32 px root. The enlarged view scrolls locally to expose its footer. Screenshots and geometry are retained under `test-results/autonomous-development-20260930/ui/`; the harness disables entrance animations for a settled geometry sample. This is source layout evidence, with no AIDraw launch, native input, focus, assistive or package acceptance. The existing P1 consumer app and development package slot are unchanged.

## Frame insertion at the active position

Add and Alt-Add now supply the existing canonical `pixel.frame.add.index` immediately after the observed active frame. The duplicate helper already supplies that index and is unchanged. Blank cels remain empty; linked cels retain the active frame's resolved source. Confirmation still selects the new frame only while the initiating action owns the follow-up. The existing pending lane and source/revision checks remain in force.

Tag endpoint IDs remain unchanged. Inserting between those endpoints includes the new frame; inserting after the last endpoint excludes it. Four new first/middle insertion cases fail on `564889a`, while both end controls pass. All 116 focused checks pass across frame creation/strip, cel admission, duplicate palettes, tag deletion and animation kernels, including six new order/link/tag/Undo cases. Typecheck and warning-free targeted lint pass. This uses the existing canonical insertion/inverse contract; no persisted or public operation shape changes. Native pointer/modifier/focus acceptance remains deferred.

## Compact timing transactions and agent parity

A capacity regression showed that the first range planner sent a 2,340,721-byte transaction for valid 1,280×1,280 indexed artwork, exceeding the unchanged 2 MiB request ceiling. The new canonical `pixel.frames.timing.replace` carries only 1–10,000 unique frame ID/duration pairs and the sprite revision. The human planner sends only changed durations with its additional document guard. Main and public operation schemas validate the same closed payload; MCP help publishes the shape and preconditions without another tool or structured discovery branch.

The kernel validates every addressed ordered frame and duration before changing metadata, touches frame and sprite revisions, and creates a compact inverse. History targets the addressed frames. Raw agent timing can undo across later disjoint cel work but refuses overlapping foreign timing; the human planner's document guard retains its stricter history boundary. Agent edits respect both sprite object and region locks so they cannot invalidate held human gestures. Recovery/native document shape is unchanged.

Eighty-nine distinct relevant checks pass across the range planner/dialog/opening set (29), new kernel suite (9), operation/inverse corpus (45), service capacity/history/lock set (5) and one selected authenticated MCP case. Sixteen checks are new, including the added corpus entry. The 300-frame complete fixture retains artwork above the request ceiling, applies a compact timing edit, preserves exact cels, supports actor Undo/Redo and recovers the same canonical result. The HTTP check derives an admitted request from the served schema, verifies exact retry deduplication and rejects duplicate IDs without changing state. Typecheck and warning-free targeted lint pass. These are focused source/service/localhost checks, with no vendor-client, package or native acceptance.

Initial incomplete fixture cels were normalized on recovery; the fixture now includes every exposure and retains the exact recovery assertion. Initial lock routing was absent for the new operation and was fixed before acceptance. The MCP fixture's initial helper name was corrected to the repository's existing initializeClient function; its served-contract and retry assertions remain intact.

## Canvas wheel navigation and timeline component ownership

Both pixel and illustration canvases previously read render-captured zoom for each wheel event. Two zoom-out events before repaint applied one step, and horizontal-only Control-wheel movement incorrectly zoomed in. Eighteen new behavioral cases fail at `f6a79a1`, while the two pan controls pass. The handlers now read current zoom on every accepted event, retain the established multipliers/limits and both pan axes, and refuse already-handled, zero/invalid or retired-scope input.

One shared canvas-owned nonpassive listener applies only the latest committed handler, cancels accepted browser zoom/scroll defaults and retires retained callbacks on cleanup/effect replay. A headless assembly check also found that sibling tag and frame strips shared the same React key. Distinct component prefixes preserve each exact document/sprite visit and eliminate that warning without changing their navigation or remount scope.

All 115 distinct focused checks pass across wheel navigation/listener, sprite sampling/zoom, gesture failure, workspace navigation ownership, tag timeline and frame strip suites; 26 are new. Typecheck, warning-free targeted lint, portability and diff checks pass. Isolated production sprite, tilemap and illustration components receive synthetic DOM wheel bursts in headless Chrome: both zoom events apply, accepted zoom/pan defaults cancel, horizontal-only Control-wheel leaves zoom unchanged, retained unmounted canvases are inert, and canonical source remains exact. The final check reports zero component/passive-listener errors and zero external renderer requests. Its source harness and results live in `test-results/autonomous-development-20260930/wheel-source*` and `check-wheel-source.mjs`.

Initial source harness attempts lacked ordinary MCP sessions for illustration and used an unadmitted map factory spelling; those fixture values were corrected. This evidence does not establish physical wheel/touchpad delta behavior, tablet latency, native input, package or assistive acceptance. UX-10 stays Missing and PIX-10 stays Working.

## Explicit property value types

Map, selected-tile and selected-collision editors previously inferred all submitted scalar types, so humans could not author a literal numeric or boolean-looking string through those controls. Automatic keeps that exact predecessor parser. A new explicit String/Number/Boolean choice preserves exact strings (including empty/whitespace values), requires finite nonempty numbers or exact lowercase booleans, and refuses invalid typed drafts locally before dispatch. Names retain the existing trimming policy.

Type and value drafts update immediately before repaint. Pending and retired controls are inert, refused or uncertain completion retains intent, and a confirmed entry clears only its own unchanged fields while retaining the chosen type. All three parent callbacks still use their existing complete, document/entity/source-guarded asset replacements; no native document, canonical operation or MCP schema changes.

All 37 focused checks pass, including 25 new checks. Twelve predecessor type cases fail at `d1177c4`, while six scalar controls pass. The new production round trips bind explicit literal strings, numbers and booleans on maps, tiles and collisions to exact-content Undo/Redo, native archive save/reopen and Tiled JSON/XML export/re-import. Typecheck, warning-free targeted lint, portability and diff checks pass. Initial integration fixtures omitted selected-tile metadata and Tiled's existing empty collision name/class fields; complete fixtures retain exact assertions without changing production normalization.

Isolated production property components author literal string `123` for all three scopes at 1,520×940/16 px, 980×640/16 px and 980×640/32 px roots. The new named select retains its 32 px target and fits the 256/224 px component widths without root or panel horizontal overflow. Confirmed fields clear and String remains selected. Source screenshots were visually inspected; long metadata remains reachable through ordinary local scrolling. The final headless report has zero component errors and zero external renderer requests. Harnesses and `property-ui/` evidence live under `test-results/autonomous-development-20260930/`. This is component/CSS/synthetic-DOM evidence, not package, native focus, keyboard, assistive or device acceptance. Existing tracker statuses are retained.

## Current continuation

Continue focused workspace/animation authoring review from this checkpoint. Do not repeat the passed timing check set without a relevant source change or unresolved concern. Native and pre-RC acceptance remain deferred; no release action follows from this source checkpoint.
