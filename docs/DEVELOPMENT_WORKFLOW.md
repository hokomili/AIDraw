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

- **Choose one outcome.** Start with what someone wants to make, change or export. Describe the result in one sentence. Trace the shortest path through the editor, CLI or MCP to the shared document. Reuse an existing report if it already explains the problem.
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
- **The CLI.** Use the [sprite recipe](CLI.md#make-edit-save-and-export-a-sprite) with a fresh profile and output folder. Verify the saved native file and exported pixels.
- **The agent route (MCP).** See `docs/MCP.md`, "Discovery and cold start". For a scripted session, start the app with `--headless --write-mcp-connection=<file.json>`.
- **Looking at the window.** Take screenshots and inspect them. Controlling the screen needs the user's OK.

Use a fresh output folder for each authorized app run. Preserve existing evidence.

## Windows x64 check

The Windows worker built Studio RC7 on a local drive from the same source tree as the Mac package. The worker verified the inputs against Git before running the packaged CLI from isolated profiles. The CLI discovered all 13 Studio tools, read JSON on stdin, created a sprite, rejected a stale revision, and performed undo and redo in one session. The saved native file and PNG matched the expected pixels. Both same-profile recovery and opening the file in a fresh profile succeeded.

A live CLI stream connected over a Windows named pipe to an engine launched with `--headless --no-mcp`. The agent received a subscription event and committed an edit. A competing standalone launch returned `workspace_busy` and exit code 2. The 77-file package inventory was unchanged when the processes exited. See `C:\ad7win\ev\RESULTS.md` on the Windows host for the native check. The Windows scope was CLI and package verification.

## Locked build for the games

**Studio 0.1.0-rc.7 is the shared internal release for new work as of 2026-12-13.** Read `version` and `executable` from the selected host's `current.json`. Run the shared executable in place with a separate profile and output directory for each project. Windows profiles belong on a private local drive.

| Project host | Executable | Project selection |
| --- | --- | --- |
| Apple Silicon | `/Volumes/Viper Vp4300L/AIDraw/locked/0.1.0-rc.7/AIDraw.app/Contents/MacOS/AIDraw` | `/Volumes/Viper Vp4300L/AIDraw/locked/current.json` |
| Windows x64 | `%LOCALAPPDATA%\AIDraw\locked\0.1.0-rc.7\AIDraw-win32-x64\AIDraw.exe` | `%LOCALAPPDATA%\AIDraw\locked\current.json` |

Use [direct CLI commands](CLI.md) without any client setup. `--cli run` accepts JSON recipes. Use `--cli stream` when undo, receipts and job ownership must stay with one agent. `--cli --live stream` connects to an existing owner of the same profile. For existing [MCP clients](MCP.md), the profile launcher uses Studio and direct `/mcp` retains the original nine tools.

### Package identities

Both packages and their bundled guides use [commit `95d0eae2`](https://github.com/hokomili/AIDraw/commit/95d0eae226086a10414ea1542cf5dd7d4f4776f0). Each build's 392 recorded inputs matched the Git tree. The platform's `LOCK.md`, inventory, build input receipt and `docs/` sit beside its application.

| SHA-256 | Apple Silicon | Windows x64 |
| --- | --- | --- |
| Executable | `bbd89b8e226d7aa007eed8c463b99bb72c990fa7a4c5f5cc73dd3d2fcbe9f445` | `800e7e5a61232facaa4ca9d28d320c42b0544c2386a9b886ca9b4dd43227d71e` |
| `app.asar` | `09a45315d99eaf160a06459d37d48768bfb161ce882377313a3c1fd63ed911b1` | `a0fbdaf461d5ffed4ef27b62f9ce58e6e79bb7538e874a3c402cf2be8c5aa17c` |

Mac verification passed portability, type checks, lint, the source suite with one skip, package verification and all editor smoke checks. The [documented CLI recipe](CLI.md#make-edit-save-and-export-a-sprite) reproduced the expected pixels and reopened with the original ID and revision. Both MCP routes created, saved and exported editable artwork. The Studio route verified the starter map, revision checks and Tiled conversion warning. The promoted app matched all 269 files and 14 symlinks of the tested Mac bundle. The Mac app is ad hoc signed. This internal release does not include public installers or notarization.

### Superseded releases

RC7 supersedes RC6 for active projects and personal use. Keep historical artwork, studies and test records associated with their original versions. See `git show 576f1943:docs/DEVELOPMENT_WORKFLOW.md` for the RC6 package identities and prior release history.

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
