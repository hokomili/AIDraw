# September 11 final-campaign corrections

The user's “ok, we should fix the issues first” authorizes these corrections and focused validation after the completed September 10 Mac campaign. The old campaign remains FAIL and immutable. This checkpoint does not establish release readiness.

Runtime source is clean commit `1ada7560e20077d837296cb55c02da95c94e31d6`. It corrects explicit paint-layer targeting with captured revision guards, SVG default text sizing and malformed-geometry warnings, complete PNG import validation, Onion/Cycle accessibility state, and subscribed document-catalog updates. Sidebar pointer completion and the Group/chrome test controllers also have bounded corrections. The old sidebar failure's product-versus-controller cause remains unresolved.

Development verification passes portability, typecheck, lint, 264 test files / 1,975 tests plus one platform skip, performance and strict native chrome-driver compilation. Evidence is retained under `test-results/rc1-20260911/` in the saved checkout; the independent tester reuses these results without duplicating the source suite.

## Independent package review and admission

Single-use P1 is `test-results/prepared-packages/final-findings-20260911-p1` in the correction worktree. The initial package command built the bundle but exited 1 because the new complete main/worker pair was absent from the existing allowlist. That original result remains preserved.

Fresh independent Astra/high task `01a08dce-c094-7512-aa3d-ad0debe41b82` returned a bounded static review PASS, with no blocker. Its report is retained at `test-results/astra-high/final-findings-20260911t001341z-focused-level1/static-review.md` in the saved checkout, SHA256 `9074d05d6aa9b78da248c0cb77baeaab3a10101fa336a589baedd6a2f5e67dbc`. The reviewer independently extracted and parsed all 16 emitted JavaScript files, rehashed 686 source files and 271 package inputs, compared complete predecessor sources with binding-aware analysis, and reviewed affected emitted control paths. This supports bounded static admission, not universal semantic equivalence or native behavior.

| Subject | Bytes | SHA256 |
| --- | ---: | --- |
| Complete main | 2,813,770 | `e996ed6b283be21d137b9aaa5e07447a697f7c4c2956fee97558ef074b0752ff` |
| Complete worker | 226,543 | `0bb7f357b043c07f1e0805cb55c6f6cf9d5627ee796d314fc34df4b70d2798d8` |
| ASAR | 49,152,769 | `e16c0e43a45ac0c852d96a77df46e1c9625d27189d194c243cf136496f981316` |
| Launcher | 53,056 | `cbff19929b490f56eff81235715ea56e27cf195c42ef577f121c83fd75059625` |

Only this reviewed pair is added as `reviewed-main-worker-pair-20260911-final-findings` and selected by the mandatory package verifier. All previous entries and adversarial controls remain unchanged. Admission scripts and this document are separate from the frozen runtime/build inputs. The owner consumes the designated review without repeating the review or full evidence audit.

The complete mandatory package verifier passes on the unchanged P1 package; receipt SHA256 `0140acfbcd9773efa8867aadad83dd1294e143036e6c060a584637dcade27524`. The admission test file passes 25 tests, targeted lint passes, and the diff has no whitespace errors. The independent focused package/native checks remain pending. The selected scope is the six findings, sidebar behavior, the two failed automated cases and Level 1 smoke. No full release campaign, Windows test, tag, push or publication is assigned.
