# AIDraw

**November 5 illustration source checkpoint.** Drawing-target recovery, positioned previews, visible layer actions and the draw/select/path-handle workflow are corrected in source. The running RC4 package is unchanged; [behavior, seven focused checks and remaining native acceptance](docs/ILLUSTRATION_DRAWING_REPAIR_2026-11-05.md) are recorded separately.

**October 25 internal-agent RC freeze.** The next candidate has six finite internal-agent workflows. Development continues through local candidate preparation and stops before independent RC testing. See [frozen scope](docs/INTERNAL_AGENT_RC_SCOPE.md) and [readiness table](docs/INTERNAL_AGENT_RC_CHECKLIST.md). The earlier target-v1 surface below does not define this work queue.

Wang terrain-set clicks refuse detached or retired rows before changing selection. Current clicks retain selection behavior and earlier cancellation handling. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-set-click-source-ownership).

Browse colors respects earlier click cancellation before reading focus state. Ordinary browsing retains current ownership checks and focus-only entry while edits are pending. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-color-browse-click-cancellation).

Wang mode changes, RGB edits and color deletion respect earlier event cancellation while retaining pending and input-ownership checks. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-editor-field-click-cancellation).

Wang terrain-set selection respects earlier click cancellation before reading the set ID or requesting selection. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-set-click-cancellation).

Collision selection checkboxes respect earlier change cancellation before reading the checked value or requesting selection. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collision-checkbox-change-cancellation).

Browse shapes respects earlier click cancellation before reading the event, checking ownership or moving focus. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collision-browse-click-cancellation).

Collision selection and deletion controls respect earlier click cancellation. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collision-click-cancellation).

Cel exposure selection and links respect earlier click cancellation. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#cel-exposure-selection-link-click-cancellation).

Cel exposure paging respects earlier cancellation of its click. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#cel-exposure-paging-click-cancellation).

The cel exposure grid respects earlier cancellation of its Close click. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#cel-exposure-close-click-cancellation).

Symmetry axis fields respect earlier key-event cancellation before draft-handler delegation. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-symmetry-axis-keyboard-cancellation).

Symmetry Apply, Reset draft and Center respect earlier click cancellation before reading or changing draft state. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-symmetry-draft-action-click-cancellation).

Symmetry axis inputs respect earlier change cancellation before reading the value or updating the draft. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-symmetry-axis-change-cancellation).

Symmetry Mode respects earlier change cancellation before checking the active field or updating its value. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-symmetry-mode-change-cancellation).

Symmetry-panel Close respects earlier click cancellation before reading the source or closing the panel. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-symmetry-close-click-cancellation).

Onion-skin count, tint and opacity controls respect earlier change-event cancellation before reading values or updating preferences. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#onion-setting-change-cancellation).

Onion-skin Close respects earlier click cancellation before reading the source or closing the panel. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#onion-close-click-cancellation).

Onion-skin Reset respects earlier click cancellation before checking panel activity or copying display defaults. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#onion-reset-click-cancellation).

Pixel asset chooser keys respect earlier cancellation before dispatching navigation or checking button ownership. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-asset-chooser-key-event-cancellation).

Pixel asset chooser clicks respect earlier cancellation before button ownership checks or asset selection. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-asset-chooser-click-cancellation).

The Map button respects earlier click cancellation before counting maps, creating an asset or collecting tileset IDs. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-add-map-event-cancellation).

The Tileset button respects earlier click cancellation before finding a source sprite, creating assets or planning a GID range. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-add-tileset-event-cancellation).

The Sprite button respects earlier click cancellation before counting assets or creating a sprite. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-add-sprite-event-cancellation).

Pack Project respects earlier click cancellation before checking pending state or planning link changes. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-pack-project-event-cancellation).

The Image collection button respects earlier click cancellation before counting existing collections or opening its source dialog. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-image-collection-event-cancellation).

Project link buttons respect earlier click cancellation before reading the link ID or starting an update. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#assets-project-link-event-cancellation).

Illustration layer Add buttons respect earlier click cancellation before the creation handoff. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sidebar-illustration-layer-add-event-cancellation).

Inspector panel tabs respect earlier click cancellation before changing the remembered panel. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sidebar-panel-tab-event-cancellation).

Pixel and map layer Add buttons respect earlier event cancellation before reading the control or starting layer creation. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sidebar-pixel-layer-add-event-cancellation).

Map layer offset fields and Apply/Reset buttons respect earlier event cancellation before ownership checks or draft actions. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-layer-offset-event-cancellation).

The tileset + Shape button respects earlier click cancellation before creating collision data. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tileset-collision-add-event-cancellation).

The tileset Add Terrain button respects earlier click cancellation before creating terrain data. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-terrain-add-event-cancellation).

The image-collection Append button respects earlier click cancellation before opening its source chooser. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collection-append-event-cancellation).

Image-collection Replace, Remove and Move buttons respect earlier click cancellation before opening their review dialogs. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collection-opening-event-cancellation).

The tileset Delete Terrain button respects earlier click cancellation while retaining no-selection and pending-action refusal. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-terrain-delete-button-event-cancellation).

The tileset Add Color button respects earlier click cancellation while retaining no-set and full-set refusal. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#wang-color-button-event-cancellation).

Map-orientation changes respect earlier native event cancellation while retaining ownership, compact mode updates and history. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-orientation-event-cancellation).

Tileset drawing-offset Apply and Reset respect earlier click cancellation while retaining their existing pending and draft checks. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tileset-offset-button-event-cancellation).

Tileset collision, drawing-offset, alignment and transformation fields respect earlier change-event cancellation while retaining existing drafts and source rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tileset-field-event-cancellation).

Pixel layer group, opacity and blend fields respect earlier change-event cancellation while retaining field ownership and revision-bound actions. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-field-event-cancellation).

The new-map-object type selector respects earlier change-event cancellation while retaining all four choices and existing field ownership rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-type-event-cancellation).

Dithering and alpha-threshold fields respect earlier change-event cancellation while preserving conversion ownership and pending-request rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-conversion-field-event-cancellation).

Palette-cycle name, range, direction and timing fields respect earlier change-event cancellation while preserving raw drafts and existing save rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-field-event-cancellation).

Pixel scale, animation range and palette-cycle export settings respect earlier change-event cancellation while preserving their existing ownership and export review rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#document-export-field-event-cancellation).

Sprite-sheet numeric drafts, read order and toggles respect earlier change-event cancellation while preserving existing ownership and import rules. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-sheet-field-event-cancellation).

Batch export format, scale and animation-tag settings respect earlier change-event cancellation while keeping existing ownership and pending checks. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-export-field-event-cancellation).

Pixel canvas width, height and Resize controls respect earlier event cancellation while preserving raw drafts and resize eligibility. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-canvas-size-event-cancellation).

Finite and sparse map storage choices respect earlier cancellation of a change event while preserving pending refusal and ordinary routing. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tilemap-storage-field-event-cancellation).

New Document kind, size, preset and background choices respect earlier click cancellation while keeping existing eligibility and ordinary results. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-choice-click-cancellation).

New Illustration background RGB edits respect earlier change cancellation while retaining stored alpha. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-background-event-cancellation).

New Document fields respect earlier change cancellation while preserving physical field ownership and raw drafts. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-field-event-cancellation).

Illustration artboard, guide and snap fields respect earlier change cancellation while retaining ownership checks and deferred draft parsing. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-artboard-field-event-cancellation).

Illustration Add/Delete gradient-stop controls respect earlier click cancellation while retaining stop limits and ordering. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-gradient-stop-click-cancellation).

Illustration Reset and Apply gradient controls respect earlier click cancellation; programmatic Reset remains available. [Evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-gradient-draft-click-cancellation).

Illustration gradient-stop color controls respect earlier change cancellation while retaining RGB alpha. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-gradient-color-event-cancellation).

Illustration text-draft Reset and Apply controls respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-text-draft-click-cancellation).

Illustration text and range controls respect earlier event cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-text-field-event-cancellation).

Illustration object and layer filter fields respect earlier change cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-filter-change-event-cancellation).

The Illustration arc-conversion button respects earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-path-arc-click-cancellation).

Illustration Square/Reset crop and aspect-preset buttons respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-image-crop-click-cancellation).

The Illustration path Open/Close button respects earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-path-closure-click-cancellation).

The Illustration object-name field respects earlier blur cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-name-blur-cancellation).

The Illustration object-inspector Group button respects earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-group-click-cancellation).

The Illustration object-inspector Delete button respects earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-delete-click-cancellation).

Illustration Solid, Linear gradient and Radial fill buttons respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-fill-click-cancellation).

Illustration object location, arrangement settings, split anchor, mask and blur changes respect earlier event cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-change-event-cancellation).

Illustration path split/join, boolean and Polished Gold buttons respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-path-operation-click-cancellation).

Illustration alignment and distribution buttons respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-arrangement-click-cancellation).

Selected-object mask creation and clearing respect earlier-canceled clicks before preparing replacement operations or confirmation callbacks. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-mask-click-cancellation).

Illustration outliner search and layer opacity, blend, parent and clipping-mask change handlers respect earlier event cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-layer-change-event-cancellation).

Illustration layer-mask creation respects earlier-canceled clicks before allocating IDs or preparing its operation payload. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-layer-mask-click-cancellation).

Illustration outliner search clearing, object double-click rename and layer movement respect cancellation of their own event. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-outliner-utility-event-cancellation).

Illustration object selection, reveal, collapse and quick actions respect earlier-canceled clicks. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-object-row-click-cancellation).

Illustration layer selection, collapse, visibility, lock and delete controls respect earlier-canceled clicks. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-layer-click-cancellation).

Pixel layer selection respects earlier-canceled clicks while retaining current-target checks and ordinary selection. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-selection-click-cancellation).

Group collapse and layer visibility, lock and delete controls respect earlier-canceled clicks while retaining ordinary callback and collapse behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-quick-action-click-cancellation).

Layer Move Up/Down buttons respect earlier-canceled clicks before checking their registered source or handing off movement. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-move-click-cancellation).

Add Object and Delete Object respect an earlier-canceled click before handing off an action; ordinary creation/deletion retain their confirmation and selection policies. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-action-click-cancellation).

Map-object row and select-button clicks preserve earlier cancellation before selecting an object or resetting its name-search prefix. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-selection-click-cancellation).

Selected map-object properties can be collapsed with a remembered local workspace choice. Draft fields remain mounted while hidden. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-properties-disclosure).

Both document-tab scroll buttons preserve earlier click cancellation before scrolling intent. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#document-tab-scroll-click-cancellation).

The document-tab Close button preserves earlier click cancellation before handing off a close request. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#document-tab-close-click-cancellation).

Document tabs and All Documents entries preserve earlier click cancellation before activating a document. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#document-activation-click-cancellation).

