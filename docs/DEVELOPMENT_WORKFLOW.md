# Development workflow

Updated 2026-12-13. How to set up, check, build and try AIDraw on the user's Mac, with results from the native Windows check. Who owns the work and what needs the user's approval are covered in the project guide, `../AGENTS.md`. Code rules are in [AGENTS.md](../AGENTS.md). The previous version of this file is at `git show bf2dae31:docs/DEVELOPMENT_WORKFLOW.md`; it is history.

## Toolchain

AIDraw needs Node 24 (`.nvmrc`). Node is not on this Mac's default PATH. Use the full Node 24.14.0 and npm 11.9.0 download in the Codex documents folder:

```bash
export PATH="$HOME/Documents/Codex/shared/node-v24.14.0-darwin-arm64/bin:$PATH"
cd "/Volumes/Viper Vp4300L/AIDraw/working-checkout"
```

The old workers used Codex's private runtime, `~/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node`. That runtime has no npm and can change when Codex updates. Installing Node 24 properly would remove both dependencies; that needs the user's OK.

`node_modules/` is installed. Reinstall only after a lockfile change: `npm ci --cache .npm-cache`.

## Everyday work

- **Choose one outcome.** Start with what someone wants to make, change or export. Describe the result in one sentence. Trace the shortest path through the editor or MCP to the shared document. Reuse an existing report if it already explains the problem.
- **Implement it end to end.** Keep the happy path short and give failures a recovery action. Keep the other surface compatible. A sketch, a backlog, more coverage or a test count alone cannot finish a product request.
- **Check what changed.** Pick the closest [behavior check](TESTING.md). For example, run `npm run focus -- tests/mcp/studio.test.ts` for the compact agent workflow. Check the UI at the size a person will use. Typecheck shared interfaces with `npm run typecheck` and lint the changed files when applicable. If a check fails, fix its cause and rerun only what the fix affected.
- **Finish.** Show the outcome, the checks you used and any real limit. Leave unrelated issues in the tracker if useful. A passing check is a stop condition for that question. There is no periodic review, mandatory stage sequence or requirement to repackage between changes.

## When a build is requested

A build for distribution has its own [release checklist](RELEASE_CHECKLIST.md). Package only for a requested build or when a specific question depends on the native package. A normal source change can finish without replacing the development app. Keep an open development app, personal documents, profiles and evidence undisturbed.

## Build the development app

```bash
TMPDIR="<a folder on the same drive, outside the checkout>/" npm run package
```

- The packager stages a copy of the app in `TMPDIR`, which is on the startup disk by default. Point it at a folder on the checkout's drive but outside the checkout; a folder inside the checkout fails with "Cannot copy ... to a subdirectory of itself".
- The only output is `out/AIDraw-darwin-arm64/AIDraw.app`, the single development slot. Use `npm run make` only when an installer (DMG or ZIP) is needed.
- The runner refuses to replace a build that is running or a folder it doesn't own. It also refuses a slot that holds `out/.aidraw-preserve-package`; removing that marker needs the user's OK. (RC4 held it until 2026-12-09, when the user agreed to replace it.)
- Quit any copy of the development build before rebuilding. If the user has it open, ask them.
- The runner keeps small JSON records of earlier builds under `test-results/development-packages/`.
- After packaging, `scripts/verify-package.mjs` checks the packaged app, including that the image worker's containment code is present and reachable (`scripts/packaged-utility-containment.mjs`). It doesn't pin exact code bytes, so ordinary code changes pass. Its adversarial self-test, including the list of sabotage-style edits it can't see, runs in `tests/main/packaged-utility-containment.test.ts`.

## Try it in the app

Launch the development build with a throwaway profile, so the user's settings and documents are never touched:

```bash
P="$(mktemp -d)/profile"
"out/AIDraw-darwin-arm64/AIDraw.app/Contents/MacOS/AIDraw" --user-data-dir="$P"
```

Ways to exercise a workflow:

- **The smoke check.** `AIDRAW_E2E_LAUNCH_CONTEXT=unsandboxed-gui npm run test:smoke` drives the app in `out/` through the drawing, persistence and agent workflows (`tests/e2e/smoke.spec.ts`, under a minute). Reserve this for delivery. Each test saves a screenshot of where it ended (`test-results/playwright/*/final-state.png`); look at a few.
- **Playwright, against the packaged app.** `AIDRAW_E2E_LAUNCH_CONTEXT=unsandboxed-gui npm run test:e2e:only` runs `tests/e2e/*.spec.ts` against the app in `out/`; set `AIDRAW_E2E_EXECUTABLE` to test another app. Run it from an unsandboxed shell. Add a spec for the workflow you changed. Some older specs in `editor.spec.ts` have drifted from the interface (the QA-06 Wang lifecycle fails on map-setup fields that moved); repair them as you touch them.
- **The agent route (MCP).** See `docs/MCP.md`, "Discovery and cold start". For a scripted session, start the app with `--headless --write-mcp-connection=<file.json>`.
- **Looking at the window.** Take screenshots and inspect them. Controlling the screen needs the user's OK.

Use a fresh output folder for each authorized app run. Preserve existing evidence.

## Windows x64 check

On 2026-12-13 the native Windows worker tested Studio RC6 with an isolated profile on a local drive. The original package from `5b365e12` passed drawing, animation, maps, undo and direct HTTP editing. Relaunching with the same profile failed, and the generated `.cmd` launcher closed its input before the first request.

