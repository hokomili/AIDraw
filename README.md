# AIDraw

A local desktop studio for illustration, pixel animation and tile maps. Draw in the editor or let an agent work through the same engine. A person can open the window on a running headless session and refine the same editable document.

## Make something

| Start with | Use | Take away |
| --- | --- | --- |
| Illustration | Editable shapes and paths, text, paint, masks and effects | SVG, PNG, PDF or PSD |
| Sprite | Indexed colors, layers, cels, animation tags and onion skin | PNG, GIF, APNG or a sprite sheet |
| Tile map | Tilesets, terrain, collision shapes and finite or infinite maps | Tiled JSON or XML |
| Pixel project | Multiple sprites, tilesets and maps in one document | Editable assets and engine exports |

Press **⌘K** on Mac or **Ctrl+K** elsewhere to find a drawing tool, open a panel, switch documents or change the theme. **F1** lists shortcuts. **Fit** centers the canvas. **1:1** shows a source pixel at one canvas pixel.

- **Illustration** starts with layers and drawing colors in the inspector. Select an object to edit its properties. Expand **Artboard & guides** for canvas settings.
- **Pixel Sprite** puts frame timing below the canvas. Use the indexed palette to choose a color and the timeline to add frames.
- **Pixel Tilemap** starts empty. Select **Add starter tiles**, choose a tile sample and drag to paint. The source artwork is editable under **Assets**.

Save an editable **.aidraw** copy to keep layers and history. **Export** creates an interchange file. **Agents** opens Activity for file approvals, checkpoints, session details and import or export reports.

## Use an agent from the shell

