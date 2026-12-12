# Contributing to AIDraw

Thank you for helping improve AIDraw. Every contribution must keep three things true: human pointer input stays local and responsive, every change goes through the canonical transaction reducer, and anything an external agent is allowed to do is explicit and reviewable.

## Setup

Use Node 24 (see `.nvmrc`). macOS on Apple Silicon is the main development platform; Windows and Linux builds are produced by CI.

```bash
npm ci --cache .npm-cache
npm start
```

`npm run verify` runs the portability check, typecheck, lint and the full test suite. `npm start` runs the editor from source. See the [development workflow](docs/DEVELOPMENT_WORKFLOW.md) for setup and everyday checks.

## Change expectations

- Add or update the reducer inverse (undo) test for every mutation operation.
- Add migration coverage before changing a persisted shape or schema version.
- Keep client operation ID de-duplication, expected revisions, human locks and per-actor history working.
- Treat corrupt images, archives, provider leftovers, Tiled files, PSD/PDF/SVG input and MCP request bodies as hostile input.
- Keep Electron renderers sandboxed. Do not expose Node primitives or generic IPC through preload.
- Never log secrets, API keys, bearer tokens, source images, or needlessly full local paths.
- When interchange loses information, show a warning and keep a faithful fallback. The warning must reach agents as well as people.
- Check the changed workflow using the [smallest relevant check](docs/TESTING.md).

## Pull requests

Keep changes focused. Explain the user-visible behaviour and any security impact, include screenshots for UI changes, and list the commands you used to check the change. Do not commit generated `out/`, `.vite/`, caches, credentials, `.aidraw` recovery files or test evidence.

By contributing, you agree that your contribution is licensed under the repository's MIT license.
