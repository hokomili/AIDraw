# Internal-agent RC dependency remediation

The October 26 B06 decision is implemented without a risk waiver. The reviewed graph keeps 52 direct dependencies, 699 external registry records and both local workspaces. Twenty-four package versions changed within the affected runtime and test/build dependency closure.

MCP server/core are 2.3.0, Zod is 4.6.6, Hono is 4.13.11 and Electron is 43.8.1. Vite/Vitest and affected transitive URI, brace, cache, source-map and Undici versions are pinned. The existing Node adapter 2.0.0 is retained: its server peer range admits 2.3.0. No provider or unrelated product work was added.

The [current evidence index](internal-agent-rc/dependency-remediation.json) records 34 fresh workflow/resource checks and 27 security-policy cases, passing typecheck/lint, zero vulnerabilities in both actual npm CLI production and explicitly complete audits, registry signature/attestation verification with empty invalid/missing results, and the refreshed 662-entry license inventory. The original 58 advisory/version matches are individually outside their recorded vulnerable ranges. Original reports, setup failures and recovery gates remain retained.

The host constructs one server and transport per session. A new real concurrent-session test checks overlapping JSON-RPC IDs, actor attribution, nonmutating busy refusal, exact retry and idempotency. The earlier test expectation of two immediate commits was corrected to the established admission contract after preservation; product behavior was unchanged.

All 358 original product/core source inputs and all four deferred-case fixtures remain byte identical. The [63 candidate applicability rows](internal-agent-rc/candidate-case-equivalence.json) retain their original exact dispositions and justify source/model/filesystem equivalence on the new graph. Zod is the changed reachable validation component; current schema, canonical authoring, malformed-input, persistence and history checks requalify that boundary. MCP/Electron/build changes do not execute in those renderer/service cases. These are explicit equivalence claims, not 63 new pass receipts.

The ordinary source/owned-root guards, cache-disable requirement, 64 MiB/250-artifact envelope, 2 MiB metadata limit, 16 MiB Native capture bound, independent preservation and physical recovery reserve remain in force. An oversized prospective capture batch was rejected before any child and split without relaxing limits. Local dependency installation used a separate declared managed-tree/cache plan, lifecycle scripts disabled, exact reviewed lock and constrained write roots.

The Node canvas binding loaded and rendered exact pixels; representative editable native, PNG, sprite-sheet and isometric Tiled outputs also passed under the new graph. This does not qualify Electron/native/installed acceptance. Historical Chromium-derived harness budgets retain their identity and require the new exact package to prove native behavior.

B01–B05 are closed for preparation. B06 still requires the sole maintained package, its protected generation and source/launcher/ASAR/bundle identities, the independent test brief and the bounded five-game launch/isolation/export contract. No candidate, native/formal RC test, consumer repin or publication is claimed here.