[Studio RC7](docs/DEVELOPMENT_WORKFLOW.md#locked-build-for-the-games) includes the [agent CLI](docs/CLI.md). All Studio commands run without MCP setup or a window. An agent can use single commands, run a JSON recipe, or keep an interactive stream open for undo and jobs.

```sh
AIDraw --cli tools
AIDraw create sprite --width 32 --height 32 --name Hero
AIDraw --cli aidraw_help --query terrain
AIDraw --cli stream
```

Use `--live` to work in the selected profile's running editor or background engine. Start a shared engine with `AIDraw --headless --no-mcp` for CLI access alone. The [sprite recipe](docs/CLI.md#make-edit-save-and-export-a-sprite) creates, paints, saves and exports an editable sprite.

## Connect an MCP client

Open **Activity**, choose your client and select **Show setup**. Add the displayed launcher to the client once. Start AIDraw normally or with `--headless`. A connection can edit open documents. File access still requires approval or explicit folder trust. Overwrites require approval.

An agent can start with `sprite_create` for animation, `map_create` for a layout with tiles or `draw` for an illustration. For existing art, use `canvas_observe` and `paint_rows` or `draw`. Search advanced editing operations with `aidraw_help`. No join step is required.

Try [painting a map in two calls](docs/MCP.md#paint-a-map-in-two-calls). The editor and agent share the same starter tiles. Choose `preview: "compare"` for a before/after view or `preview: "none"` to skip rendering. The edit result identifies the affected area and the target for the next stroke when safe.

See [MCP workflows and examples](docs/MCP.md) for agent tools, [native format](docs/FILE_FORMAT.md) for what survives a save and [architecture](docs/ARCHITECTURE.md) for the engine boundary. AIDraw has no built-in image generator or provider credentials.

## Develop

Use Node 24 and npm. In a fresh checkout run `npm ci --cache .npm-cache`. Start the editor with `npm start` or run only the engine with `npm run start:engine`.

[Development workflow](docs/DEVELOPMENT_WORKFLOW.md) · [Capabilities](docs/FEATURE_TRACKER.md) · [Contributing](CONTRIBUTING.md) · [Release checklist](docs/RELEASE_CHECKLIST.md)

## Packaged commands

Packaged lifecycle commands use the platform’s AIDraw executable (`AIDraw.exe` on Windows, the executable inside `AIDraw.app` on macOS, and `AIDraw` on Linux):

```powershell
<AIDraw executable> --headless     # start the engine with no editor window
<AIDraw executable>                # attach/show an editor on the existing engine
<AIDraw executable> --quit-engine  # explicitly stop the background engine
```

### Batch export CLI

The packaged executable can export a native document without opening the editor or starting the MCP engine. Pixel exports accept an integer 1×–64× nearest-neighbor presentation scale:

```powershell
AIDraw.exe --batch slime.aidraw --scale 8 --save-as slime-x8.gif
AIDraw.exe --batch slime.aidraw --animation-tag "Run east" --scale 4 --save-as run-east.apng
AIDraw.exe -b hero.aidraw --format sprite-sheet --scale 4 --save-as hero-x4.png
AIDraw.exe -b hero.aidraw --format sprite-sheet --palette-cycle "Glow" --palette-cycle-frame "Idle" --scale 4 --save-as glow-x4.png
AIDraw.exe -b world.aidraw --save-as world.tmj
```

The output format is inferred from the destination extension except for `sprite-sheet`, which requires `--format sprite-sheet`. GIF, APNG, and sprite-sheet exports accept one exact animation tag ID or one unambiguous case-insensitive name. Alternatively, `--palette-cycle` plus `--palette-cycle-frame` selects one exact ID or unambiguous name for each and emits one complete derived cycle period; tag and cycle scheduling cannot be combined. Ambiguous names are refused and require the corresponding ID. Because GIF stores centiseconds, a resolved cycle whose `stepMs` is not divisible by 10 is an exit-code-2 validation refusal before publication; APNG and sprite-sheet JSON retain the exact admitted millisecond value. A cycle sprite sheet publishes distinct ordered schedule entries derived from the one selected canonical frame, with exact cycle/frame identity, direction/range, `stepMs`, palette offset, and scale in JSON. Tiled JSON/XML uses `.tmj`/`.tmx` for maps and `.tsj`/`.tsx` for standalone tilesets. Sprite sheets publish a PNG plus referenced JSON metadata; supported Tiled exports publish their document plus every referenced tileset image.

The primary and all companions are one publication set. AIDraw admits every resolved sibling destination before changing any output and rejects duplicate identities or existing members unless `--overwrite` is explicit. A previously absent member is published with an atomic no-clobber sibling hard link, so a file that appears after admission is preserved instead of replaced. Existing regular files remain named while private hard-link backups retain rollback bytes for an explicit whole-set overwrite. AIDraw rolls every earlier member back if publishing or cleanup fails; `--overwrite` therefore applies to the whole set, never just the primary path.

The process exit-code contract is:

- `0`: help, version, or complete export success;
- `2`: command argument or pre-publication validation refusal, including destination collisions;
- `1`: native read, export, publication, or other runtime failure.

Use `AIDraw.exe --help` for the complete command reference. The same scale is available in the pixel-mode Export menu and as `scale` on the MCP `document_export` tool.

Automated local provisioning can request a one-time connection handoff without opening the editor:

```powershell
AIDraw.exe --headless --write-mcp-connection=C:\explicit\private\aidraw-connection.json
```

The explicitly named file contains the localhost URL, current engine-process bearer, active document ID, and owner PID. It is an opt-in caller-owned QA/automation handoff, not the supported durable client setup or an AIDraw credential store. Production does not remove or redact it: restrict it to the current OS user, remove it after transfer, and never reuse it after that PID exits. The maintained QA coordinator redacts only its own declared handoff after confirmed stop. Ordinary clients use the stable bridge instead; normal launches create only product-owned private engine-scoped run state and no durable client bearer.

An unattended launcher can grant process-lifetime authority for a specific folder at the same time:

```powershell
AIDraw.exe --headless `
  --write-mcp-connection=C:\explicit\private\aidraw-connection.json `
  --trust-folder=C:\explicit\agent-output
```

`--trust-folder` only works with that explicit headless bootstrap. It lets agents read exact paths and create new files inside the named folder without an editor window. Existing destinations still require approval, so it never silently overwrites a file. Repeat the flag to grant more than one folder; the grant ends when that engine process exits. This is separate run-scoped file authority, not part of the static MCP connection: ordinary launches make MCP available automatically with no per-launch client setup, while a file workflow still needs human approval or a deliberately repeated headless folder grant.

## License

[MIT](LICENSE)
