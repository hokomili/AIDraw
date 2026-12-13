# AIDraw agent CLI

Available from Studio 0.1.0-rc.7. Use the AIDraw executable directly. On macOS this is `AIDraw.app/Contents/MacOS/AIDraw`, on Windows `AIDraw.exe`. The examples assume that executable is on your PATH as `AIDraw`.

## Choose a workspace

- **One command or recipe** — use `AIDraw --cli`. AIDraw opens the selected workspace without a window, an MCP listener or a separate server. It saves workspace recovery state before exiting. Use `--user-data-dir=<absolute directory>` for a separate workspace. A native save still needs an explicit file command.
- **A conversation** — use `AIDraw --cli stream`. Keep stdin open to keep one agent identity for undo, live receipts, subscriptions and jobs. Each separate command starts a new agent. A new process can recover the documents but cannot take over an earlier agent's undo history or private jobs.
- **An existing editor or background engine** — add `--live` with the same profile. If the workspace is already in use, standalone commands return `workspace_busy`. Start an engine using `AIDraw --headless --no-mcp` to share work without enabling MCP. Start `AIDraw --no-mcp` for a visible editor. Use `AIDraw --quit-engine` to stop the persistent engine. Pass the same profile selector on each launch.

The CLI works without client setup, a bridge, an MCP URL or a token. A live connection uses an authenticated local OS pipe. Keep the profile's private runtime files private. Live access requires an engine running RC7 or later.

## Find the right command

```sh
AIDraw --cli help
AIDraw --cli tools
AIDraw --cli schema paint_rows
AIDraw --cli aidraw_help --query terrain
AIDraw --cli aidraw_help --operation pixel.wang-terrain.stroke
AIDraw --cli resources
AIDraw --cli read aidraw://documents
```

Use any tool name from `tools` after `--cli`. Supply its arguments as an inline JSON object, `@file.json`, `-` for stdin, or flags like `--document-id ID --revision 2`. Flags accept JSON values and plain strings. Use a JSON object for string values that look like numbers or booleans. Relative file paths resolve from the calling shell's working directory.

| Goal | Tools |
| --- | --- |
| Find an edit or get a schema | `aidraw_help` |
| Create or paint editable art | `sprite_create`, `map_create`, `draw`, `paint_rows` |
| Inspect and edit with revision guards | `canvas_observe`, `canvas_apply` |
| Work with documents, the artist and history | `document_manage`, `session_manage`, `history_manage` |
| Move files and manage jobs | `asset_import`, `document_export`, `job_manage` |

See the [tool examples](MCP.md#studio-quickstart) for payloads. The CLI defaults to `preview: "none"` and `includePng: false`. Request `--preview after`, `--preview compare` or `--include-png true` for PNGs in `images[].data` as base64. Add `--legacy` for the nine original tool schemas and structured results. The older `--batch` export command remains separate.

## Make, edit, save and export a sprite

Save this as `spark.json` and run it in an existing directory where the output names are free. In a POSIX shell run `AIDraw --cli run spark.json --trust-folder="$PWD"`. In PowerShell run `& AIDraw.exe --cli run spark.json "--trust-folder=$($PWD.Path)"`.

```json
[
  {
    "tool": "sprite_create", "as": "spark",
    "arguments": {"name": "Spark", "colors": {"x": "#ff5500"}, "rows": [".x", "xx"]}
  },
  {
    "tool": "paint_rows",
    "arguments": {
      "documentId": {"$ref": "spark.documentId"}, "revision": {"$ref": "spark.revision"},
      "rows": ["x"], "legend": {"x": 1}, "clientOperationId": "spark-top-left"
    }
  },
  {
    "tool": "document_manage",
    "arguments": {"action": "save-as", "documentId": {"$ref": "spark.documentId"}, "path": "spark.aidraw"}
  },
  {
    "tool": "document_export",
    "arguments": {"documentId": {"$ref": "spark.documentId"}, "format": "png", "path": "spark.png", "scale": 4}
  }
]
```

`run` accepts a JSON array or `-` for stdin. Steps run in order under one agent. A reference such as `{"$ref":"0.documentId"}` copies a previous result by zero-based step index or by its unique `as` name. Nested fields and array indices work too, including `opened.documentIds.0` after opening a file.

Read `results` in order. A failed, pending, partial or uncertain step stops the recipe. `stoppedAt` is zero-based. Earlier changes remain in place. Check the returned document and revision before continuing. For uncertain edits use `canvas_observe` with the explicit document ID and earlier `clientOperationId` on the same running engine. Missing receipts are inconclusive. For a paged read, pass `nextOffset` back as `offset`. Never repeat a write to fetch another page.

Each request is limited to 2 MiB. A recipe accepts up to 10,000 steps and 16 MiB of input. If accumulated results exceed 32 MiB the next step is refused. Use a stream for large outputs.

## Short commands

```sh
AIDraw create sprite --width 32 --height 32 --name Hero
AIDraw list
AIDraw inspect DOCUMENT_ID
AIDraw apply edit.json
AIDraw save DOCUMENT_ID hero.aidraw --trust-folder="$PWD"
AIDraw export DOCUMENT_ID hero.png --format png --trust-folder="$PWD"
AIDraw inspect hero.aidraw --trust-folder="$PWD"
```

Replace `DOCUMENT_ID` with the returned ID. `apply` reads a `canvas_apply` argument object. `save` uses `document_manage` with `save-as`. `inspect` with a native path opens or reuses its tab, then observes the returned ID. Each shortcut also accepts the explicit `--cli` prefix.

## Stream commands and watch changes

Run `AIDraw --cli --live stream` to work in a running editor. Send one JSON object per line. For a standalone stream omit `--live`.

```jsonl
{"id":1,"tool":"subscribe","arguments":{"uri":"aidraw://documents"}}
{"id":2,"tool":"map_create","arguments":{"name":"Cove","rows":["GGW","GSW"]}}
{"id":3,"tool":"read","arguments":{"uri":"aidraw://documents"}}
{"id":4,"tool":"unsubscribe","arguments":{"uri":"aidraw://documents"}}
```

Each response has `id` when provided, `code` and `result`. Events such as `{"event":"updated","uri":"aidraw://documents"}` may arrive between replies. Use `resources` for available URIs and templates. All document resources can be subscribed to. The guide is read-only. Close stdin to end the session. A stream continues after individual errors, so check each response code.

| Code | Meaning |
| --- | --- |
| 0 | Command completed. For a stream, clean end of input. |
| 1 | Tool or runtime failure, including a rejected edit. Read the returned reason and next action. |
| 2 | Invalid request, workspace busy or a command limit. |
| 3 | Approval needed, file work pending, partial edit or uncertain result. Inspect before continuing. |

## File access

`--trust-folder=<absolute directory>` grants the owning process access for that run only. Repeat it for multiple folders. It covers reads and new files. Overwriting any existing output, including a companion file, requires in-app approval. Launch a persistent owner with `--headless --no-mcp --trust-folder=<absolute directory>` to preauthorize new files for its live agents. Live clients cannot add trusted folders.

An unattended standalone command cancels an approval it cannot obtain and reports `approval_required`. To ask the artist, use a live stream with the editor open. Review in **Activity** and call `job_manage` with `action: "wait"` and the returned `jobId` from the same stream. Agents cannot approve their own jobs. A one-shot live command leaves its approval in the editor, but a later invocation has a different actor.
