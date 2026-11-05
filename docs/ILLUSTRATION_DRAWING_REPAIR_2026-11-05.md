# Illustration drawing repair — November 5, 2026

Source checkpoint for the [bounded current assignment](</Users/hokomili/Secretary/shared/projects/aidraw-current-assignment.md>). A user should be able to choose a drawing target, draw under the pointer, select the result, discover its supported handles, edit it and undo the edit. This checkpoint changes source only. The user's running RC4 package, unsaved document and profile were not controlled or modified.

Base commit: `25335f4922c71f439511bfc2cbe8df7b7c9b11ec`. The final source commit is recorded in [the checkpoint commit receipt](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/illustration-usability-20261105-e9c378b0-37f8-48af-b77a-cc3058550b4f/source-checkpoint-commit-v1/outcome.json>).

## Concrete behavior

| Workflow | Before | Corrected source |
| --- | --- | --- |
| Shape preview | The preview called local `drawShape` without the object transform, so a positioned or reversed gesture could appear at the artboard origin. | Preview enters the destination layer's ordinary `drawObject` route, applying the same object/view transforms, layer compositing and mask clipping as the committed object. |
| Vector target | Creation picked the first eligible layer and could silently discard a gesture when no eligible layer existed. | The eligible selected layer or object's owning layer is preferred. An explicit wrong, hidden, locked, detached or ambiguous selection refuses instead of redirecting. A visible target chooser and Add vector layer action provide recovery. Gestures retain their target/revisions through completion. |
| Drawing to editing | Pointer-created shapes and strokes were not selected for an obvious next editing step. | Successful creation selects the result and enters Select, exposing the existing resize/rotate controls. Newly added layers are selected. |
| Bézier creation | Clicked points were fitted into a curve, with completion and subsequent Node editing hard to discover. | Draft anchors and fitted handles are visible. Finish path, Close & finish and Cancel draft are explicit; Enter/double-click and Escape remain available. Completion selects the path and enters Node mode. |
| Existing path editing | Anchors/handles appeared only for a selected path in Node mode. | Canvas and inspector expose Edit anchors & handles; double-clicking a path in Select also enters Node. Dragging now displays the updated handle positions alongside the curve preview. Existing human locks, revision checks and canonical transactions remain. |
| Layer actions | `+V`, `+P`, `+G` were the sole visible labels. | `+ Vector layer`, `+ Paint layer`, `+ Group` wrap within the sidebar. |

Shapes retain their resize/rotate controls. Path anchors apply to supported editable paths; arc paths still use the existing Convert arcs to editable curves action. Bézier creation continues fitting the clicked anchors, followed by manual handle editing. This does not add a new pen-gesture model or general editor parity.

Implementation: [canvas](../src/renderer/canvas/IllustrationCanvas.tsx), [target resolver](../src/renderer/canvas/illustration-vector-target.ts), [inspector/layers](../src/renderer/App.tsx), [styles](../src/renderer/styles.css).

## Focused verification

[Seven production-path regression cases](../tests/renderer/illustration-drawing-workflow.test.ts) use actual extracted renderer handlers/drawing code, native in-memory Canvas pixels and the canonical reducer. They do not drive an Electron window.

- Rectangle preview and committed pixels match exactly with a nonzero viewport offset and zoom, followed by creation Undo.
- A reversed arrow matches exactly, retains signed transforms and undoes.
- A masked rectangle matches exactly and retains the destination mask.
- A selected paint layer refuses vector drawing; explicit layer creation selects a new vector target and subsequent drawing uses it.
- A clicked curve finishes in Node mode, exposes anchor/handle marks, accepts an actual locked handle drag, and restores/reapplies its geometry through reducer Undo/Redo.
- Hidden/locked layer ancestry and a destination revision change refuse without mutation.
- Actual layer-action JSX has readable labels; the inspector editing action changes tool/focus without changing artwork.

