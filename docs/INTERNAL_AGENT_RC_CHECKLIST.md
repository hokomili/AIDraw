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
| B01 | A1: authenticated local access/discovery | CLOSED on patched graph — Q01–Q11/Q31–Q33 | Nine tools, closed discovery, per-session SDK ownership, concurrent correlation/attribution, privacy, reconnect, ambiguous-delivery refusal and resource/schema bounds passed. Native/installed/vendor acceptance remains later. |
| B02 | A2: sprite/animation and tileset-backed map | CLOSED on patched graph — Q12–Q15/Q28–Q29/Q33 and 63 applicability rows | Real authenticated authoring, guarded revision/history, native reopen and actual export/reimport passed; illustration compatibility retained. Original matrix fixtures/product sources are unchanged. |
| B03 | A3: native persistence/recovery; 63-case disposition | CLOSED on patched graph — Q15–Q23/Q26 and exact retained/equivalent matrix | Current owned save/reopen, recovery, interrupted-save, malformed and denied/out-of-trust checks passed. The 63 original receipts retain their subject; current equivalence is explicit per case. |
| B04 | A4: PNG, sprite-sheet image/JSON and Tiled | CLOSED on patched graph — Q15/Q22/Q26–Q29/Q32–Q33 | Actual dimensions, timing, references, isometric cells, decode/reimport, output authority and clear unsupported-option refusal passed. Inspect all members of a failed multi-file MCP export before game use. |
| B05 | A5: collaboration and handoff protections | CLOSED on patched graph — Q01/Q10/Q12–Q14/Q22–Q25/Q30 | Human locks, actor history/privacy, safe concurrent busy/refusal/retry, approvals, durable cancellation and handoff checks passed. No native interaction claim. |
| B06 | A6: exact local candidate/evidence/test brief | CLOSED FOR PREPARATION — one protected app; full static verifier passed | [Candidate checkpoint](INTERNAL_AGENT_RC_CANDIDATE.md): independent complete-pair review and all later maintained package checks passed, with 26 containment/drift cases plus typecheck/lint. Exact pins, evidence, prepared test brief and owner handoff contract are complete. Pause before formal/native RC; game launch awaits owner activation. |

## Evidence rules

- Identify each retained result's exact subject, command, case identity and limits. A historical source or installed result is not automatically current native acceptance.
- Use one exact final status per original deferred case: required-and-checked, equivalent-current-evidence with justification, out-of-scope deferral with reason, or concrete blocker.
- Admit filesystem/service checks separately. Keep source-only sandboxing, compiler-cache prevention, receipt capacities and historical validation rules intact.
- Preserve unexpected failures before correction. Retain passed checks and rerun only when a relevant source change, failure or unresolved concern requires it.
- Keep private authority/run-state/profile data out of the package, staged files and public reports.
- Keep the table finite. Additional findings must state their frozen workflow, reproduction, impact and closure evidence; adjacent polish remains deferred.

## Current evidence

The [patched-graph evidence](internal-agent-rc/dependency-remediation.json) records 61 fresh focused cases and actual CLI audit/signature/license results. The [63 applicability rows](internal-agent-rc/candidate-case-equivalence.json) retain prior-subject receipts with explicit current source equivalence. See the [dependency closure](INTERNAL_AGENT_RC_DEPENDENCIES.md). Original failures and earlier evidence remain intact; no source result is formal RC acceptance.

## Candidate preparation and stop

- [x] B01–B05 and all demonstrated frozen-flow blockers are closed with attributable evidence.
- [x] Source/prerelease metadata and known limitations are coherent; the exact 375-file package source-input boundary is recorded.
- [x] Source dependency, license and static evidence is recorded; full maintained static package verification passed.
- [x] Exactly one maintained local Mac candidate is built in `out/`, with generation/source-input/launcher/ASAR/bundle identities, and protected against replacement. Independent review and full maintained static verification passed on the unchanged app.
- [x] The [candidate index](internal-agent-rc/candidate.json) links all 63 final dispositions/current applicability, limitations and the [prepared held test brief](INTERNAL_AGENT_RC_TEST_BRIEF.md).
- [x] Preparation stops here, before independent/formal RC, CU/native/installed/vendor acceptance or full packaged regression. No tester or campaign was started.

Do not run `test:level*:auto`, packaged E2E/native-lifecycle campaigns or release-certificate verification as preparation. The maintained package verifier remains part of candidate preparation. The existing [release checklist](RELEASE_CHECKLIST.md) and all public/stable gates remain separate and open until their own evidence exists. No tag, push, publication, consumer promotion, Windows test, new tester or subagent is authorized here.
