# AIDraw — code rules

These rules cover the code in this repository. On the user's Mac, the project guide one folder up (`../AGENTS.md`) covers who owns the work, what needs the user's approval, builds and reporting. Read it first when it exists. Commands are in [docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md).

The rules before 2026-12-09 are at `git show bf2dae31:AGENTS.md`. They are history, not instructions.

## What must stay true

- **One edit path.** Every document change, human or agent, goes through the canonical transaction reducer in `packages/core`, so validation, attribution, undo/redo, human locks and expected revisions apply the same way to both.
- **Human input stays local and responsive.** Agent activity must not make drawing lag or stall.
- **Agents see what they can do.** Everything an agent can do is described by the served MCP tool contracts (`docs/MCP.md`). There are no hidden fields. An automatic MCP connection grants no file access; files need a human approval or explicit folder trust.
- **No built-in generators.** No generative providers, provider keys or OS secret storage. Old provider fields are read-only for old documents.
- **Sandboxed renderer.** Preload exposes no Node primitives and no generic IPC.
- **Hostile input.** Images, archives, PSD, PDF, SVG, Tiled files, provider leftovers and MCP request bodies can be malformed or malicious. Refuse cleanly; never crash or hang.
- **Honest interchange.** When an import or export loses something, the person sees a warning and so does the agent.
- **Engine lifecycle.** The headless engine stays windowless until shown, survives editor close and renderer crashes, and leaves no processes behind on quit.

## When you change code

- New or changed mutation: add or update its reducer inverse (undo) test.
- Persisted shape or schema change: add a migration and a migration test first.
- Keep client operation ID de-duplication, expected revisions, human locks and per-actor history working.
- UI change: try it in a built app, not only in unit tests. See "Try it in the app" in the workflow doc.
- Never log secrets, source images or needlessly full local paths.
- Fix the shared cause rather than adding a guard per panel.

## How to test

- **Test through real code:** import the module and call it, render the component, or drive the built app (`tests/e2e/`). Never read a `src/` file as text and run pieces of it (`node:vm`, `transpileModule`, `new Function`), and never assert on source text or on sentences in documents. Those tests break when code moves and can't see real failures. The 2026-12-09 pruning removed about 14,600 tests, most of them of this kind.
- **If logic is hard to reach from a test,** move it out of the component into a module and test the module.
- **One test per behaviour a person or agent would notice.** Don't generate hundreds of near-identical cases for one guard.
- **No old-versus-new comparison switches.** Tests describe the current behaviour.
- **Keep the whole suite green.** Run all of it (`npm test`) before a build goes to the user, not just hand-picked files.
- **Smoke check in the built app.** `tests/e2e/smoke.spec.ts` drives the app in `out/` through the smoke check: `AIDRAW_E2E_LAUNCH_CONTEXT=unsandboxed-gui npm run test:smoke`. Run it before a build goes to the user. Some older, longer specs in `tests/e2e/editor.spec.ts` have drifted from the interface; repair one when you touch its area.

## Layout

| Path | What |
| --- | --- |
| `packages/core/` | Document schemas, reducer and inverses, migrations |
| `src/main/` | Electron main process: document service, MCP server, file I/O, engine lifecycle |
| `src/renderer/` | The React editor (canvas, panels, tools) |
| `src/preload/` | The narrow bridge between main and renderer |
| `src/common/`, `src/types/` | Shared types and helpers |
| `tests/` | Vitest unit and integration tests; `tests/e2e/` drives a packaged app with Playwright |
| `scripts/` | Build runner, package verification, QA helpers |
| `docs/` | Specs: `MCP.md`, `FILE_FORMAT.md`, `ARCHITECTURE.md`, `FEATURE_TRACKER.md` (the table starts at "## 1."), `TESTING.md` |

## Docs

- Specs describe the product as it is. Don't append a paragraph per change. Change a tracker row when a feature's status changes, and add one line to `CHANGELOG.md` for each user-visible change.
- No test reads the docs any more, so the old increment logs in `TESTING.md`, `FEATURE_TRACKER.md`, `ARCHITECTURE.md`, `CHANGELOG.md` and `RELEASE_CHECKLIST.md` can be moved out or trimmed freely.

## Git

Commit only when the user asks. No push, merge into `main`, tag or release without the user. One writer at a time.