Four workflow cases passed in [the second run](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/illustration-usability-20261105-e9c378b0-37f8-48af-b77a-cc3058550b4f/focused-workflow-v2/outcome.json>); the three rendering cases passed in [the final selected run](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/illustration-usability-20261105-e9c378b0-37f8-48af-b77a-cc3058550b4f/focused-workflow-v3/outcome.json>). These are seven distinct passes. The final run intentionally skips the four already passing cases. The earlier harness declaration collision and missing `paintValue` binding remain preserved with independent source/log copies and separate gates; they were fixture failures, not new product findings. No passing case was replayed for reporting.

[Maintained static checks](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/illustration-usability-20261105-e9c378b0-37f8-48af-b77a-cc3058550b4f/static-source-v1/outcome.json>): full TypeScript `--noEmit --incremental false`, ESLint on the three changed TS/TSX production files and new fixture, and `scripts/check-portability.mjs --include-untracked` all exit 0. Node 24.22.1, Vitest 4.1.12. Actual compile-cache statuses are disabled; the OS denies child/descendant filesystem writes and recorded child outputs are zero bytes/files. Source snapshots show no drift. Ordinary 64MiB/250-artifact, 2MiB metadata, 16MiB capture, capacity and allocated recovery-reserve controls remain. Failed attempts and reserves are retained.

## Held package and limits

Protected RC4 remains the October 26 compiled subject: launcher SHA256 `9fb7aa9e0a3fedb10d0af43ed9752a8e10b7db3a6dd922e5591bb70e881df4e5`; ASAR `cd34bce91fbec660e1775e2c3634c6a772a3a2c3ffb0f929459bfb34ecf35804`; generation `e68ae6fc0a0dc682a217fce1b4483abcb8f444d5313b81b4433fb30f2d70537f`; source-input receipt `3782f9044698366a7b8fe7b768e4dc4d5cdf20b6a75e08d93c7601b8367c8fa2`; preservation marker `3a7194678750aad543584cae80edbf6eba64425530349f4c44fb75ac51f78a2b`. [Read-only pins](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/illustration-usability-20261105-e9c378b0-37f8-48af-b77a-cc3058550b4f/held-package-pins.json>) and final checkpoint verification retain its identity. Current source intentionally advances beyond those captured compiled inputs.

The [completed formal RC4 run](</Users/hokomili/Secretary/shared/projects/aidraw-rc4-test-current.md>) remains FINAL FAIL / cleanup PASS. P2 RC4-WARNING-001, missing owner-terminal conversion warnings, is unresolved and outside this drawing repair. The original RC3/RC4 evidence and immutable consumer lock are preserved. Earlier engine/protocol/source checks did not establish this complete manual draw/select/edit workflow.

No package was built or replaced and no native/CU/formal/Windows test or full regression campaign ran. Native hit targets, sidebar/overlay layout, focus and actual pointer feel still need independent acceptance on a separately authorized corrected package. These source checks do not establish that the running RC4 contains the repair.

## Short acceptance checklist for a later authorized package

1. Choose an eligible vector layer, draw a shape away from the origin, reverse a line gesture, and repeat after pan/zoom. Preview must match the result, including a masked layer.
2. Release the shape, use its visible move/resize/rotate handles, then Undo and Redo. Test both canvas selection and the inspector action.
3. Click three Bézier anchors, use Finish path, drag a square anchor and round handle, then Undo/Redo. Check Enter, double-click completion and Cancel/Escape.
4. Select an existing path and use Edit anchors & handles from canvas and inspector. Confirm unsupported arc editing points to conversion rather than silent failure.
5. Select a paint or protected target and attempt vector drawing. Require clear recovery, no unrelated-layer write, and successful drawing after explicitly choosing/adding an eligible vector layer. Check the readable layer labels in the actual narrow sidebar.

Stop: reviewable source checkpoint. No app/session control, new tester, build, consumer promotion, merge, push, tag or release is dispatched.
