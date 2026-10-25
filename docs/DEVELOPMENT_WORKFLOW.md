# Locked consumers and bounded development

The September 28 user instruction resumes the adopted AIDraw product direction. Consumer applications remain locked while development proceeds separately. It authorizes no merge to main, tag, push or release.

## Consumer lock

The retained Mac lock is September 11 P1, runtime `1ada7560e20077d837296cb55c02da95c94e31d6`, cumulative source checkpoint `4d7020677b42ef46d17fc8b226abaa2b8957aa3e`. Its app is at:

`/Users/hokomili/AIDraw/test-results/rc1-20260911/final-findings-correction-worktree/test-results/prepared-packages/final-findings-20260911-p1/AIDraw-darwin-arm64/AIDraw.app`

The September 28 static identity check matched executable SHA256 `cbff19929b490f56eff81235715ea56e27cf195c42ef577f121c83fd75059625` and ASAR SHA256 `e16c0e43a45ac0c852d96a77df46e1c9625d27189d194c243cf136496f981316`. This is a consumer pin, not a new release certificate. The current source checkout is free to advance; its HEAD does not repin the app.

Use the complete app in place with consumer-owned isolated profiles and output roots. The manager maintains current consumer coverage and exact production entry points in `/Users/hokomili/Secretary/shared/projects/aidraw.md`. Coordinate consumer-file changes with their owner. Preserve frozen benchmark configurations, reports, source, output and profile history; historical subjects must not silently become current defaults.

## One Mac development package

The only reusable development slot is `/Volumes/Viper Vp4300L/AIDraw/working-checkout/out/`, with its app at `out/AIDraw-darwin-arm64/AIDraw.app` on this host. The October 9 adoption moved active development to this external checkout; preserved original source/Git/private/evidence and consumer paths retain their historical locations. Existing chat APIs can still report the internal path, so use the external checkout explicitly for every repository command. The slot may remain empty. Do not build merely to occupy it. Only the explicitly authorized October 26 five-game batch may temporarily borrow an exact protected generation under the candidate owner contract. Established consumer locks remain unchanged; replacement waits for borrower release and explicit repinning.

Run `npm run package` or `npm run make` with Node 24 from the primary checkout. The maintained runner serializes builds, rejects alternate Mac output roots and linked worktrees, and retains mandatory package verification. Forge's Mac pre-package hook requires that runner's live lease. Non-Mac output-generation rules remain unchanged.

Each build still reserves an absent generation. Before the next build, the runner retires only its own stopped development generation, preserving its generation and source-input manifests under `test-results/development-packages/`. It then creates the next generation in the same slot. It never rewrites a live app path. No permanent timestamped package copies accumulate. Installers produced by `make` belong to this slot too.

Replacement refuses symlinked/unowned output, changed generation identity, an app/process using the slot, unexpected top-level content, or an `out/.aidraw-preserve-package` marker. A failed/interrupted operation remains visible: a stale `.aidraw-development-build.lock/` or an unowned partial output requires owner inspection, not automatic deletion. Stop only the exact owned development engine before rebuilding. Keep reports, user documents, profiles and unique evidence outside disposable `out/`.

The P1 app is outside this slot and immutable. The retained P25 app is a named full-campaign recovery/evidence baseline, not a floating development version. ModelBenchmark's old r2 is a consumer-owned historical subject; its owner decides its continued retention. Do not remove either as ordinary slot cleanup.

At the next RC, freeze one candidate, preserve its receipts/evidence and mark the slot protected before any subsequent development replacement. Any promotion to a consumer lock or extra retained exception requires an explicit owner disposition. Existing exact-source, independent review, package verifier and release requirements remain; changing storage does not grant acceptance.

## Testing cadence

No Computer Use or independent tester starts during this setup. Future Computer Use occurs at the next pre-RC gate, using a fresh separate visible `gpt-6-sol` task. Keep the task's configured reasoning setting; record the actual effective setting rather than prescribing a new override. No subagents, duplicate campaigns or routine status loops. Historical Luna/Astra results remain untouched.

During development use focused non-CU checks appropriate to actual code changes. They are not formal Level 1/2/3 certificates. Use [the current tester brief](testing/SOL_PRE_RC_PROMPT.md) only when the next pre-RC gate is actually assigned. The release verifier now expects Sol for a new candidate and a recorded reasoning setting; it does not rewrite old certificates.

## Receipt storage

October 10 infrastructure uses [bounded receipt-v2](RECEIPTS_V2.md), anchored to completed 545. New deltas retain sealed history, complete membership and fresh byte proofs, with independent current-original preservation and enforced capacity/growth guards. The compact `test-results/receipts-v2/checkpoint-v2.json` explicitly supersedes the frozen historical v1 index for current development. Existing v1 receipts, validators, failures and physical-copy identities remain intact.

## First resumed product slice

Completed a source review of residual sidebar cancellation after setup. Three failing regressions showed that a pending drag could overwrite a later keyboard sizing command or Reset. The correction cancels the old capture/preview before applying the new intent, while unrelated keys retain the drag. All 16 focused layout checks pass; document state/history and the consumer app are unchanged. Native held-pointer/blur acceptance remains deferred to the next pre-RC gate. This stays within the adopted defect-first input/workspace direction and does not restart the closed full campaign or add new product scope.