The corrected package used the same inputs except for `src/main/main.ts` and `src/main/windows-private-directory.ts`, matching commit `efdf8c434fe249381bf1e806021598437094e210`. Package verification passed. The editor saved, exported and reopened both frames in the same profile. Through the generated launcher, Studio created a two-frame sprite, edited it at the expected revision, rejected a stale edit, saved and exported. All stored indices and PNG pixels matched. All test processes exited. Six calls on an open connection took 2.78–3.88 seconds each, with a median of 2.95 seconds.

| Windows test artifact | SHA-256 |
| --- | --- |
| `AIDraw.exe` | `7438dc452260f3bba04e7a0eb4820b70ab115e7f349a1cbabd95a6e84d2853ba` |
| `resources/app.asar` | `681172630428c031eed1447cc6f760b9b545773d874cd4c1bb23ed8efd47fc56` |

The original source run had 9,103 passes, 18 failures and three skips. Every failure passed a focused follow-up. The final eight used the Windows bridge timing allowances and real directory junctions where Windows denied symlink creation. File symlinks were exercised on Mac. The complete Windows suite was run once. The last focused results are in `C:\ad6win\focused-eight\RESULTS.md`.

The worker retained both packages. See `C:\ad6win\combined\RESULTS.md` on the Windows host for the package checks. This check covers an unpacked test build. It does not cover installation, third-party client setup or a game release.

## Locked build for the games

Game projects use a locked build and never a development build. Don't rebuild, move or modify a locked build.

### AIDraw Studio 0.1.0-rc.6 · 2026-12-12

| Field | Apple Silicon build |
| --- | --- |
| App | `/Volumes/Viper Vp4300L/AIDraw/locked/0.1.0-rc.6/AIDraw.app` |
| Source commit | `54fa659689be398257e6f575c4008022f97ef992` |
| Executable SHA-256 | `f8d39a9c8ffa1caf5a7f232eeede6c86107c4d44f18b916fb74bf3f433b6d912` |
| ASAR SHA-256 | `57c0511cd9f65117dfe6ce995311c9ab48e83f513fee9cdc20080ec4ab66e7e1` |

Use the matching `docs/` and `LOCK.md` next to the app. Games choose when to switch. The profile launcher now serves Studio. Existing direct connections keep the original protocol.

The Mac source suite, package verification and editor smoke checks passed. The starter map case passed after the test clicked the middle of the chosen cell. Both the direct connection and profile launcher created artwork, saved a native document and exported a PNG with the expected pixels. Studio also returned paired previews, rejected a stale edit and matched the saved Tiled warning in the owner's import summary. The locked app matched the tested bundle, including every file and symlink.

This internal build has an ad hoc signature and no notarization. The checks above cover the Mac package. Installed client acceptance remains separate. The [Windows check](#windows-x64-check) used its own builds.

### Earlier locks

| | RC5 (offered 2026-12-09) | September P1 |
| --- | --- | --- |
| Name | `0.1.0-rc.5` | `final-findings-20260911-p1` (11 September 2026). The app reports 0.1.0-rc.1 |
| Path | `/Volumes/Viper Vp4300L/AIDraw/locked/0.1.0-rc.5/AIDraw.app`, with matching `docs/` and `LOCK.md` beside it | `/Users/hokomili/AIDraw/test-results/rc1-20260911/final-findings-correction-worktree/test-results/prepared-packages/final-findings-20260911-p1/AIDraw-darwin-arm64/AIDraw.app` |
| Source | commit `c2936c019d1ebda6318afc29d3f43d1a98b9401d` | runtime commit `1ada7560e20077d837296cb55c02da95c94e31d6`, cumulative source `4d7020677b42ef46d17fc8b226abaa2b8957aa3e` |
| Executable SHA-256 | `43e053d0ca5b8f9d1f6bb5bea703010d6fd5190ff64762db40f1e82f731ff39d` | `cbff19929b490f56eff81235715ea56e27cf195c42ef577f121c83fd75059625` |
| ASAR SHA-256 | `4051c87745c72570dd9fe875094750cac77257c2f0551612c31c6f4caa1a04bc` | `e16c0e43a45ac0c852d96a77df46e1c9625d27189d194c243cf136496f981316` |
| Users recorded on 2026-12-09 | Offered through Central | The Engineer Was Replaced and Stitch-Bound |

Before it was locked, `0.1.0-rc.5` passed the full suite, the smoke check, and the game-workflow agent recipe on the locked copy itself, over both the scripted route and the per-profile launcher. Copies of the games' four existing documents opened and exported in it.

`/Users/hokomili/AIDraw` has been a link to `/Volumes/Viper Vp4300L/Retained Internal Projects/2026-12-07/AIDraw` since 7 December, so the path above still works. The steps for promoting a new locked build are in the project guide. Record new locks above the earlier releases.

## Storage

- Everything stays on the external drive. Never build on the startup disk.
- Scratch goes in the session scratchpad or in `test-results/<date>-<topic>/`, which is ignored by Git. Delete your own scratch when you're done.
- About 100 GB of old evidence sits in `../test-results/`, `test-results/`, `.tmp/` and `../.aidraw-migration-20261009/`. Don't add to it, and don't delete any of it without the user's OK.

## Retired from the workflow

These are no longer part of normal work, though the scripts and documents stay in the repo as history:

- Receipts v2 and its scripts (`RECEIPTS_V2.md`, `scripts/receipt-*.mjs`).
- Dual "parent/final subject" runs. The `AIDRAW_*_SUBJECT` switches were removed on 2026-12-09; tests describe the current behaviour only.
- Formal Level 1, 2 and 3 campaigns, owner pins, desktop allocations, independent copies of failures and tester prompts (`docs/testing/*_PROMPT.md`).
- The internal-agent RC dossiers (`INTERNAL_AGENT_RC*.md`, `docs/internal-agent-rc/`).
