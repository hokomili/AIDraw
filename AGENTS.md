# AIDraw — code rules

These rules cover the code in this repository. On the user's Mac, the project guide one folder up (`../AGENTS.md`) covers who owns the work, what needs the user's approval, builds and reporting. Read it first when it exists. Commands are in [docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md).

The rules before 2026-12-09 are at `git show bf2dae31:AGENTS.md`. They are history, not instructions.

## What must stay true

- **One edit path.** Every document change, human or agent, goes through the canonical transaction reducer in `packages/core`, so validation, attribution, undo/redo, human locks and expected revisions apply the same way to both.
- **Human input stays local and responsive.** Agent activity must not make drawing lag or stall.
- **Agents see what they can do.** The [CLI](docs/CLI.md) and [MCP](docs/MCP.md) share the same tool registry. Expose every supported field in the served contract. Keep schemas, direct commands and live connections in sync. Connecting grants no file access. Files need human approval or explicit folder trust.
- **No built-in generators.** No generative providers, provider keys or OS secret storage. Old provider fields are read-only for old documents.
- **Sandboxed renderer.** Preload exposes no Node primitives and no generic IPC.
- **Hostile input.** Images, archives, PSD, PDF, SVG, Tiled files, provider leftovers and MCP request bodies can be malformed or malicious. Refuse cleanly; never crash or hang.
- **Honest interchange.** When an import or export loses something, the person sees a warning and so does the agent.
- **Engine lifecycle.** The headless engine stays windowless until shown, survives editor close and renderer crashes, and leaves no processes behind on quit.

## Deliver a usable change

1. Name the action that should be easier and the outcome the user or agent should see. Check for existing work before editing.
2. Build the whole path through the shared engine. For a new feature, decide how a person finds it, how an agent discovers its inputs and how either recovers from a mistake.
3. Follow [the development workflow](docs/DEVELOPMENT_WORKFLOW.md). Check the affected behavior once, fix any real issue and stop when the outcome works. Only repeat a check after a relevant change or an inconclusive result.
4. Update the affected user or API reference in place. Report what works and any gap. Old checklists, design proposals and past test findings never assign work.

Keep operation ID de-duplication, revisions, locks and per-actor history intact. Cover undo for a changed mutation and migration for a changed stored shape. Never log secrets, images or unnecessary paths. See [testing](docs/TESTING.md) for how to choose a check.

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
| `docs/` | Current product and API references. The December 9 design proposals in `docs/DESIGN.md` and `docs/design/` are optional local drafts. |

## Git

Commit only when the user asks. No push, merge into `main`, tag or release without the user. One writer at a time.
