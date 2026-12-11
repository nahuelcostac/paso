# Paso board MCP server

`@paso/mcp` exposes the same board tools to a stdio MCP client. It uses the
official TypeScript MCP SDK. All project reads and writes use the authenticated
local service API. The MCP process never opens project folders. It does not
launch a harness, change harness permissions, make restore points, or expose
shell commands or general file access.

## Write attribution and undo

The shared MCP HTTP client sends `X-Paso-Actor: mcp` on every write. Tool callers
never set this header and do not pass an actor or run ID in tool arguments. The
service attaches these writes to the one active run for the project. A write
outside a run succeeds without creating or changing a restore point. Plain HTTP
and web-client writes without this header remain person-authored.

This also works with harness sessions that launch MCP with environment variables.
The existing `PASO_SERVICE_URL` and `PASO_SESSION_TOKEN` are sufficient. No
harness-specific opt-in is needed. The host must start the restore point before
launching the harness and finish it after all its MCP processes stop. See the
[runs API](server-api.md#agent-runs-and-restore-points) for conflict warnings and
confirmation. Attribution is not an authorization boundary against a client
that already has the full local-service token.

## Build and start

Use the repository's Node and pnpm versions. From the repository root, run
`pnpm install` and `pnpm build`. Start the compiled entry point with
`node /absolute/path/to/paso/apps/mcp/dist/cli.js`. The working directory does
not matter. Keep the workspace dependencies installed alongside the build.

The local Paso service must already be running. A trusted parent must supply
its current session token, as described in [server-api.md](server-api.md).
MCP does not discover or print a token. The normal `pnpm dev` launcher keeps
its token private to its children, so a separate shell does not automatically
inherit it. An embedding host can use `startServer(...)` and give its returned
URL and token to both the app and the MCP child.

| Variable | Meaning |
| --- | --- |
| `PASO_SERVICE_URL` | HTTP origin of the service. Default `http://127.0.0.1:3001`. Only `127.0.0.1` and `localhost` are allowed. No path, credentials, query or fragment. |
| `PASO_SESSION_TOKEN` | Required current service token, 32 to 256 base64url characters. Obtain it from the trusted host, not an agent prompt. |
| `PASO_MCP_BROWSER_EXECUTABLE` | Optional absolute path to an installed Chromium executable. Enables images. No browser is downloaded or searched for. |

Missing or malformed token configuration exits with status 1 and an error on
stderr. A well-formed but wrong token produces `UNAUTHORIZED` on service calls.
Connection failures produce `SERVICE_UNAVAILABLE`. Stdout is only MCP protocol
traffic. The service token is not logged, saved to project files, included in
browser content, or exposed as a tool argument.

## Configure a harness

Give any MCP-capable harness a **stdio** server definition with these values.
Use an absolute entry-point path and pass the session environment from its
trusted parent. Do not put a token in repository configuration or a prompt.

```json
{
  "command": "node",
  "args": ["/absolute/path/to/paso/apps/mcp/dist/cli.js"],
  "env": {
    "PASO_SERVICE_URL": "<local service origin from the host>",
    "PASO_SESSION_TOKEN": "<current session token from the host>"
  }
}
```

This is a transport definition, not a complete provider-specific config file.
Claude Code and `agy` hosts must place it in their supported MCP configuration
or pass it through their launcher. Paso's own Claude Code launcher, with its
board-only permissions, is described in [server-api.md](server-api.md#agent-sessions).
The Codex launcher uses a host-validated dynamic-tool bridge, described in
[server-api.md](server-api.md#codex-policy-and-protocol). Paso's `agy` launcher
names this server in a board-only custom agent, described in
[server-api.md](server-api.md#antigravity-policy-and-protocol).

For Codex, a host can use the documented MCP server configuration in its
private or temporary config. Inherit the two values instead of storing them.

```toml
[mcp_servers.paso]
command = "node"
args = ["/absolute/path/to/paso/apps/mcp/dist/cli.js"]
env_vars = ["PASO_SERVICE_URL", "PASO_SESSION_TOKEN"]
```

Add `PASO_MCP_BROWSER_EXECUTABLE` to `env_vars` if the host supplies one.
The reference is the [official Codex MCP documentation](https://developers.openai.com/codex/mcp).
These tools do not restrict other abilities of a harness. Its launcher must
apply the intended board-only policy separately. No real model session is
needed to run the protocol tests below.

## Agents run outside Paso

A person can connect an agent they run themselves, such as Claude Code, Codex,
Cursor, Antigravity or any MCP client, and ask it to “create the scene …”. The
harness starts this same MCP server with a **client credential** instead of a
session token. Paso must be open while it works; the MCP server never starts
it. With Paso closed, every tool answers at once:

```text
PASO_NOT_RUNNING. Open Paso to use its board tools. Paso is not running on this computer, so nothing was read or changed.
```

| Variable | Meaning |
| --- | --- |
| `PASO_CLIENT_TOKEN` | The credential from Settings › “Connect an agent…”, `paso-client.<id>.<secret>`. Never together with `PASO_SESSION_TOKEN`. |
| `PASO_DISCOVERY_FILE` | Optional. Where to find the running Paso. Default: `service.json` beside the projects folder (`~/Library/Application Support/Paso/service.json` on macOS, `%APPDATA%\Paso\service.json` on Windows, `~/.local/share/paso/service.json` on Linux), or beside `PASO_DATA_DIR`. |
| `PASO_SERVICE_URL` | Optional. A fixed service origin instead of discovery. |
| `ELECTRON_RUN_AS_NODE` | `1` when the command is the desktop app's own executable, which then runs the MCP server as Node. |

Each process is one session. Everything it changes in a project is one restore
point that the person undoes in one action; the app shows the credential's name
and the scene it works on. The session ends when the harness stops the server,
after 90 seconds without a call, when the person presses “Finish”, or when the
credential is revoked. A revoked credential gets `UNAUTHORIZED`. A project held
by another agent's run gets `PROJECT_BUSY`, and nothing is written. The routes a
credential can reach, the storage and the threat model are in
[server-api.md](server-api.md#outside-agents).

Settings › “Connect an agent…” creates a named credential and shows, once, the
configuration for each harness. It points at the MCP server this Paso ships:

| Paso | Command and argument |
| --- | --- |
| macOS app | `/Applications/Paso.app/Contents/MacOS/Paso` `/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs`, with `ELECTRON_RUN_AS_NODE=1` |
| Windows app | `%LOCALAPPDATA%\Programs\Paso\Paso.exe` `%LOCALAPPDATA%\Programs\Paso\resources\app\mcp\cli.mjs`, with `ELECTRON_RUN_AS_NODE=1` |
| `pnpm dev` or the desktop dev app | The Node that runs Paso, and `<repo>/apps/mcp/dist/cli.js`. Run `pnpm build` first. |

The examples use the macOS app. Copy the real values from Settings, which uses
the paths of the Paso that is running.

Claude Code, for every folder of this user:

```sh
claude mcp add --scope user paso -e PASO_CLIENT_TOKEN=paso-client.… -e ELECTRON_RUN_AS_NODE=1 -- /Applications/Paso.app/Contents/MacOS/Paso /Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs
```

Codex, by command or in `~/.codex/config.toml`:

```sh
codex mcp add paso --env PASO_CLIENT_TOKEN=paso-client.… --env ELECTRON_RUN_AS_NODE=1 -- /Applications/Paso.app/Contents/MacOS/Paso /Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs
```

```toml
[mcp_servers.paso]
command = "/Applications/Paso.app/Contents/MacOS/Paso"
args = ["/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs"]
env = { PASO_CLIENT_TOKEN = "paso-client.…", ELECTRON_RUN_AS_NODE = "1" }
```

Cursor, in `~/.cursor/mcp.json` (not a project's `.cursor` folder, which may be
committed):

```json
{
  "mcpServers": {
    "paso": {
      "command": "/Applications/Paso.app/Contents/MacOS/Paso",
      "args": ["/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs"],
      "env": { "PASO_CLIENT_TOKEN": "paso-client.…", "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

Antigravity (its options come before the server's name):

```sh
agy mcp add --env PASO_CLIENT_TOKEN=paso-client.… --env ELECTRON_RUN_AS_NODE=1 paso /Applications/Paso.app/Contents/MacOS/Paso /Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs
```

Any other MCP client takes a stdio server with that `command`, `args` and `env`.
The credential lives in the harness's own user configuration. Never put it in a
repository, a project's files or a prompt. To stop an agent, revoke its
credential in Settings; to replace a lost one, revoke it and connect again.

## Tools

Each tool has a strict JSON schema. Unknown input fields are errors.
Every tool carries `_meta: { "antigravity/alwaysLoad": true }`, so Antigravity
gives the model its schema up front instead of on demand; other clients ignore
it.
IDs for projects, scenes and steps are service IDs, not names or paths.

| Tool | Input and result |
| --- | --- |
| `list_projects` | No arguments. Lists existing projects, revisions and errors for invalid projects. The reserved project `_loose` of loose diagrams is not listed; every other tool reaches it by ID, and the in-app agent is told its ID and scene when it works on a loose diagram. |
| `read_project` | `projectId`. Returns its document and ordered scene documents with revisions. Scenes whose files are not valid are listed apart in `unreadable`, with the reason; they cannot be read or edited until their files are repaired. |
| `read_scene` | `projectId`, `sceneId`. Returns the scene and ordered step IDs, titles, counts and revisions. |
| `read_step` | `projectId`, `sceneId`, `stepId`. Returns the revision and a simple layout, including labels, connections and potential overlaps. |
| `create_scene` | `projectId`, `name`, optional `id`. Appends an empty scene and returns its service envelope. |
| `create_step` | `projectId`, `sceneId`, optional `id`, `title`, `speakerNotes`. Appends an empty step and returns its envelope. |
| `duplicate_step` | Step target, `revision`, optional new step `id` and `title`. Appends a full independent copy in the same scene, keeping element IDs, assets and unknown data. |
| `update_step` | Step target, `revision`, and at least one of `title`, `speakerNotes` or `camera`. Changes metadata while preserving the rest of the snapshot. `camera` is `{x, y, width, height}` in canvas units, the area Present zooms to on that step, or `"previous"` to keep the previous step's camera (live, by position); each replaces the other and `null` removes either. `read_step` returns it when set and, for `"previous"`, `keptCamera`: `{fromStepId, x, y, width, height}`, or `null` for the whole scene. `read_scene` lists each step's `camera` when set. |
| `delete_step` | Step target and `revision`. Deletes the step. Empty scenes are allowed, including after deleting their last step. |
| `add_elements` | Step target, `revision`, `elements`. Adds one batch and returns the saved revision and layout. |
| `update_elements` | Step target, `revision`, `elements` containing patches by `id`. Returns the saved revision and layout. |
| `delete_elements` | Step target, `revision`, `ids`. Tombstones elements in this step. Deleting a shape also deletes bound labels and connected arrows. Cleans reciprocal bindings. |
| `get_step_image` | Step target with optional `theme` (`light` by default or `dark`). Returns an MCP `image/png` content block and its source revision, or `isError` with a useful layout fallback. |

An outside agent (with `PASO_CLIENT_TOKEN`) has these tools too, and different
instructions. Paso's own agents do not.

| Tool | Input and result |
| --- | --- |
| `get_open_board` | No arguments. What the person has open in Paso: `{ open: null }`, or `kind` (`project` or `loose-diagram`), `projectId`, `projectName` and, as far as something is open, `sceneId`, `sceneName`, `sceneNumber`, `stepCount`, `stepId`, `stepNumber`, `stepTitle`. |
| `create_loose_diagram` | `name`, optional `id`. Creates a loose diagram with one empty step, as “New diagram” does. Returns `projectId` (`_loose`), `sceneId`, `stepId` and the step's revision. |
| `create_scene` | As above, but the project is `projectId` or `projectName`: the exact name, or else the only one equal ignoring case, spacing at the ends and Unicode form. Several matches give `AMBIGUOUS_PROJECT`, none `PROJECT_NOT_FOUND` with the existing names. |

There are deliberately no tools to create or delete a project, delete a scene,
access harness credentials, or read or write arbitrary files. Project
creation stays with the user or host. The session token is a full local-service
credential, not a service-enforced tool-specific capability. A host must not
make that credential available to an untrusted model through another tool. A
client credential, by contrast, is limited by the service to these tools' routes.

### Speaker notes

Use `speakerNotes` on `create_step` or `update_step` when you build an explanatory scene.
Write plain-text talking points for the presenter. Describe what changed, what to emphasize,
or how to lead into the next step. Use line breaks and up to 20,000 characters in the
language of the explanation. The presenter sees these notes in a separate window.
A PowerPoint export puts them in each slide's notes.

`duplicate_step` copies the source notes. Update them to match the new step.
`read_step` returns the notes when set. Pass an empty string to clear them.

### Drawing format

Coordinates are canvas pixels. Positive x goes right and positive y goes down.
`x` and `y` are the top-left, not the center. Negative coordinates are valid.
Position limits are ±1,000,000. Dimensions are positive and at most 20,000.
Font size is 12 to 96. A batch contains at most 200 elements or patches.

- Shapes use `type` of `rectangle`, `ellipse` or `diamond`, plus `id`, `x`, `y`.
  Optional `width` and `height` are **minimum** sizes, defaulting to 180 and 90.
  Optional `label` is bound text. Labels can grow a shape to fit.
- Text uses `type` of `text`, `id`, `x`, `y`, `text` and optional `fontSize`.
  Its measured dimensions are automatic. The default font size is 24.
- Formulas use `type` of `formula`, `id`, `x`, `y` and `latex` without math
  delimiters. `size` sets the scale in canvas pixels per em, from 12 to 96,
  and defaults to 36. Formulas also accept `opacity`. Use `update_elements`
  with `latex`, `size`, `x`, `y` or `opacity` to edit an existing formula.
  The local service renders the SVG from LaTeX with bundled MathJax.
- Arrows use `type` of `arrow`, `id`, `fromId` and `toId`. They are straight,
  with a single end arrowhead and an eight-pixel gap. Both ends bind the shape
  borders on a center-to-center line. Connected shapes must have different
  centers. Arrows can refer to shapes later in the same add batch.
- Optional style fields are `strokeColor`, `strokeWidth` and `opacity`.
  Shapes and text also accept `backgroundColor`. Colors use `#rrggbb`, with
  `transparent` also allowed for backgrounds. Stroke width is 1 to 8. Opacity
  is an integer from 0 to 100. New elements use solid fills and roughness 1. Text and labels use Excalifont.
- Text has a 4,000-character limit. Use explicit `\n` line breaks. There is no
  automatic wrapping. Text is normalized to NFC, LF line endings and eight
  spaces per tab. Excalifont supplies characters it covers, such as `α τ Σ · ± ×`.
  Bundled Liberation Sans supplies `Δ Ω ¹ ² ³ ⁿ ′ ″ √ ∞ ∫ ≈ ≠ ≤ ≥ ← ↑ → ↓`
  and other characters in Paso's [fallback ranges](../packages/shared/src/excalifont-fallback.ts).
  Unsupported characters such as `∈ ℝ ∥ ₀ ᵢ` and control characters return
  `UNSUPPORTED_TEXT`.

For example, pass this array to `add_elements` with the step target and its
current revision.

```json
[
  { "type": "rectangle", "id": "input", "x": 80, "y": 120, "label": "Information\nInput" },
  { "type": "diamond", "id": "check", "x": 440, "y": 90, "label": "Is it valid?" },
  { "type": "arrow", "id": "input-check", "fromId": "input", "toId": "check" }
]
```

Then duplicate that step and add the next part of the explanation to the copy.
Update with an object such as `{ "id": "input", "x": 120, "label": "Nueva entrada" }`.
Use `label: null` to remove a shape label. Patch the parent shape, not the
generated bound-text ID. Font size changes also remeasure the text.

Element IDs cannot be reused while their tombstones exist. Unspecified fields
and unknown nested fields on existing elements are preserved. Each affected
existing element increments `version` once per batch, receives a new
`versionNonce` and advances `updated`. Unchanged elements retain their metadata.
Agents never supply seeds, indexes, nonces, bindings or other Excalidraw internals.

The editing subset is axis-aligned, unlocked, ungrouped and unframed. Moving or
resizing a shape updates its label and straight center-bound arrows. A complex
arrow, a rotated shape or another unsupported edit returns a clear error and
makes no write. Existing unsupported elements remain in the document. Use Paso
for edits outside this subset. No element update propagates to other steps.

### Revisions and errors

Use the exact unquoted `revision` from a fresh read or successful write.
Creation appends safely under the service's project lock and needs no parent
revision. Duplication checks the source step revision. Element writes check
the requested revision before conversion, then send it in `If-Match` when
replacing the step. A concurrent change during conversion is also rejected.

`REVISION_CONFLICT` means nothing was written by this tool call. Read the step
again and reconsider the edit. There are no automatic write retries. After an
uncertain connection failure, inspect current state before retrying creation
or a write. Each call has one atomic step write, not a scene-wide transaction.
Tool failures use MCP `isError` and a descriptive text result.

## Browser and font decisions

### Full elements without a browser

The installed Excalidraw 0.18.1 package is not a Node renderer. A direct Node
import fails on browser-oriented dependency resolution. Its conversion and
text-measurement paths use a DOM canvas. Adding a DOM stub would not provide
real font metrics or a reliable exporter.

The MCP adapter therefore constructs the supported full elements in Node.
`fontkit` reads the **bundled Excalifont WOFF2 subsets** that Excalidraw uses
for font family 5. The browser and MCP share the fallback ranges. These ranges
contain selected glyphs in the Liberation Sans character map that are absent
from every Excalifont subset. Excalidraw registers them under Excalifont for
the editor, thumbnails, Present, exports and step images. SVGs embed the fonts
with their ranges. MCP selects a font for each character and measures the
advance of each run in that font. Edits preserve the element's line height
and font family.
Shapes receive extra label padding, with the ellipse and diamond inner-area
rules accounted for. Bindings are reciprocal. Fractional drawing indexes,
seeds and metadata are internal to the adapter.

This lets creation and editing work offline with no app window or browser.
Measurement uses bundled fonts and an explicit glyph set. Changes to Excalidraw or
its bundled font require rerunning real-browser checks, not just unit tests.

### Images without an app window

The optional image path uses installed Chromium and the **real bundled
Excalidraw exporter**, not an approximate SVG or Node canvas renderer. It starts
a fresh headless browser and private temporary profile for each image. A small
loopback server serves only compiled renderer assets and a random, short-lived
snapshot URL. Browser control uses Chromium's private debugging pipe, not a
network debugging port. The Paso session token never enters the browser.
Images and fonts load locally. A content security policy blocks external
resources. Project assets are fetched only through the authenticated API.
The longest PNG side is at most 2048 pixels. A render has a 30-second browser
deadline. The browser, local server and temporary profile are closed afterward.

Compared with the alternatives, a connected Paso window would avoid a second
browser but would depend on an open window and a new render-request bridge.
A custom Node renderer would diverge on fonts, rough strokes, bindings, images
and future element types. Headless Chromium has a larger footprint, but uses
the same exporter and works with no app window.

No browser is bundled or downloaded by this task. A packaged desktop host must
either supply a compatible installed Chromium executable, add an embedded
webview rendering bridge in a later task, or keep the fallback. An Electron or
Tauri packaging test has not been performed. This server does not assume that
an Electron executable supports this Chromium sidecar configuration.

Without Chromium, or if rendering fails, `get_step_image` returns
`IMAGE_UNAVAILABLE` and the current step layout. The agent can inspect positions,
dimensions, labels, connections and shape bounding-box intersections. Those
intersections are a warning, not proof of visual overlap or absence of clipping.
For a visual check, open the step in Paso. The fallback is never passed off as
an image.

## Verification commands

`pnpm test` builds the compiled MCP and service before running protocol tests.
The test client starts both from their compiled entry points, uses real stdio
MCP messages and a real temporary service data directory, and closes them.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
PASO_MCP_TEST_BROWSER="/absolute/path/to/Chromium" pnpm exec vitest run apps/mcp/src/protocol.test.ts
```

The last command additionally tests an actual PNG without an app window. With
no test-browser variable, that one optional browser-dependent test is skipped.
Real app checks must also cover both themes, font dimensions, manual shape
movement with bound arrows, saving, reloading and unknown-field retention.
Keep Playwright used for those checks in a temporary directory. It is not a
repository dependency. Do not commit screenshots or a verification report.