All Documents preserves earlier click cancellation before changing menu or focus intent. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#all-documents-toggle-click-cancellation).

New Document preserves earlier click cancellation before focus or creation intent. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-open-click-cancellation).

Batch Export in All Documents preserves earlier click cancellation before focus, menu closure or dialog opening. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-export-menu-click-cancellation).

Save All and Close All preserve earlier click cancellation before handing off to the file command. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-file-menu-click-cancellation).

An older Save All or Close All report cannot dismiss a replacement report. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-file-report-close-owner).

Batch result Done respects earlier click cancellation for Save All, Close All and export reports. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-result-done-click-cancellation).

Batch export Cancel/Close and its result Done respect earlier click cancellation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-export-close-click-cancellation).

Batch export respects earlier click cancellation before starting the folder/export action. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#batch-export-click-cancellation).

New document Cancel respects earlier click cancellation and keeps the current opening active. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-cancel-click-cancellation).

New document respects earlier submit cancellation before validating or creating. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#new-document-submit-cancellation).

Brush-preset Cancel respects earlier click cancellation and keeps the current dialog active. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#brush-preset-cancel-click-cancellation).

Brush-preset Delete respects earlier click cancellation before confirming removal. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#brush-preset-delete-click-cancellation).

Checkpoint 450 receipt correction: a stale validator reference caused a second POST preparation failure. Current totals are two preparation failures, zero qualification failures and 58 preserved originals; earlier accounting below records the first correction. Source checks and observations are retained unchanged.

Sprite-sheet Cancel respects earlier click cancellation and keeps the dialog active. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-sheet-cancel-click-cancellation).

Sprite-sheet import respects earlier submit cancellation before validation or import handoff. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-sheet-submit-cancellation).

Brush preset Save ignores earlier-canceled submissions before event consumption or confirmation. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#brush-preset-submit-cancellation).

Checkpoint creation ignores earlier-canceled submits before consuming the event or entering the save hook. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#checkpoint-create-form-cancellation).

CheckpointPanel verification requires its exact document-scoped checkpoints key. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#checkpoint-panel-key-assertion).

Palette JSON/GPL exports ignore earlier-canceled clicks while retaining parent file-action ownership and completion behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-export-click-cancellation).

Palette swatches ignore earlier-canceled clicks while retaining current slot identity, color and callback routing. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-swatch-click-cancellation).

Palette Import ignores earlier-canceled clicks while retaining committed callback routing and both pending-lane guards. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-import-control-click-cancellation).

Palette Delete and Replace & delete ignore earlier-canceled clicks while retaining their distinct committed availability rules. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-delete-actions-click-cancellation).

Palette Add ignores earlier-canceled clicks while retaining committed capacity, callback routing and mutation-pending refusals. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-add-click-cancellation).

Palette Earlier and Later ignore earlier-canceled clicks while retaining current move bounds, callback routing and pending-state refusals. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-move-click-cancellation).

Palette Previous and Next ignore earlier-canceled clicks while retaining current committed navigation bounds and callback routing. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-navigation-click-cancellation).

An earlier-canceled cycle form submission stops before the save callback handoff. Normal submission and existing validation remain unchanged. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-submit-cancellation).

An earlier-canceled cycle Cancel click preserves its draft and opening. Normal Cancel and direct close routes retain existing behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-cancel-click-cancellation).

Canceled + Cycle clicks preserve the current draft and avoid unused cycle IDs. Normal clicks retain the existing cycle range and name policy. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-new-click-cancellation).

Canceled named-cycle Delete clicks preserve pending state and do not hand off a deletion request. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-delete-click-cancellation).

Named-cycle disclosure verification requires the complete guarded edit binding. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-edit-binding-assertion).

Canceled named-cycle edit clicks preserve the current cycle editor and draft. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-edit-click-cancellation).

Shift+Arrow/Home/End on named palette cycles preserves an existing name-search prefix without moving focus or consuming the key. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-cycle-shift-navigation-query).

Canceled Cycle preview clicks preserve palette transport, offset and timer ownership. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#palette-playback-click-cancellation).

Canceled illustration Play/Pause clicks preserve the current preview, playback phase, intent and timer. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#illustration-playback-click-cancellation).

Canceled sprite Play/Pause and ping-pong clicks preserve transport intent and existing timer ownership. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-playback-click-cancellation).

Canceled tile-animation preview clicks preserve the existing playback transport and pending timer. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tile-animation-preview-click-cancellation).

Canceled sprite-frame selection, double-click editing and Add frame preserve existing intent and pending focus. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-frame-pointer-cancellation).

Canceled animation-tag clicks and double-clicks preserve search and pending focus without selecting or opening editing. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#animation-tag-pointer-cancellation).

Animation-tag name search survives ignored keys, Shift-navigation and retired toolbar blur. Current navigation, editing and page behavior retain their existing routes. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#animation-tag-search-ownership).

Canceled tile-frame drops use existing drag cleanup and do not submit a reorder. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tile-animation-drop-cancellation).

Canceled tile-frame drag starts preserve existing drag ownership, warning state and transfer data. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tile-animation-drag-start-cancellation).

Tile animation frame cards keep their drag highlight when the pointer moves between contained controls with a known Node target. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tile-animation-leave-containment).

Tile animation drag highlights keep the latest hovered frame when an older card sends leave cleanup. Pending hover setters also check the current editor before changing state. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tile-animation-hover-cleanup-ownership).

Changing sprites no longer lets a retired frame toolbar blur erase a later frame-name search. Normal search resets when focus leaves the current toolbar remain. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-frame-blur-current-owner).

Sprite frame name search now retains its prefix when Shift-navigation or an unhandled key is passed through. Accepted frame navigation, editing, paging and name-search misses retain their behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#sprite-frame-key-query-ownership).

Layer-row refs now preserve successor button registrations when older callbacks detach, protecting the current keyboard and focus routes. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-button-ref-cleanup).

Pixel layer-row blur callbacks now require their current connected button and matching live source before resetting the shared name query. Current same-list focus retains the query. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-row-blur-source).

Pixel layer keyboard navigation now checks the live source and destination before changing the typeahead query, selection, disclosure or focus. Current navigation and name-search misses retain their behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-keyboard-target-source).

Pixel layer-row clicks now require their current connected button and matching live document/asset revisions before clearing typeahead or selecting the explicit row. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-row-click-source).

Layer Move up/down now require their current connected button, selected layer and source revisions before submitting a move. Existing sibling order and compact requests remain. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#layer-order-button-source).

Add Object now requires its current connected, enabled button and committed render before submitting the captured type choice. Creation already admitted retains its completion behavior across later renders. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-creation-button-source).

The New map object type picker now requires its current connected field and source selection, and refuses changes while object creation is pending. All four shape choices and the Add action retain their existing behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-object-type-field-source).

Layer opacity and sprite blend changes now require their current connected fields, selection and source revisions. Group, Opacity and Blend share the same ownership predicate, while confirmed-name drafts retain their commit route. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#layer-inspector-field-source).

Layer Group changes now require the current connected selector, selection and source revisions. The selector reads its own currentTarget value before the existing compact move route. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#layer-group-choice-field-source).

Layer metadata commits now require a mounted panel and the same active document, asset and asset kind. Confirmed drafts keep their original callback and revision checks across harmless same-address refreshes. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#pixel-layer-metadata-active-source).

Map orientation/storage changes now require the current committed render lease before entering the shared geometry route. Submitted requests retain their existing completion behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-mode-render-source).

Map layer offset Apply, Reset and Escape now require current connected controls and render leases, preventing retired callbacks from submitting or clearing a current draft. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-layer-offset-action-source).

Map layer offset drafts now accept changes and Enter from their current connected, writable fields. Retired renders and replaced input sources cannot change the draft or submit through the keyboard route. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-layer-offset-field-source).

Closing Map setup now prevents undispatched geometry, storage-mode and property callbacks from starting work. A request already submitted before closure keeps its existing completion behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-setup-disclosure-admission).

Map orientation changes now require the current owned selector, an expanded Map setup and an available geometry owner. Orthogonal/isometric choices and the existing compact mode transaction, artwork and history behavior remain unchanged. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#map-orientation-field-source).

Tileset drawing-offset typing and Enter now require the current owned field while setup remains expanded. Atlas and image-collection drafts retain exact raw values, explicit apply/reset, stale-draft guidance and pending behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tileset-offset-field-source).

Atlas setup now accepts Object anchor and transformation changes only from the current owned select or checkbox while setup remains expanded and the atlas remains active. All ten anchor choices and three transformation values retain their existing behavior. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#atlas-setup-field-source).

Tileset replacement callbacks now require a mounted panel and the current active pixel tileset. Delayed edits stop after document/asset changes or an unintended replacement ID. Current edits retain the existing revision and image-collection dependency policy. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#tileset-replacement-active-source).

Collision shape type changes now require the current owned selector and active tileset. The selector reads its own currentTarget value and stops retired or stale document/asset callbacks. All four shape choices remain available, including during another pending edit. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#collision-type-choice-field-source).

The illustration Cut anchor field now accepts changes only from its current owned input and reads that input’s currentTarget value. Retired or stale document/primary callbacks stop before changing the local cut anchor. Existing numeric conversion, path bounds and Split/Cut open commands stay unchanged. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#path-split-anchor-field-source).

The illustration inspector now accepts Align to and Distribute by changes only from the current owned selectors. Both read their own currentTarget value and refuse retired or stale document/primary callbacks. All five existing choices and the alignment/distribution transaction routes remain unchanged. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#object-alignment-choice-field-source).

Illustration alignment and distribution now use the existing selection-edit route. A callback refuses a changed selection, document or revision, an ended lifetime, or an already pending selection request before dispatch. Current geometry, labels and revision inputs remain unchanged. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#object-alignment-selection-source).

