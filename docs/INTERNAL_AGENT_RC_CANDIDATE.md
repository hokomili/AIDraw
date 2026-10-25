# Internal-agent RC candidate checkpoint

Candidate preparation is complete. The sole Mac app is protected and the full maintained static package verifier passed. **Pause here, before independent/formal RC or native testing.** The owner still controls activation of the bounded game-use contract.

Built source: `5212888f19ec854995b4f4bda015b3e5d76a2577`, version `0.1.0-rc.2`. Verifier-policy commit: `9802b0a34bf1339e0fce12d9589837829f41bb4f`. Node 24.19.0/npm 11.13.0, packaged Electron 43.8.1. The [candidate/evidence index](internal-agent-rc/candidate.json) keeps compiled source, later policy and evidence subjects separate.

| Identity | SHA-256 |
| --- | --- |
| Launcher | `d7f1da2cc5f5e1f4b90f4e57a6efc205518774a8f2b619aba9f3180e915b5789` |
| app.asar | `6e11568309c4cf812e6e2efa090b847de163acf118635f09aa956e0b73974149` |
| Entire .app bundle under the recorded JSONL policy | `761ef4c3c99d73753b251c005d9d5db483c6c24c224d98d36140240d95fd847d` |
| Generation receipt | `44256aabdd89de59f48fad878ccd61aa9fb96e2bbd0cbfd44b4cf0eec2e3ab3b` |
| Source-input receipt | `9ef044c7bfc806b4a1bb3d3c31b64223aa6d0207323d8c66537c5b2132357add` |

`out/.aidraw-preserve-package` holds `out/AIDraw-darwin-arm64/AIDraw.app`. All 375 first-party source-input records match the built subject. The complete 606-member app bundle is unchanged. Policy/documentation changes are outside that input manifest; no rebuild was needed and no application was launched.

The [independent complete-pair review](internal-agent-rc/emitted-pair-review.json) accepts exact main2916843 / `4f554bc30cafcdb49db7c31cc5d22b41f1008f7ece9c4b730f47ca7d6e553488` and worker257290 / `004486a88396b768cb43aa77d1a09d29427476304ac21cbb838ee4f891acd0ff` for the distinct `reviewed-main-worker-pair-20261026-internal-agent-rc2` production identity. Earlier subjects and fixture separation remain. No semantic selector or negative control was weakened.

The full verifier passed identity/drift controls and every later pressure, observation/quantization/export/import result, security/fuse, license, dependency, Electron-version and source-input check. Its static result is [retained](</Volumes/Viper Vp4300L/AIDraw/working-checkout/.tmp/rc-internal-agent-20261025-98381805-477d-4c14-aafc-49b58333db0a/candidate-static-verification-v1/verification.json>), SHA-256 `4cead39802748c2f14b8436cb9ffb3039e0409d617f9243a7266490b1abbe3d9`. Mac signature verification passed as local ad hoc signing with stable identifier `com.electron.aidraw`; this is not a public distribution certificate.

[Dependency remediation](INTERNAL_AGENT_RC_DEPENDENCIES.md) has 61 fresh focused checks. The reviewed registration adds 26 containment/drift/fixture-separation cases, with typecheck and lint passing again for those changes. All 63 original dispositions and current-graph equivalence rows remain separately attributed. Original build/wrapper failures and review packet are preserved; they were not rewritten as successes.

The [test brief](INTERNAL_AGENT_RC_TEST_BRIEF.md) is ready for a separately authorized independent run. The [five-game consumer contract](internal-agent-rc/consumer-contract.json) has exact launch/stdio/quit commands, serial lane, private profiles, trust/export roots, format/approval limits and release/repin ownership. It remains `launch_allowed:false` until the AIDraw owner completes the downstream handoff. Existing locked P1 consumers retain their app. No formal RC/CU/native/installed/vendor/Windows test, game launch, push/tag or publication occurred.
