# Internal-agent RC preparation checklist

This table executes the [October 25 frozen scope](INTERNAL_AGENT_RC_SCOPE.md). Baseline: checkpoint 699 / `c65d39db54b6ecd61833e28a852056196ced5652`. Source metadata is now coherently `0.1.0-rc.2`; exact package identity remains part of A6.

## Initial admission

- [x] Independently verify the original human instruction and completed Chief Secretary turn, then read the designated manager's frozen scope.
- [x] Confirm the adopted external checkout is clean at the baseline and the sole reusable `out/` slot is absent.
- [x] Preserve preflight read/refusal/truncation records and complete the applicable copies-first/live-originals-second recovery gates before correcting those reads.
- [x] Close all 63 deferred case dispositions: 61 required-and-checked and 2 equivalent-current-evidence, with original assertions/refusals retained; see the [case matrix](INTERNAL_AGENT_RC_DEFERRED_CASES.md). Native persistence/recovery remains open.
- [ ] Complete the six finite work items below; retain precise source, service, filesystem, package and native-evidence distinctions.

## Finite readiness and blocker table

An OPEN evidence review is a bounded preparation task, not a claim of a reproduced product failure. Record a concrete finding only against one of these packages. Close an item with exact evidence or an explicit justified frozen-scope disposition.

| ID | Workflow | Current disposition | Next required closure |
| --- | --- | --- | --- |
| B01 | A1: authenticated local access/discovery | CLOSED for preparation — M01–M10 and S15 | Nine tools, cold help/discovery, auth/session restart, attribution, owner privacy, stdio reconnect and ambiguous-delivery refusal are checked. Installed/vendor/native acceptance remains at the later gate. |
| B02 | A2: sprite/animation and tileset-backed map | CLOSED for preparation — case matrix, M11–M13, F01, S13–S14 | Representative authenticated creation, guarded revision/retry, actor Undo/Redo and real native/export/reimport evidence retained; illustration SVG and animation compatibility checked. |
| B03 | A3: native persistence/recovery; 63-case disposition | CLOSED for preparation — all 63 dispositions plus F01 and S01–S08/S11 | Real owned save/reopen, concurrent-save isolation, workspace/journal recovery, malformed input and denied/out-of-trust safety checked. Failure injection and coordinator-only approval limits are explicit. |
| B04 | A4: PNG, sprite-sheet image/JSON and Tiled | CLOSED for preparation — F01, S07, S11–S14 | Retained PNG/sheet/Tiled files were decoded and reimported; dimensions, timing, references and isometric cells checked. Unsupported scales and companion-folder escape fail clearly. Failed multi-file MCP export directories require inspection before game use. |
| B05 | A5: collaboration and handoff protections | CLOSED for preparation — map/history matrix, M09/M11–M13, S07–S10/S15 | Real lock/history, job ownership, approval denial, durable cancellation before/after dispatch and private handoff failure checks retained. Native UI acceptance remains open. |
| B06 | A6: exact local candidate/evidence/test brief | BLOCKED — current registry check has 22 high-severity advisory/version matches (16 distinct advisories); no candidate built | See [dependency review](internal-agent-rc/dependency-review.json). Source typecheck, lint, exact dependency policy and license inventory passed. Manager must settle dependency-baseline remediation/risk disposition before one protected package can be qualified and handed off. |

## Evidence rules

- Identify each retained result's exact subject, command, case identity and limits. A historical source or installed result is not automatically current native acceptance.
- Use one exact final status per original deferred case: required-and-checked, equivalent-current-evidence with justification, out-of-scope deferral with reason, or concrete blocker.
- Admit filesystem/service checks separately. Keep source-only sandboxing, compiler-cache prevention, receipt capacities and historical validation rules intact.
- Preserve unexpected failures before correction. Retain passed checks and rerun only when a relevant source change, failure or unresolved concern requires it.
- Keep private authority/run-state/profile data out of the package, staged files and public reports.
- Keep the table finite. Additional findings must state their frozen workflow, reproduction, impact and closure evidence; adjacent polish remains deferred.

## Current evidence

The [maintainer evidence index](internal-agent-rc/maintainer-evidence.json) binds 29 additional focused checks to their actual Native completions and retained files. The 63-case matrix remains separately attributable. One initial workflow expectation and one zero-write controller admission were corrected after preservation; passing cases were retained without replay. No product runtime change was needed. These are source/service/filesystem preparation results, not formal RC acceptance.

## Current preparation blocker

The [source static/license record](internal-agent-rc/preparation-static.json) is retained. A fresh primary-registry advisory check matched 58 advisory/version rows, including 22 high-severity rows across 16 distinct advisories. This is a current version-range finding, not a reproduced exploit or npm CLI certificate. The locked runtime and tooling baseline needs an explicit manager disposition; no app has been built, launched, copied, promoted or submitted to formal testing.

## Candidate preparation and stop

- [x] B01–B05 and all demonstrated frozen-flow blockers are closed with attributable evidence.
- [ ] Source/prerelease metadata and known limitations are coherent; the package source-input boundary is explicit.
- [ ] Source static/license evidence is recorded; the fresh dependency-advisory gate is unresolved, and static package evidence awaits a candidate.
- [ ] Exactly one maintained local Mac candidate is built in `out/`, with generation/source-input/launcher/ASAR/bundle identities, and protected against replacement.
- [ ] The evidence index includes all 63 final dispositions, remaining limitations and a prepared independent test brief.
- [ ] Stop immediately before independent/formal RC, CU/native/installed/vendor acceptance or full packaged regression.

Do not run `test:level*:auto`, packaged E2E/native-lifecycle campaigns or release-certificate verification as preparation. The maintained package verifier remains part of candidate preparation. The existing [release checklist](RELEASE_CHECKLIST.md) and all public/stable gates remain separate and open until their own evidence exists. No tag, push, publication, consumer promotion, Windows test, new tester or subagent is authorized here.