Object replacements from the illustration inspector now require the captured document and object to remain the current last valid primary selection. A delayed numeric or style callback refuses a changed target before submitting a transaction; current edits retain their original operations and revision checks. [Source evidence and limits](docs/AUTONOMOUS_DEVELOPMENT_2026-09.md#object-replacement-primary-source).

Object name edits now use the current input and selected object. The input identity also includes its document; trimmed, nonempty changed names keep the existing rename behavior.

Vector layer and Object group edits stop when their control, document or primary selection changes. Current eligible dropdowns retain their existing placement behavior.

Object mask and blur edits stop when their control, document or primary selection changes. Eligible current controls retain their existing behavior.

Object shadow now has a remembered Show/Hide choice. Its blur and Y-offset controls stay mounted; folding stops delayed shadow changes while other object controls remain available.

Folded text styling stops delayed styling callbacks. Text selection, editing and Apply/Reset remain available.

Text styling controls can stay expanded or hidden, with the choice remembered in the local workspace. Text content and Apply/Reset remain visible.

Text content and selection callbacks require their current connected text area and render.

Text alignment clicks require the current connected button and render and refuse already-handled events.

Text Weight, Italic, Underline and Color changes require their current connected field and render.

Image conversion changes require the current connected Dithering or Alpha threshold control.

Object filters can stay expanded or hidden, with the explicit choice remembered in the local workspace.

Object filter commands require an unhandled activation from their current connected, enabled button.

Object filter values require their current connected field and use that field’s currentTarget value.

Layer filter commands require an unhandled activation from their current connected, enabled button.

Layer filter sliders and the new-filter select accept changes from their current connected input and read that input value.

Illustration layer filters can be folded away, with the choice remembered in the local workspace.

Artboard Apply and Reset require an unhandled activation from their current connected button while preserving the original draft confirmation.

Guide Add, Lock/Unlock and Delete actions require an unhandled activation from their current connected button.

Guide orientation/color and snapping toggles accept changes only from their current connected inputs.

Artboard drafts accept changes from their current connected input while retaining the opening artboard for confirmation.

The Illustration inspector remembers a Guides and snapping disclosure while keeping artboard controls visible.

Illustration Pan motion rechecks its captured gesture and current source.

Illustration Zoom and Pan admission rechecks current source ownership.

Illustration paint completion uses the current custom brush definition.

Illustration paint completion refuses a retired callback source.

Animated Illustration transforms preserve current keyframe identities and revisions.

Illustration guide moves preserve the current guide list and revision.

Illustration paths, strokes, shapes and text choose their vector layer from the current document.

Bézier, lasso, text and eyedropper input rechecks the current canvas source.

Illustration paint strokes capture the current selected layer and revisions.

Illustration gradients and image crops start from current hit targets.

Illustration text double-click follows current geometry and stacking order.

Illustration node edits use the current selected path and geometry.

Illustration pointer selection uses current targets and transform handles.

Illustration lasso completion uses current geometry and selection after its asynchronous import.

Opening Illustration text retires pending gesture locks without delaying the text draft.

Illustration pointer cancellation preserves current gesture ownership and contains cleanup failures.

Illustration pointer completion rechecks its current source before consuming drafts and after asynchronous waits.

Illustration drawing previews reject moves from stale callback sources.

Illustration node action failures are contained without replaying edits.

Illustration node insertion and deletion recheck their current source after lock acquisition.

Illustration drawing starts only from its current canvas, document and tool.

Illustration pointer completion recovers from failure before later node conversion.

Illustration gradient and image-crop gestures attempt owned-lock release even when completion fails.

Illustration double-click actions keep their current canvas, document and tool through asynchronous completion.

Illustration canvas Enter opens the current editable text selection.

Illustration canvas Enter and Escape act only in their mounted, active document.

Text editing opens from the latest visible, unlocked object in the active document.

An inline text edit opens only while its Illustration document remains active.

Inline text actions stop after leaving their Illustration document, preserving the draft.

Inline text callbacks follow their original editing session and preserve a newer draft when an older callback arrives.

The inline text editor refuses disconnected textarea events before changing or confirming the current draft.

Canvas keyboard actions refuse known disconnected sources; Illustration also keeps keys on the canvas itself.

Wheel navigation attaches when a Pixel canvas appears or returns from an empty-asset placeholder.

Wheel navigation rejects disconnected canvases and requires the current Illustration document kind before changing the view.

Dragging accumulates from the current pan so intervening wheel, centering and positioning changes survive.

Pan moves and pointer-up follow the initiating pointer, current connected canvas and document scope.

Hand and middle-button pan starts check their current connected canvas, tool and document scope before transient effects.

Canvas Zoom clicks check their current connected canvas, tool and document scope before transient effects.

Canvas Zoom tool clicks accumulate from the current zoom before repaint.

The canvas zoom slider covers the supported 5–6400% interval for Pixel Art and Illustration.

Status bar zoom buttons accumulate repeated clicks before repaint and respect the current canvas controls.

Use Go to coordinates on the Hand toolbar to center a sprite pixel or global map tile while keeping your zoom.

Use Center canvas on the Hand toolbar to recover a panned sprite or map while keeping your zoom.

Paint or erase one captured Wang terrain target from typed logical tile coordinates, previewing all required neighboring repairs before confirmation.

Place one captured tile object from a typed local map-pixel anchor.

Place one exact Current tile from typed coordinates while using Map Pencil.

Draw map line, rectangle and ellipse outlines from typed logical tile endpoints.

Repeated lasso vertices preview the same polygon used for grid selection.

Select a bounded grid lasso from typed polygon vertices on sprites and finite or infinite maps.

Selection previews prompt for a seed or rectangle endpoints according to the active tool and map mode.

Select connected pixels from a typed seed, with the captured visible region previewed before confirming.

Select logical map rectangles from typed inclusive endpoints, including bounded negative selections on infinite maps.

Select a pixel rectangle from typed inclusive endpoints, with clipped bounds previewed before confirming.

Sample a visible pixel from typed coordinates and choose its palette index, with a preview before confirming.

Fill a connected pixel region or replace a frame color from a typed seed, with a preview before applying.

Clear one map tile from a typed logical coordinate, with a preview before applying.

Draw sprite lines, rectangle outlines and ellipses from typed start/end pixel coordinates, with a preview before applying.

Place the exact Current tile from a typed logical X, Y map anchor, including transformed sparse image-collection tiles.

Paint or erase one sprite brush footprint from a typed X, Y center, with a captured-color preview before applying.

Place saved map stamps from the keyboard with logical X, Y tile anchors, exact GIDs and an empty-cell footprint preview.

Place sprite stamps from the keyboard with a typed X, Y anchor and an indexed footprint preview before Paint.

Shared entry dialogs respect cancelled submit events and retain drafts for a fresh submission.

Bitmap text can be opened from a native Add bitmap text command and placed at exact X/Y coordinates before painting.

Animation-tag page buttons respect already-handled clicks and preserve preview selection while browsing adjacent pages.

Sprite animation page buttons respect already-handled clicks and preserve ordinary adjacent-page frame selection.

Tile-animation page buttons respect already-handled clicks and preserve ordinary page navigation and unfinished-value protection.

Tile-animation Browse frames respects already-handled clicks and keeps ordinary browsing available while values are being edited.

In long animations, activate the frame count to open Go to frame and select a frame by number. Go pauses preview; Cancel keeps the current selection.

In the animation tag strip, Page Up/Down browse adjacent pages while preserving the selected preview range. Enter/Space activate the focused tag.

In the sprite frame strip, Page Up/Down select a frame on the adjacent page, keeping its position where possible. Selection pauses preview; Left/Right and Home/End retain their existing frame navigation.

On a focused tile-animation frame, Page Up/Down browses pages; Up/Down and Home/End browse the current page. Finish or reset edited frame values before changing pages.

Show/Hide controls for Map setup, named color cycles and Tileset setup preserve the current view when a click is cancelled or its control has been replaced.

Use Tileset setup to show or hide drawing offset, atlas object alignment, and transformations. The choice persists, and collapsing keeps an unfinished offset draft.

Use Browse shapes, then type Rectangle, Ellipse, Polygon, or Polyline to focus a matching collision card. Repeat a letter to cycle matching types; Tab reaches selection and geometry controls.

On a focused named color cycle, type a cycle name to move focus. Repeat a letter to cycle matching names; Enter/Space opens the cycle editor and Tab reaches Delete.

On a focused Wang color card, type a color name to move focus. Repeat a letter to cycle matching names; Tab reaches the color’s controls.

Browse shapes focuses the first collision card. Up/Down and Home/End browse cards; Tab reaches selection, geometry, and Delete controls.

Browse colors focuses the first Wang color card. Up/Down and Home/End browse cards; Tab reaches their color, name, probability, and Delete controls.

Use Up/Down and Home/End to browse named color cycles without editing them. Enter/Space opens the focused cycle; Tab reaches its Delete control.

Named color cycles can be shown or hidden in the palette. A live count stays visible, the workspace remembers your choice, and the cycle editor and image-conversion controls remain available.

Tile animation offers Browse frames for quick keyboard access to the current page. Up/Down and Home/End move between frame cards; Tab reaches their editing controls. Browsing preserves the animation and current page.

If a focused Wang terrain disappears, the list keeps focus on the selected available terrain, the first available terrain, or the empty-state message. Focus in another control stays where it is.

The Wang terrain list accepts Up/Down and Home/End to browse rows, or a typed terrain name to find one. Browsing moves focus; Enter/Space selects the focused terrain.

The tile transform preview uses one Tab stop. Left/Right browse available transforms; Home/End reach the first/last choice, and Enter/Space applies the focused transform. Browsing preserves the current transform.

Weighted tile variants use one Tab stop. Arrow keys browse the two-column preview; Home/End reach its edges, and Enter/Space selects the focused tile. Browsing preserves the current tile choice and painted map.

**Fonts → Add blank glyph** starts a new Unicode mapping with one clear cell. Set its size, metrics and ink in the existing grid; Undo restores the prior font library.

Agent edits can add, replace or delete collisions on large atlas tiles while retaining other tile metadata and artwork. Collision and map-shape properties preserve exact scalar keys and values.

Wang terrain, color and signature edits work on large atlases while retaining unrelated tile metadata and source artwork through Undo/Redo.

Delete Wang terrain keeps its keyboard stop after the last set is removed and when no set is selected; pending or unavailable activation leaves the terrain unchanged.

Add Wang Color keeps its keyboard stop when a set reaches 255 colors or no terrain set is selected; unavailable activation leaves the terrain unchanged.

Painting probability, tile properties, variant groups and collision edits on existing atlas tiles use compact metadata transactions, preserving animation, source artwork and sibling tiles through Undo/Redo.

Existing atlas-tile animations use compact transactions for Add, timing, tile ID, Move and Delete, preserving sibling metadata and source artwork through Undo/Redo without resending the atlas.

Map orientation and finite/infinite mode changes use compact transactions, retaining exact chunk and object coordinates through both transitions and Undo/Redo.

Map width, height and tile-size controls use compact geometry transactions, preserving stored artwork through resize and Undo/Redo on large maps.

Map-level custom properties use compact transactions, preserving exact keys and string/number/boolean values through Undo/Redo without resending tile artwork.

Foreground RGB edits of a frame palette override use compact transactions on sprites and atlas tilesets, preserving existing opacity and Undo/Redo without resending artwork. The indexed-palette sidebar also edits alpha from 0 to 255 for an existing override on the paused selected frame; document-palette alpha remains separate.

Linking one cel exposure or all cels in a frame uses compact content transactions, so unrelated large artwork no longer prevents the edit. Unlinking retains the resolved source pixels, and Undo/Redo preserves the addressed chunks and links.

Adding blank pixel, tile, object and group layers works on large sprites and maps. Sprite pixel layers receive a blank cel in every existing frame, and creation Undo/Redo preserves the other artwork.

Sprite and map layer moves use compact transactions, so changing stacking order or moving into and out of groups works without resending large artwork. Up/Down controls, dragging and the parent selector keep their existing ordering rules and Undo behavior.

The inspector remembers its last selected Layers, Assets, Animate or Activity tab across editor starts. Pixel documents display Layers when Animate is preferred, and illustration restores Animate on return. Inspector resize, collapse and Map setup changes retain that tab choice; Reset inspector layout retains it too. This workspace preference stays local to the editor and does not change saved artwork.

Large sprites can fit the workspace and zoom below one screen pixel per source pixel. Reduced views use nearest-neighbor sampling of the physical viewport; brush/replay previews follow the same sampling, while integer magnification and map zoom retain their existing behavior.

Canvas wheel navigation preserves successive zoom steps before repaint. Control-wheel zoom requires vertical movement; ordinary wheel input pans both axes. Accepted canvas input cancels browser zoom/scroll defaults, and navigation never changes the artwork.

Raster painting and erasing use the selected visible, unlocked paint layer and its visible, unlocked parent groups. A stroke keeps that target through preview and commit; intervening document changes reject it instead of redirecting it. With no selected layer, the first writable paint layer is the default.

Sprite drawing and individual cel exposure edits require visible, unlocked layers and parent groups. Selecting a group does not redirect drawing into a child or another layer. Pixel edits are bound to the observed document revision so intervening protection changes reject queued input. On the focused pixel canvas, arrow keys move selected pixels or tiles one cell; Shift moves ten. Escape cancels a pending move. Moves beyond finite canvas edges are clipped and can be undone.

The animation frame strip shows up to 64 frames around the current selection. Page buttons select the first frame on the adjacent page; Left/Right and Home/End navigate the full animation and keep keyboard focus on the selected frame. Type a frame name to select a match across pages; repeat a letter to cycle matching names. F2 opens that frame's name and duration. On the focused sprite canvas, Page Up/Page Down selects the previous/next frame and pauses preview without moving keyboard focus. Add, Alt-Add (linked cels), Duplicate, Delete, Move, cel linking and frame palette controls wait for a pending frame edit to finish; you can still select another frame while waiting. Move, Delete and page controls keep keyboard focus when they reach a boundary; page controls remain available after use if the animation shrinks. The Add, Move, Duplicate, Delete, Link/Unlink and palette override buttons retain keyboard focus as playback advances. An unavailable Link/Unlink button stays reachable and refuses activation. When a focused frame-color field retires during playback or palette changes, focus returns to the adjacent palette action.

The cel exposure grid shows up to six pixel layers and twelve frames at once. Browsing its layer and frame pages preserves the active cel. Previous/Next page buttons keep keyboard focus at a boundary.

Timing in the sprite timeline sets one duration for an inclusive frame range. It starts with the selected tag's range, or the whole animation when no tag is selected. Review the frame count and total forward-pass duration before Apply timing; All frames restores the complete range. Names, artwork, links and palettes are preserved, and the change can be undone together. A changed frame order or timing in the chosen range requires closing and reopening the editor.

Add and Alt-Add insert the new blank or linked frame immediately after the active frame, matching Duplicate. Tags keep their original endpoint IDs: an insertion inside a tag joins its range, while an insertion after its last endpoint stays outside it.

After confirmation, frame creation follows its new frame only while the initiating editor choice remains current. Choosing another layer or tool, or leaving the document/asset, retires that follow-up even if the choice returns before repaint. The committed frame remains available in the timeline.

The animation tag strip also shows up to 64 tags per page. Its page buttons and Left/Right or Home/End keys browse tags without changing the preview selection; Enter/Space selects the focused tag, and F2 edits that exact tag. Page buttons retain focus at boundaries and remain available after use if the tag list shrinks. Selecting or reselecting a tag starts its entry frame for the full duration while preserving Play/Pause.

Palette-cycle range and timing fields retain incomplete text until it is corrected. Save validates whole palette indexes and milliseconds; refused saves preserve the draft for retry.

Tag range editing uses inclusive start/end frame numbers. Unfinished numbers stay visible until corrected; if frames are reordered, added or removed during a range edit, Reset frame range reloads the original endpoint IDs at their current positions before another save.

Tile animation editors show 64 frames per page. First/Previous/Next/Last reaches every frame and keeps keyboard focus at a boundary; page buttons also keep their keyboard stops while an edit is pending. Once used, page controls remain available if the animation shrinks. Drag reorders within the page, and Move up/down can cross pages while their initiating button still owns focus. Leaving that button retires the follow-up, even if focus returns before confirmation. A confirmed Add shows and focuses the new frame while Add still owns focus. A confirmed keyboard deletion returns focus to the nearest surviving frame, or Add frame when empty. Finish a numeric edit or reset it with Escape before changing pages, adding, reordering or deleting frames. Add frame and timing/ID fields keep their keyboard stops while an edit is pending; fields refuse changes until confirmation returns.

Illustration animation export samples the complete once/loop or ping-pong period; multi-frame APNG also honors Once instead of repeating forever.

Successful exports display their reported warnings alongside the destination. GIF export reports delays rounded to 10 ms units and any use of color quantization/binary transparency; APNG retains millisecond animation delays and full-color alpha. Cancelling export keeps settings for retry without reporting unused conversion warnings. Batch results keep warning and error details on separate wrapping lines.

The named illustration keyframe list has First/Previous/Next/Last controls for sequences longer than 200 entries. Browsing keeps the playhead and selection unchanged; choosing an entry selects its object and pauses at that exact time. Time labels preserve millisecond differences.

With a sprite or map layer name focused, Up/Down selects the adjacent displayed layer; Home/End selects the first/last. Typing a name selects a displayed match; prefixes retain a match and repeated letters cycle matches in displayed order. Left collapses a group or selects its parent; Right expands a group or selects its first displayed child. Focus follows selection and collapsed children are skipped. Leaving layer names restarts the typed query. These keys change selection and local disclosure only.

With a map object selection button focused, Up/Down follows authored row order and Home/End reaches either edge. Typing a tile object’s name or an unnamed object’s type selects and focuses a match in the current object layer; repeated letters cycle matches. Geometry fields keep their own input, and leaving selection buttons restarts the query. Selection remains available for inspecting protected layers.

Adding a pixel, tile, object or group layer selects the new layer after confirmation. While Add still owns focus, the editor focuses and reveals the new layer name. Moving to another control, changing selection/tool/frame, switching panels or hiding the inspector retires that follow-up. Pending Add controls retain their keyboard stops and refuse duplicate submissions.

With an illustration layer or object name focused, Up/Down selects the adjacent displayed row and Home/End selects the first/last. Collapsed and filtered rows are skipped. Left collapses or selects the parent; Right expands or selects the first displayed child. Filter results stay expanded. F2 still renames the focused object.

Map and tileset collision controls offer only shape conversions supported by the existing geometry. Create a new shape when another outline is needed. Object editing requires visible, unlocked layers and parent groups. Canvas and inspector geometry/property edits, shape creation and object deletion work on maps with large tile artwork without resending those tiles. The agent's existing shape-object upsert/delete commands share those protections and compact edits. Atlas tile-object placement also avoids resending unrelated tiles while retaining exact source and revision checks; image collections keep their guarded full-map path. Large object collections and legacy restoration retain their existing limits.

From a focused map-object selection button, use Arrow Up/Down or Home/End to select and reveal another object. Enter/Space also selects the focused object, including objects on protected layers for inspection. After a confirmed + Object, focus moves to the new object's selection button and reveals it. After a confirmed Delete, keyboard focus returns to a surviving object or the empty layer. Both follow focus only while their initiating action still owns it; later focus or UI choices remain yours.

For a selected polygon or polyline collision or map object, choose a point by number or Previous/Next, edit its local X/Y coordinates, then Apply or press Enter. Escape resets the draft. Insert point after adds the next edge's rounded midpoint; Delete point preserves the minimum outline. Changed source geometry requires Reset before further edits. Points on protected map layers remain available for inspection.

Tileset metadata browsing shows up to 256 tiles on the selected tile's page. Previous/Next tiles move between pages; once focused, those buttons stay in place if the tileset later fits on one page. Exact tile ID plus Choose tile or Enter jumps directly to any atlas tile or authored sparse collection ID. Sparse gaps are refused, and Escape resets an unfinished ID.

Map-object rows have named selection buttons reachable with Tab and Enter/Space. Selection remains available for inspecting locked layers. In the indexed palette, arrow keys follow the displayed grid and Home/End select the first/last color; these keys are listed in the shortcut guide. If an incoming palette update replaces the focused color field, focus returns to the selected swatch.

Map drawing uses the selected visible, unlocked tile layer. Sprite-only fill, color replacement, wand, palette picker, bitmap text, dithering and tonal tools are disabled on maps; map drawing retains pencil, eraser, shapes, stamps, Wang terrain and tile objects.

Project workers: start with [the context-entry guidance](AGENTS.md) and the live shared AIDraw context before selecting work. The shared context maintains current intentions and jobs; the feature tracker maintains detailed implementation status.

AIDraw is a desktop, agent-native drawing studio. Its authenticated local engine runs independently of the editor window: agents can continue editing crash-safe documents headlessly, and a human can open the UI at any time to collaborate or replay attributed work. Illustration and indexed pixel-art projects are first-class document modes; there is deliberately no built-in chat.

> **Project status: active pre-v1 development.** The surface below is the target v1 scope, not a claim that every workflow is complete. The audited [feature tracker](docs/FEATURE_TRACKER.md) is the source of truth for what is verified, partial, scaffolded, or missing.

> **Product boundary:** AIDraw is a native drawing, pixel-art, tilemap, and 2D-asset application controlled directly or through MCP. It does not call generative-content providers, accept provider API keys, or require Keychain, DPAPI, libsecret, or another protected-secret backend. Provider fields in older `.aidraw` files are passive read compatibility only.

## Target v1 surface

- Single-artboard illustration documents with editable vector strokes, paths and node editing, shapes, gradients, ranged text, images, sparse raster-paint tiles, masks, clipping, blend modes, filters, shadows, alignment, distribution, path booleans, and object-pose keyframe animation with GIF/APNG export.
- Pixel sprites and projects with custom and undoably resizable canvases, indexed palettes with JSON/GPL interchange, bounded exact pixel tools with cancellable gestures, symmetry, configurable ordered dithering, reusable bitmap fonts, selection and reusable pixel/tile stamps with clockwise or counterclockwise exact quarter-turns plus previewed bounded library-JSON transfer, linked cels with a bounded layer×frame exposure grid, animation tags and bounded human-local restart-persistent multi-frame onion controls, palette overrides, a visual sprite-sheet slicing/trim workflow, GIF/APNG, tilesets with source-sheet crop overlays, explicitly reviewed metadata re-slicing, bounded weighted-variant thumbnails and new-stroke reseeding, duration-aware animation preview/reordering, session-phased placed-tile animation with reduced-motion freeze and deterministic first-frame static export, crop-only byte/entry-bounded placed-tile source reuse, multi-selectable collision shapes, probabilities, Wang terrain, all eight square-tile Tiled H/V/diagonal transforms, and finite or 32×32 sparse-infinite orthogonal/isometric maps with storage-independent right-down compositing plus shared authored-aspect projection for artwork, feedback, and pointer/object geometry. Visible rectangle/ellipse/polygon/polyline map-object overlays share editor and headless raster observation/export semantics. Imported project sources can be embedded, extracted, relinked, hash-checked, or packed for sharing. Pixel stamp JSON remaps exact colors. Tile stamp version 1 retains exact-reference clone/shared-project behavior; a deliberate reviewed version-2 portable kit carries every and only tileset reached by a nonzero cell plus its complete sprite closure, reuses a byte-identical tileset only when it is already attached, or creates exact fresh copies whose complete ranges fit. Before attachment, bounded production-resolver scans prove that existing cells, tile objects, and retained stamps keep their resolved or unresolved meaning; only imported stamp base GIDs rebase, and every H/V/diagonal bit remains exact. This is bounded application JSON, not arbitrary external-engine interchange or ambient filesystem authority. Native-size tall-tile overhang/offset, explicit Tiled tile offsets/alignment, non-square diagonal-transform geometry, time-addressable tilemap observation, and animated tilemap export remain outside the current rendering promise.
- On finite or 32 × 32 sparse-infinite orthogonal and isometric maps, the ordinary tile chooser and built-in **Current tile** stamp can name an attached image collection and enumerate only its authored sparse local IDs. Document/map/tileset-scoped collection drafts in both Current tile and Tile object retain even high sparse IDs without changing the sprite palette index; atlas selection keeps its predecessor palette coupling. Preview and commit freeze the same transformed raw GID, including signed negative or positive chunk coordinates, while canonical document/source guards refuse queued drift without changing cells or history. Saved and portable stamps, tile objects, exact-ID source lifecycle, native persistence, and maintained Tiled JSON/XML plus individual-PNG interchange share that exact collection contract. One reviewed topology action may move a non-highest authored tile into an unused gap inside the unchanged sparse span, rewriting only its proven animation, Wang, map-cell, tile-object, and saved-stamp references while preserving source bytes, transformed flags, coordinates, order, metadata, pixels, first GID, and every unrelated resolution. Wang metadata may likewise name only exact authored sparse collection IDs; the terrain toolbar chooses one exact attached collection/set/color, and paint/erase shares the established atomic planner under production resolver/source/document guards. Interactive and headless isometric tile layers resolve animation before selecting each collection tile's own native source dimensions, then retain diagonal swaps, tileset/layer offsets, left/bottom anchoring, conservative overhang culling, and right-down depth order. Atlas painting/weighting and every orthogonal predecessor remain exact. Swaps, compaction, arbitrary reassignment, implicit Wang-signature synthesis, a new sparse-isometric whole-raster/view-origin policy, and broader collection topology remain outside this bounded surface.
- A secure Electron boundary: sandboxed renderer, context isolation, narrow typed preload API, sender checks, restrictive CSP, denied permission/webview/navigation requests, and Electron fuses.
- An editor-independent MCP engine reached through one static no-secret stdio client entry. That entry invokes a product-owned per-profile wrapper: every ordinary GUI or supported headless launch atomically refreshes the wrapper to the current macOS/Linux location or Squirrel-versioned Windows executable while client configuration stays unchanged. The UI-invisible bridge privately resolves the current authenticated Streamable HTTP engine on `127.0.0.1`, requires a successful external initialize plus initialized intent before ordinary traffic, restores successful joined attribution/document intent and resource subscriptions after restart or an unexpected lifetime-stream interruption, and never automatically replays a request whose completion is ambiguous. MCP cancellation bypasses the ordinary request FIFO: it reaches the exact active generation promptly or suppresses a still-undispatched target. Lost initialize responses are correlated without exposing authority; correlation admission is atomic, every admitted unconfirmed server session expires within five seconds, and known-session cleanup remains queued across transient DELETE failures. The retained engine surface includes presence, named cursors, four fair actor-colored playback lanes with visible progress, human locks, revision conflicts, idempotency, per-actor undo, backpressure, cancellation, resources, and explicit local jobs.
- A first-party bridge session is not returned to its stdio client until an authenticated correlated lifetime stream is open. The host treats loss of that stream as a server-side retirement boundary, so a confirmed session cannot survive bridge-process exit even when every explicit DELETE attempt fails. If an otherwise-live bridge observes unexpected EOF, reader failure, or malformed/oversized event data, one serialized generation-checked recovery waits only for already-dispatched work, restores remembered intent, and admits the replacement only after its lifetime stream remains stable. Immediate failures use bounded attempts and cross-generation admission limits rather than reconnecting forever. Deliberate EOF/close, transport error, SIGINT/SIGTERM, or explicit close cancels undispatched work and replacement phases; dispatched work is never replayed, and terminal response/body/output draining has a fixed bound.
- Native `.aidraw` ZIP files with a cross-checked schema-2 manifest/document and tested matched schema-1 migration, strict persisted illustration records, normalized, schema-validated, and palette-reconciled pixel records/chunks, hash/length/MIME/header/supervised-decode-verified content-addressed images on production open/save and utility-import admission, metadata-preserving omission plus a visible startup warning for invalid recovered image payloads, index/payload/revision-reconciled editable named checkpoints, generated paint tiles, schema-validated unique activity/provenance records, a schema-validated durable transaction trace, path-confined contiguous-prefix crash recovery, preview, and restart-persistent reusable document presets.
- PNG/JPEG/WebP/SVG/PDF/PSD and clipboard interchange, plus GIF/APNG/spritesheet and Tiled TMJ/TMX/TSJ/TSX interchange with durable actor-attributed fidelity reports that can be inspected or exported as JSON. Reports retain human-readable warnings and rasterized names; currently instrumented SVG/PDF/PSD export outcomes and exact PSD import blend-mode substitutions also carry closed machine-readable reason codes tied to exact documents, layers, or objects, including the warning that retained invisible PDF text is not redacted by covering artwork. SVG export uses the canonical canvas affine matrix for combined skew, scale and rotation. SVG import preserves collapsed-axis direction and nonzero near-zero scale, and applies the outer `viewBox` with standard meet/slice/none scaling and alignment, while supported structure stays editable. Nested `<svg>` and `<use>`-instantiated `<symbol>` viewports additionally resolve unitless/px/percentage placement and sizing through the same matrices; unreferenced symbols remain definitions, and unrepresented nested overflow clipping warns while retaining editable content. Transform-bearing SVG content also fails closed when numeric parsing, matrix composition/decomposition, positioning, mask traversal, or referenced-gradient coordinates cannot remain finite in the canonical model. The completed result must then satisfy the existing canonical illustration validator: standard Canvas-recognized CSS colors become lowercase sRGB hex, reverse-direction lines keep exact geometry through an affine sign, and out-of-model content fails the whole import rather than reaching callers as invalid state. Export positions centered/right text with standard anchors, retains AIDraw text-box size and line height through bounded versioned `data-*` metadata, restores an exact AIDraw image crop only while its ordinary clip/image geometry still matches the exported crop template, and restores exported arrows only while bounded versioned metadata matches the complete shaft/head geometry and effective stroke width; visible paint content embeds as transparent PNG with supported paint-layer filters and vector masks baked in. PDF/PSD use explicit hybrid or per-layer raster fallbacks where their richer native features cannot map losslessly. These initial reason codes, private SVG metadata, generated viewport/transform/canonical-admission evidence, and pinned Canvas color reduction are not comprehensive adapter-loss accounting, broad CSS/color-profile behavior, or broad format compatibility evidence.
- Deterministic local authoring tools, supervised raster conversion/import/export, native persistence, and external-agent editing through the same revision-checked canonical operation boundary. Each engine owns fresh random MCP authority; the supported product bridge privately reads its engine-scoped run record, and stopping or restarting that engine invalidates the authority. POSIX mode checks protect private run state. On Windows, every lexical path component is checked against reparse substitution and the leaf uses an exact current-user/SYSTEM protected DACL whose child-inheritable Full Control rules are revalidated, including below an explicitly selected profile.
- Windows private run state additionally requires a ready fixed local volume with one canonical volume identity that is byte-for-byte unchanged before and after ACL work. Every existing ancestor must have a trusted owner and must not grant an unrelated principal authority to delete, replace, retake, or rewrite the protected branch; the immediate parent must also deny unrelated file/directory creation authority. Ordinary higher-level sibling-creation rights remain compatible with normal user-profile ancestry.

Clipboard copy writes standard SVG or fragment JSON text, a PNG fallback, and a private HTML envelope for editable AIDraw fragments. Current envelopes are versioned and SHA-256-bound, accept at most 2 MiB of canonical fragment JSON inside at most 16 MiB of HTML, and remain backward-compatible with the exact former `data-aidraw` attribute. Indexed sprite-selection copy keeps that private palette/mask authority and also emits a 1× PNG of the exact selected bounds through the effective source-frame palette, with unselected holes transparent. When no private marker exists, the sprite-selection Paste control may quantize one standard PNG at native size into the selected active-frame exposure at the cursor or `(0, 0)`, using that frame's effective palette plus the document's alpha/dither defaults; the bitmap rectangle cannot retain the private irregular mask or palette identity, and transparent pixels deliberately clear selected cells. Its canonical transaction requires both the planned document revision and target-cel revision, so any intervening canonical edit is preserved and makes the stale bitmap plan retry instead of committing old colors or editability. A malformed, checksum-invalid, unsupported, or whole-artwork envelope that claims AIDraw ownership fails explicitly instead of falling back to a possibly different bitmap. Marker-absent PNG requires matching native/decoded dimensions within the existing 8,192-side/16MP and 1,500,000-byte editable-asset limits; selection conversion additionally retains the existing one-million-cell quantizer/operation limit. Copy rendering and pixel-paste quantization use the supervised raster utility lane; Electron image objects only cross the OS clipboard boundary, and raw image bytes never cross into the renderer. This is an application-private HTML convention, not a new `.aidraw` schema or custom OS MIME, and source/headless tests do not establish cross-application or packaged clipboard compatibility.

Pasting an editable illustration fragment applies its offset once to the whole artwork, preserving nested group layout and local transforms. Masks retain their clipping geometry; a visible or shared mask can require an additional hidden dependency copy. The existing fragment and canonical-operation limits still apply.

Pixel asset transactions must leave every image-collection tile linked to an existing sprite. Removing or changing a referenced source requires updating the references in the same transaction. Complete graphs can be added or removed in either operation order, and rejected transactions leave artwork and history unchanged.

AIDraw PSD export keeps a visible per-layer raster fallback and may add a hidden editable-text companion. A non-null artboard background becomes a visible bottom raster layer, preserving its color and alpha when an editable PSD is reopened. That generated layer counts against both existing PSD record and raster budgets. Supported layer/group/companion opacity uses PSD's normalized 0–1 contract and therefore round-trips at the format's 8-bit precision. Before recursion or layer rendering, export rejects an output tree above 2,048 actual PSD records or depth 64; this includes generated visual-fallback and editable-text companion children and shares the established import limits. It then rejects when retained full-canvas layer/fallback rasters would exceed a shared 64-megapixel expanded-pixel budget; structural groups and metadata-only text companions do not consume that pixel budget, and the final composite retains its separate existing 64-megapixel static-raster bound. Illustration fallbacks render sequentially through a non-mutating source view that neutralizes only the exported layer's visibility, opacity, and blend; the temporary native surface is released after its pixels are copied, while masks, filters, descendants, ordering, and retained image data stay authoritative. Pixel PSD export writes the current frame in exact canonical group/child order, including empty groups and hidden pixel source data; each cel is stored at full source alpha while visibility, opacity, blend, and lock remain separate PSD metadata, so they are not baked twice. Later animation frames are explicitly omitted. AIDraw's binary layer and companion-object locks export as PSD lock-all, and PSD lock-all returns as a locked illustration layer. Individual Photoshop transparency/position/composite/artboard locks are not widened into AIDraw's broader lock and instead produce an import warning. Decoded PSD blend modes outside AIDraw's closed canonical set import as `normal`, with one summary warning and one bounded structured reason for each exact affected layer; AIDraw does not approximate or silently add those blend semantics. Pixel-mode import still creates independent sprites rather than restoring that exported hierarchy. Empty folders retain their group type and position because the pinned decoder's `children` array remains authoritative even when empty. For companions created by AIDraw, a later AIDraw import restores the stored object name, opacity, blend, lock, text box, line height, and a matrix-equivalent full affine transform onto the text object while leaving its synthetic hidden layer neutral; one layer visibility change reveals the visible-relative-to-layer object without showing duplicate text by default. Older translation-only AIDraw companions also recover their stored size and position, but an older file whose former AIDraw export already clamped fractional opacity cannot reconstruct the lost fraction. This private suffix-bound round trip and generated opacity/group/lock/blend-substitution evidence do not reinterpret unmarked PSD text or promise unsupported blend rendering, partial-lock preservation, Photoshop font shaping, effect fidelity, exact transform fields, byte identity, external-producer visual compatibility, pixel-mode import hierarchy, animated-frame PSD export, or lossless PSD interchange.

Illustration lasso selection evaluates canonical object geometry when a gesture completes instead of selecting every object whose rotated bounds overlap. Filled shapes and editable paths use their transformed fill silhouette (including even-odd holes), vector strokes use the same pressure outline as rendering, text and images use their transformed object frame, and stroke-only shapes/paths use their geometric centerline. Click selection likewise treats a supported painted Canvas path as authoritative: empty ellipse corners and even-odd holes no longer fall through to rectangular bounds, rendered arrowheads participate, and the established scale-adjusted edge affordance plus topmost/Alt-cycle order remain. Unsupported groups, malformed paths, non-invertible transforms, paintless objects, or a missing hit-test context retain transformed-bounds fallback so canonical records remain selectable. These are core-geometry selection contracts, not mask, blur, shadow/effect, group-child silhouette, exact skewed screen-distance, or packaged pointer-acceptance promises.

Canonical shape and editable-path strokes now apply the same width, opacity, line cap, line join, dash pattern, and explicit Canvas miter limit in the interactive and headless renderers. Stroke opacity multiplies the existing object/group/layer composite alpha rather than baking a new color or object value, and a nonpainted or zero-width stroke draws nothing. A deterministic raw-RGBA golden binds the supported surface; packaged antialiasing/visual acceptance, custom miter editing, effect/interchange parity, and broad foreign-format claims remain separate.

Canvas text keeps an authored font as its first choice, then uses a private bundled Liberation Sans family when that name is unavailable. Regular, bold, italic, and bold-italic faces are hash-pinned and loaded before the interactive editor mounts; the headless renderer registers the same inlined bytes before illustration output. The release license inventory includes the four hashes and complete OFL 1.1 notice, while package verification requires the exact notice as an app resource on every desktop layout. A maintained missing-family Latin raw-RGBA golden binds this fallback path, not installed-font equivalence, shaping, arbitrary-script coverage, PDF/SVG/PSD font embedding, or packaged cross-platform visual acceptance.

Illustration text content can be edited directly on the canvas with a Select-tool double-click or by selecting one visible unlocked text object and pressing Enter. The multiline editor follows the canonical text box through its object and ancestor-group affine transforms; blur or Ctrl/Cmd+Enter rechecks the visible/unlocked hierarchy before one revision-checked replacement, and Escape cancels. A conflict or newly ineligible hierarchy keeps the draft open. Existing range styles are retained across the replacement, while range typography stays in the inspector. The overlay uses the first-character style for legibility rather than claiming rich-text WYSIWYG layout, broader transformed-group hit testing, or packaged pointer/keyboard acceptance.

Keyboard users can open a searchable current-workspace shortcut guide with F1 or ?, or through the named top-bar keyboard button. These help keys remain available while focus is on document, asset, frame, tag, layer or map-object name navigation; ? stays reserved for the guide. Its bounded source/headless remapping surface owns exactly 40 eligible bindings: all 39 tools displayed across the illustration (19) and pixel (20) rails plus the renderer-owned inspector toggle. The tool rails, guide, live routing, button titles, `aria-keyshortcuts`, and inspector metadata are derived from that same strict human-local map, so no displayed tool remains pointer-only. The strict version-two preference migrates the predecessor 24-binding version-one map without changing any prior default or valid user remap; each newly admitted tool takes its declared default when free or a deterministic unused mode-local fallback when an old remap already owns that chord. Later still-free new mnemonics are reserved before fallback selection, so one new fallback cannot unnecessarily displace another new default. Conflicts, invalid/reserved chords, and actual fixed-handler overlaps are refused without swapping or shadowing another action, and Restore defaults replaces all 40 bindings. Hydration precedes editor mount and survives shell replacement/restart through main-owned atomic persistence without changing artwork, history, native/export bytes, or MCP authority. Native-menu file/history/clipboard forms and existing renderer aliases stay fixed and non-editable in this slice: Ctrl/Cmd+Y is the native-menu Redo accelerator, while Ctrl/Cmd+Shift+Z remains the renderer-owned fixed Redo alias. F1/?, focus navigation, cancel/editing routes, and remaining commands also stay fixed. The vertical tool rail retains one tab stop with Up/Down/Home/End plus Enter/Space, Tab retains the Skip to canvas route, document tabs and All documents retain their roving navigation, and modal dialogs still suppress background commands. Direct keyboard drawing or manipulation, tool-setting alternatives, remaining command/native-menu remapping, complete menu/focus coverage, typeahead, and packaged key-layout/screen-reader/200%-text acceptance remain open.

With an illustration layer or object name focused, type a name to select and focus a displayed match. Repeat a letter to cycle matching rows; collapsed children and filtered-out rows are skipped. Arrows keep their parent/child navigation, and F2 still renames the focused object.

Map, tile and collision property editors offer Automatic, String, Number and Boolean value types. String preserves literal digits, true/false and whitespace; Number and Boolean reject invalid drafts without changing properties. Automatic retains the existing inference rules. **Edit property** loads the exact retained key and its scalar type, including imported whitespace or blank keys. Addressed changes refuse the draft while unrelated newer properties survive; **Reset property draft** clears the fields without changing stored properties. Native storage and Tiled JSON/XML retain exact scalar keys and text. The selected type stays available after a confirmed entry.

The tilemap Layers panel keeps its high-frequency layer tree visible while its lower-frequency geometry and custom-property controls sit behind a named **Map setup** disclosure. The collapsed trigger exposes finite versus sparse-infinite state, orientation, cell extent, and tile size as its accessible description; Enter, Space, or pointer input exposes every predecessor action, and collapsing from a control restores focus to the trigger. This expanded/collapsed choice shares the strict private workspace-layout preference with the inspector width/collapse state, survives editor-shell replacement/restart, and never changes artwork, history, native/export bytes, or agent authority. It is one bounded source/headless progressive-disclosure surface, not arbitrary docking, named workspaces, broad context-panel redesign, or packaged visual/assistive acceptance.

Sprite animation tags are independent inclusive named ranges in stable authored order. They may overlap, nest, or share an identical range, and one frame may show several memberships; none becomes another tag's parent, mask, priority, or merged schedule. The timeline exposes each tag's exact ordinal, range, direction, and active-frame relationship, plus an exact membership total with at most the first four authored-order markers retained per frame and a keyboard route using Left/Right, Home/End, typed names, Enter/Space and F2. Typing a name moves tag focus across pages; repeated letters cycle matches, while Enter or Space selects the focused preview range. Preview and editor/MCP export select one exact tag ID. Human preview and export choices are also bound to the current document and sprite, so another sprite can reuse an ID without inheriting the choice; a missing current tag presents and runs the full timeline, with Forward or the global Ping-pong mode rather than stale tag direction. An open tag draft closes on a sprite switch and cannot submit against another sprite. Batch and CLI export additionally admit one unambiguous case-insensitive name, but duplicate names are refused rather than guessed. GIF, APNG, and sprite-sheet output follows only that tag's existing forward/reverse/ping-pong sequence and authored frame durations. This source/headless workflow does not define multiple-tag scheduling, combined palette-cycle scheduling, hierarchical tags, Aseprite round trip, or packaged assistive acceptance.

The primary pixel-sprite workspace also has a bounded source/headless 200%-text contract. At the ordinary 16 px root its established body/label/caption tiers remain 12/11/10 px; at the declared 32 px root they resolve to 24/22/20 px. Tabs, active tool settings, tools, the focus-visible Skip to canvas route, inspector, sprite timeline and status/zoom remain in their existing order while crowded regions scroll locally instead of silently clipping a critical route. Canvas coordinates, the 138 px timeline boundary, saved inspector width and artwork state do not change. This is not an Electron/browser zoom control or packaged native, screen-reader, arbitrary-panel, 200%-text, high-contrast or hardware acceptance result.

Illustration union, subtract, intersect, and exclude share one Paper.js constructor across the editor and MCP. Editable paths enter that constructor with their stored even-odd/nonzero rule, the generated compound path keeps Paper.js's result rule, and an empty filled result is rejected before either caller can delete the inputs. The first selected object's layer, opacity/blend, fill, and stroke remain authoritative and are copied independently into the identity-transformed result. This is exact source/headless geometry for the supported shapes and paths, not compound-hole node-edit UX, general multi-subpath authoring, packaged interaction, or foreign-format compatibility.

Targeted illustration observation avoids a full-artboard native surface only when visible content is provably backing-translation invariant: integer-positioned, integer-sized solid rectangles with no stroke inside otherwise empty identity structural groups/layers. It renders a four-pixel-expanded local backing and raw-crops the request byte-for-byte; all curves, paths, text, images, gradients, strokes, rounded/fractional/transformed geometry, masks, paint content/cache, opacity/blend isolation, and effects keep the established full render plus raw crop. This is a bounded allocation win for simple sparse illustrations, not a generic region renderer or a change to canonical artboards, save/export, interchange, or observation output limits.

Illustration images support non-destructive canvas drag/aspect cropping plus explicit source-pixel X/Y/width/height fields. Numeric edits preserve fractional coordinates and the current displayed source-pixel scale, and they reposition the transformed local origin so the selected source top-left stays fixed in world space; applying the exact full-source rectangle clears the crop. This is an existing-object edit, not image-byte mutation, replacement/relink, or a new interchange promise. Explicit transform-reset semantics remain undecided.

Illustration custom raster-brush recipes can be copied or loaded as strict version-1 AIDraw brush-library JSON. Import previews without mutation, defaults to fresh-ID/name copies, and offers an explicit custom-library replacement that leaves existing strokes unchanged because their complete recipe and seed are already embedded. The format is capped at 1 MiB and 256 presets and reserves built-in IDs. It does not transfer built-ins, strokes, bitmap tips, folders/tags, application-global settings, or third-party brush formats; packaged clipboard/file interaction remains unverified.

Square-tile map painting has a bounded eight-choice transform panel. Each 32×32 thumbnail uses the same selected tileset crop and diagonal-first H/V matrix as rendering, while the tileset's geometric flip/90°-rotation capabilities decide which square symmetries are available. If a previously selected transform is not permitted for the active tileset, new paint uses identity rather than silently changing it into another geometry; existing GIDs are untouched. Rectangular diagonal previews remain deliberately unavailable until their cell-fitting policy is defined, and packaged layout/pointer acceptance remains unverified.

Pixel-mode APNG import accepts bounded Adam7-interlaced frame payloads through the existing editable-frame path and retains the exact source. Current deterministic evidence covers generated 8×8 RGBA and one-bit indexed/transparency fixtures, including a partial second-frame rectangle; it is not a broad external-producer or packaged-UI compatibility claim.

That editable-frame path also validates palette/transparency ordering and shape before conversion, rejects indexed pixels outside their declared palette, and compares 16-bit grayscale/truecolor transparency keys before reducing display color to the high byte. Exact evidence is limited to generated 2×1 controls plus malformed metadata variants; color profiles, arbitrary producers, and broad APNG compatibility remain outside the claim.

APNG files whose PNG fallback image is separate from the animation are also handled explicitly: the fallback's consecutive `IDAT` stream is validated but not composited, and later editable frames use `fdAT` over a transparent animation canvas. The alternative first-frame-in-`IDAT` layout must cover the full canvas. Current evidence is one generated 2×1 fallback/partial-frame control plus exact invalid layout mutations, not a general producer corpus.

Within that APNG-specific path, unknown critical PNG chunks and malformed/reserved chunk type codes reject rather than being silently interpreted as ordinary pixels. Unknown well-formed ancillary chunks remain ignored and source-retained. This is generated container-hardening evidence, not an allowlist for every ancillary extension or a broad PNG/APNG producer claim.

Pixel GIF/APNG import now preserves a deterministic frame-local indexed palette when every composited frame has at most 255 visible RGBA colors after the document alpha threshold. Existing document-palette colors keep their slots; novel colors take the lowest unused slots and later frames use ID-aligned palette overrides. If any frame exceeds that bound, the entire animation uses the established document-palette quantizer and reports the fallback while retaining the original source. Lossless APNG, ordinary PNG, and sprite-sheet output now bypass Canvas readback for visible pixel leaves with normal blend, including nested groups: one leaf retains its authored RGB while applying the renderer's path-multiplied opacity byte, and multiple leaves use deterministic eight-bit unpremultiplied source-over in canonical order. Non-normal blends or ambiguous fully transparent nonzero colors in a multi-layer composite retain the established Canvas renderer. GIF preserves canonical indexes and global/local RGB tables for its eligible opaque ordinary single-layer shape; another eligible normal composite gets deterministic first-visible-use local indexes when every final pixel is either fully transparent or opaque and the frame has at most 255 visible colors. If any frame has partial final alpha, palette overflow, fractional layer/group opacity, a non-normal blend, or another ineligible shape, the complete GIF retains the established rendered quantizer. Pixel APNG export rejects before frame rendering when scaled width × height × selected-frame count exceeds 64 megapixels because its encoder retains every raw frame; exact GIF eligibility and output instead run as two sequential passes so only one uncompressed exact frame/index plane is referenced at a time. This adds no new GIF aggregate-frame limit: encoded output remains necessarily retained by the artifact encoder, and changing that existing capability requires a separate policy decision. Current evidence is limited to generated APNG/GIF controls, full- and fractional-opacity exact normal composites for lossless output, one exact binary-alpha normal composite for GIF, and one 256-color APNG fallback—not broad producer, color-management, arbitrary composite/blend fidelity, partial-alpha GIF, byte-identical container, streaming-to-disk, or packaged compatibility.

Tilemap observation is allocation-bounded to the requested nonnegative nominal region and decodes only stored chunks whose conservative projected cell envelope can reach that region; the editor applies the same pre-decode filter to its outward-rounded visible viewport, including per-layer parallax, and bounds orthogonal grid-line traversal likewise. Visible map-object paths are filtered by their stroke/selected-handle-expanded affine projected bounds, with order preserved. Sprite base frames, bounded onion neighbors, and wrap copies also use the outward-rounded viewport through the shared region compositor instead of visiting every cel payload. Raster-backed pixel export refuses a whole output above 65,535 pixels per side or 64 megapixels instead of silently resizing it. Oversized canonical maps remain editable and saveable, with the noncanonical native preview replaced by the format's transparent 1×1 fallback when a full nominal preview is unsafe. This does not add a spatial index, expand infinite-map bounds from stored chunks, or define a shifted map origin.

Transient pixel/tile overlays follow the same outward-rounded viewport discipline as base artwork. Flood/replace and stamp previews, marching-ant cells, and replay overlays now submit Canvas work only for conservative projected cell bounds that can reach the view; compact horizontal replay/preview runs are clipped algebraically, including isometric diamond bounds, without expanding their stored operation. Point selections still scan their canonical point array once and retain only visible candidates. This changes no selection, preview, replay, transaction, order, or pixel semantics and is not a spatial-index or packaged frame-pacing claim.

The transparency checker is likewise bounded to the current viewport plus fixed shadow overscan: its global cell phase and artboard-edge appearance remain stable, but only one bounded source rectangle receives the drop shadow and checker cells are clipped at the nominal surface edge. A freeform pixel/tile lasso shows its exact reduced outline while dragging and rasterizes selected cells once on release. Same-direction collinear samples collapse without approximation; 4,096 path vertices, one million candidate cells, and four million boundary steps are explicit fail-closed ceilings, and exceeding any ceiling preserves the prior selection. These are source/headless planner and wiring guarantees, not packaged pointer-latency, Canvas-blur, or frame-pacing evidence.

## Requirements

- Windows 11 x64 is the currently locally verified development target.
- macOS and Linux support is implemented behind the same Electron model and has native packaging/CI definitions. Apple Silicon now has an exact-artifact independent Level 2 MCP + Computer Use PASS in `docs/MACOS_DEVELOPMENT.md`, but both targets remain pre-release until their hosted native and Level 3 release gates pass.
- Node.js 24 LTS and npm (the repository pins `24` in `.nvmrc`)
- Visual C++ runtime required by Electron/native dependencies

## Develop

```powershell
npm ci --cache .npm-cache
npm start
```

Run only the canonical engine, without creating an editor window:

```powershell
npm run start:engine
```

Run the complete fast verification suite:

```powershell
npm run verify
```

Run the repeatable non-GUI Windows v1 performance gate (5,000 vectors, four populated 4K paint layers, a 65,536-tile view, save/export, playback accounting, one-million-cell flood fill, and memory):

```powershell
npm run test:performance
```

The gate writes `test-results/performance-gate.json`; packaged pointer/frame-pacing, high-contrast/display-scale, and tablet measurements remain part of the later Computer Use release pass.

Formal QA retains Smoke, Regression and Release Exhaustive levels with automated, authenticated MCP, native Computer Use and cross-surface evidence. Under the September 28 user direction, ordinary development uses focused non-CU checks; Computer Use is deferred until the next pre-RC gate, in a fresh separate visible `gpt-6-sol` task with its reasoning setting unchanged. No current-RC retest follows from the model change. See [testing workflow](docs/TESTING.md) and [current tester brief](docs/testing/SOL_PRE_RC_PROMPT.md).

Build and launch the packaged-app Playwright scenarios:

```powershell
npm run test:e2e
```

## Desktop artifacts

```powershell
npm run release:current
```

Run that command on the target OS. Forge writes Squirrel + ZIP on Windows, DMG + ZIP on macOS, and DEB + RPM + ZIP on Linux under `out/make`. `out/SHA256SUMS.txt` covers release files and `out/THIRD_PARTY_LICENSES.*` records dependency licenses. Prerelease artifacts do not yet carry a trusted publisher signature; local macOS bundles receive only an ad-hoc integrity signature with a stable app requirement, not Developer ID/notarization/Gatekeeper approval. Verify a downloaded file against the checksum published with its release. The tag workflow builds each OS on a native GitHub runner; a workflow definition is not release evidence until those hosted jobs pass.

On this Mac, `npm run package` and `npm run make` use one reusable primary-checkout development slot, `out/`, separate from the locked September 11 P1 consumer app. The runner refuses active/protected/unknown output, retains source receipts, retires its stopped previous development payload, and reserves a fresh generation in the same slot. It rejects additional Mac output roots and linked-worktree packages. Non-Mac generation policy remains unchanged. Read the [build and consumer workflow](docs/DEVELOPMENT_WORKFLOW.md) before packaging; an empty slot needs no build.

The current transitive advisory review and build-only exceptions are documented in [docs/DEPENDENCY_AUDIT.md](docs/DEPENDENCY_AUDIT.md).

## Connect an agent

Approved native-file opens report validation failures as failed jobs with a decoder reason. Document creation and activation expose only the authenticated agent’s redacted job summaries; private file requests and results remain in the native workspace.

Use `aidraw_help` with `topic=operations` to list supported operation kinds, then add `operation` with an exact kind to obtain its input schema and preconditions. Gradient coordinates use local object pixels. Boolean results must fit the supported single-subpath envelope, and populated object groups stay in their existing vector layer; operation help explains these limits before authoring.


Open Activity, choose Codex, Claude Code, OpenCode, Antigravity, or **Other MCP client**, then select **Show setup**. Add the displayed stdio configuration to that client once. It contains only the stable AIDraw launcher, `--mcp-bridge`, and an optional stable profile path—never a URL, bearer, password, account credential, or per-launch value. AIDraw does not inspect, back up, or edit the client configuration and does not enable login startup.

The client launches the product-owned bridge when it connects. If AIDraw is still starting, the bridge waits safely for the current authenticated engine; after the bounded wait it returns a retryable error rather than using stale state. Normal GUI launch and `<AIDraw executable> --headless` publish the same private current-engine discovery record. Closing the editor window leaves the engine running. Stopping or restarting it invalidates the old bearer and sessions, while the same bridge process privately reinitializes against the new engine—no client configuration change or user transfer is required. See [docs/MCP.md](docs/MCP.md) for the lifecycle and direct-transport boundary.

| Client | One-time stdio snippet format |
| --- | --- |
| Codex | `~/.codex/config.toml` → `[mcp_servers.aidraw]` with `command` and `args` |
| Claude Code | `~/.claude.json` → `mcpServers.aidraw` (`type: "stdio"`) |
| OpenCode | `~/.config/opencode/opencode.json(c)` → `mcp.aidraw` (`type: "local"`, `enabled: true`) |
| Antigravity | `~/.gemini/config/mcp_config.json` → `mcpServers.aidraw` (`command` and `args`) |
| Other | stdio command plus arguments |

Packaged lifecycle commands use the platform’s AIDraw executable (`AIDraw.exe` on Windows, the executable inside `AIDraw.app` on macOS, and `AIDraw` on Linux):

```powershell
<AIDraw executable> --headless     # start the engine with no editor window
<AIDraw executable>                # attach/show an editor on the existing engine
<AIDraw executable> --quit-engine  # explicitly stop the background engine
```

### Batch export CLI

The packaged executable can export a native document without opening the editor or starting the MCP engine. Pixel exports accept an integer 1×–64× nearest-neighbor presentation scale:

```powershell
AIDraw.exe --batch slime.aidraw --scale 8 --save-as slime-x8.gif
AIDraw.exe --batch slime.aidraw --animation-tag "Run east" --scale 4 --save-as run-east.apng
AIDraw.exe -b hero.aidraw --format sprite-sheet --scale 4 --save-as hero-x4.png
AIDraw.exe -b hero.aidraw --format sprite-sheet --palette-cycle "Glow" --palette-cycle-frame "Idle" --scale 4 --save-as glow-x4.png
AIDraw.exe -b world.aidraw --save-as world.tmj
```

The output format is inferred from the destination extension except for `sprite-sheet`, which requires `--format sprite-sheet`. GIF, APNG, and sprite-sheet exports accept one exact animation tag ID or one unambiguous case-insensitive name. Alternatively, `--palette-cycle` plus `--palette-cycle-frame` selects one exact ID or unambiguous name for each and emits one complete derived cycle period; tag and cycle scheduling cannot be combined. Ambiguous names are refused and require the corresponding ID. Because GIF stores centiseconds, a resolved cycle whose `stepMs` is not divisible by 10 is an exit-code-2 validation refusal before publication; APNG and sprite-sheet JSON retain the exact admitted millisecond value. A cycle sprite sheet publishes distinct ordered schedule entries derived from the one selected canonical frame, with exact cycle/frame identity, direction/range, `stepMs`, palette offset, and scale in JSON. Tiled JSON/XML uses `.tmj`/`.tmx` for maps and `.tsj`/`.tsx` for standalone tilesets. Sprite sheets publish a PNG plus referenced JSON metadata; supported Tiled exports publish their document plus every referenced tileset image.

The primary and all companions are one publication set. AIDraw admits every resolved sibling destination before changing any output and rejects duplicate identities or existing members unless `--overwrite` is explicit. A previously absent member is published with an atomic no-clobber sibling hard link, so a file that appears after admission is preserved instead of replaced. Existing regular files remain named while private hard-link backups retain rollback bytes for an explicit whole-set overwrite. AIDraw rolls every earlier member back if publishing or cleanup fails; `--overwrite` therefore applies to the whole set, never just the primary path.

The process exit-code contract is:

- `0`: help, version, or complete export success;
- `2`: command argument or pre-publication validation refusal, including destination collisions;
- `1`: native read, export, publication, or other runtime failure.

Use `AIDraw.exe --help` for the complete command reference. The same scale is available in the pixel-mode Export menu and as `scale` on the MCP `document_export` tool.

Automated local provisioning can request a one-time connection handoff without opening the editor:

```powershell
AIDraw.exe --headless --write-mcp-connection=C:\explicit\private\aidraw-connection.json
```

The explicitly named file contains the localhost URL, current engine-process bearer, active document ID, and owner PID. It is an opt-in caller-owned QA/automation handoff, not the supported durable client setup or an AIDraw credential store. Production does not remove or redact it: restrict it to the current OS user, remove it after transfer, and never reuse it after that PID exits. The maintained QA coordinator redacts only its own declared handoff after confirmed stop. Ordinary clients use the stable bridge instead; normal launches create only product-owned private engine-scoped run state and no durable client bearer.

An unattended launcher can grant process-lifetime authority for a specific folder at the same time:

```powershell
AIDraw.exe --headless `
  --write-mcp-connection=C:\explicit\private\aidraw-connection.json `
  --trust-folder=C:\explicit\agent-output
```

`--trust-folder` only works with that explicit headless bootstrap. It lets agents read exact paths and create new files inside the named folder without an editor window. Existing destinations still require approval, so it never silently overwrites a file. Repeat the flag to grant more than one folder; the grant ends when that engine process exits. This is separate run-scoped file authority, not part of the static MCP connection: ordinary launches make MCP available automatically with no per-launch client setup, while a file workflow still needs human approval or a deliberately repeated headless folder grant.

The public tools are `aidraw_help`, `session_manage`, `canvas_observe`, `canvas_apply`, `history_manage`, `document_manage`, `asset_import`, `document_export`, and `job_manage`. `canvas_apply` discovery includes complete nested contracts for editable illustration object add/replace/move/delete, so a tools-only client can author vectors without inventing entity metadata or hidden stroke fields. Known object kinds cannot fall through the generic compatibility branch. New canonical objects and SVG imports fail closed on path syntax or closure that rendering does not accept, unusable image assets or invalid source crops, irrelevant shape-subtype fields, incomplete replacement geometry, rendered-inert line/arrow fills, and group indices without a parent. Publicly authored and imported SVG paths share one simple-subpath envelope, a conservative 7,000-node arc-expansion ceiling, 2–7,000 retained nodes, a two-micro-unit endpoint floor plus the pinned native converter's ellipse-normalized cubic-survival rule, and no more than one million characters; literal compact SVG arc flags remain editable, renderable, and arc-convertible, while same-endpoint, eccentric native-collapsed, or close-coalesced geometry is rejected. Broader passive parsing keeps older documents readable without promising that a compound, move-only, over-node, oversized, or degenerate predecessor path can enter those native edit workflows unchanged. Native edits narrowly normalize readable predecessor shapes, while direct public replacement stays strict; legacy inverses remain byte-exact through restart. Before document cloning, semantic expansion, quantization, or public image materialization, instant and animated requests share four global/one-per-document preparation leases and one aggregate one-million-sample budget. Each lease captures the exact open-document incarnation before preparation begins and retains it through semantic expansion, batch preparation, scheduler admission, and full or partial apply; closing or replacing that document makes the old edit conflict without mutation or replay. Each admitted request also carries one ingress-to-response image context, refuses a seventeenth distinct projection before base64 decoding or hashing, preserves its 30-second deadline through playback and commit, and reuses one inspection buffer plus one supervised decode for repeated references to an unchanged asset; asset add/delete invalidates that projection. Durable batches bind their private resume authority to the exact recovered document incarnation, so engine restart preserves it while same-ID replacement retires it without replay. Playback notifications are detached independently for each observer, so nested advisory mutation cannot alter queued canonical work or durable trace truth. Durable traces are available at `aidraw://documents/{id}/trace`, and attributed agent rows in Activity can replay their recorded operations. See [docs/MCP.md](docs/MCP.md) for the complete behavior, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for process/security boundaries, and [docs/PARITY_AUDIT.md](docs/PARITY_AUDIT.md) for the audited gap between human and agent workflows.

Discovery also publishes complete closed `pixel.cel.region`, `pixel.tilemap.region`, `pixel.tile-stamps.replace`, and `pixel.tile-stamp.place` branches. A clean tools-only client can therefore derive representative vector, indexed-pixel, and tilemap edits from the served contract rather than undocumented application details.

## Important boundaries

- Canvas and document-model operations require no open window or per-operation approval. Explicit file paths outside prior or launch-time trust, document closes that discard state, and every overwrite remain approval boundaries; pending file-approval jobs wait safely for an editor to attach.
- Human undo/redo never rewinds agent history. An agent can only undo its own session, while the Activity panel can target attributed work. Disjoint actor targets remain independently undoable; later overlapping work creates a non-crossable history conflict instead of silently rebasing through another actor's state.
- A cancelled animated transaction retains only its visible prefix as one undoable partial transaction.
- Addressed imports are parsed in a supervised utility process under byte/dimension/expansion budgets. Returned documents are not admitted until their generic asset metadata and embedded image envelopes pass main-owned checks and each payload completes a supervised decode; invalid results return no document. Sprite-sheet and Tiled companion paths must remain inside the approved root folder after canonical resolution; SVG/Tiled DTD and entity declarations are rejected.
- Renderer recovery diagnostics are written only to a user-selected local JSON file and deliberately exclude artwork, exact approval targets, task IDs, and MCP authority; AIDraw has no telemetry transport.
- Windows remains the release-evidence baseline. Apple Silicon has an independent Level 2 exact-package PASS, while macOS/Linux remain explicitly unverified release targets until hosted native, clean-machine/signing, and Level 3 gates pass. Accounts, telemetry, cloud sync, remote multiplayer, CMYK/16-bit, custom autotile scripts, automatic updates, and lossless Photoshop/PDF round-tripping are intentionally outside this release.

## License

MIT. See [LICENSE](LICENSE).

## Focused map-object deletion

With Select active and the map canvas focused, Delete or Backspace removes the selected map object in one undoable change. Escape cancels a deletion still waiting for its lock. A selected object is scoped to its containing layer. [Source evidence and current limits](docs/AUTONOMOUS_DEVELOPMENT_2026-10.md#focused-map-object-deletion).
