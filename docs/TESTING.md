# Choosing a check

Start from the mistake someone would notice. Prefer a short check that would catch it. Review an existing result before running the same check.

| What changed | Useful evidence |
| --- | --- |
| A command, formula or reducer | Exercise the public function with realistic input. For a mutation, include undo. |
| The [agent CLI](CLI.md) | Use `tests/main/agent-cli.test.ts` for standalone and live calls. `tests/mcp/studio.test.ts` compares tool fields and resource discovery on both surfaces. For packaged argument or pipe changes, run the affected command in an isolated profile. |
| An MCP tool | Use an authenticated local client. Read the result the client sees and check the resulting document or refusal. |
| A panel or shortcut | Render the real component, perform the action and inspect the layout. Use an isolated profile. |
| A saved shape | Open a prior fixture through the migration and check the saved result. |
| Native startup or packaging | Exercise that behavior in the one development slot. |
| Documentation | Follow the example or check its links. |

Use `npm run focus -- <path> [more paths]` with specific Vitest files or folders. The command refuses an empty selection. Use `npm run typecheck` for shared types and `npx --no-install eslint <files>` for changed code.

Import real code. Avoid source-string checks, extracted snippets, documentation assertions and large permutations that repeat a single behavior. A reproducible defect deserves a regression case when one adds value. Stop after the relevant evidence answers the question. A new result is needed if the fix changes the behavior or the evidence was inconclusive.

Whole-suite, package and smoke checks belong to [delivery](RELEASE_CHECKLIST.md). Do not launch independent tests, desktop control, paid evaluations or platform campaigns from this guide. Source, packaged behavior, installed-client acceptance and release readiness are distinct claims.

See [development workflow](DEVELOPMENT_WORKFLOW.md) for setup and isolation. The historical run log remains available with `git show 64784db1:docs/TESTING.md`.
