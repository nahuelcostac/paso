# Local data service

Run `pnpm install` and `pnpm dev` from the repository root. Open
<http://127.0.0.1:5173>. The API listens on `127.0.0.1:3001`.
The web app lists and edits projects through this API.

For the compiled service, run `pnpm build`, then
`node apps/server/dist/cli.js`. Set `PASO_DATA_DIR` to a directory containing
project folders. The default is `~/Library/Application Support/Paso/projects`
on macOS, `%APPDATA%\Paso\projects` on Windows, or
`${XDG_DATA_HOME:-~/.local/share}/paso/projects` on Linux. The desktop app uses
the same folder (`dataDirectory` in `apps/server/src/data-directory.ts`), so
both open the same projects. `PASO_PORT` defaults
to 3001. Run `node scripts/server-smoke.mjs` after building to verify the CLI
from its `dist` directory against temporary real files.

## Embedding and authentication

```ts
import { startServer } from '@paso/server';

const service = await startServer({ dataDir, port: 0 });
// Deliver service.sessionToken to the trusted client through its host.
// service.url and service.port contain the selected loopback endpoint.
await service.close();
```

`startServer` is asynchronous. Each instance generates a random 256-bit token.
An embedder can supply `sessionToken`, with 32 to 256 base64url characters.
The CLI accepts `PASO_SESSION_TOKEN` when a trusted parent supplies the token.
A standalone CLI with no supplied token generates one that it does not expose.
It is intended for use through an embedder or a parent process.

Every HTTP request, including health checks and unknown routes, requires
`Authorization: Bearer <token>`. Every WebSocket handshake requires the
subprotocols `paso` and `paso-token.<token>`. The server selects only `paso`.
Tokens in URLs, cookies and request bodies do not authenticate requests.
Tokens are never logged or persisted by Paso.

The bearer can also be an outside agent's credential (`paso-client.<id>.<secret>`).
It authenticates only HTTP requests without an `Origin` header, never the
WebSocket, and only the board routes listed in [Outside agents](#outside-agents).

`Host` must be exactly `127.0.0.1:<actual-port>` or `localhost:<actual-port>`.
If present, `Origin` must match one of those HTTP origins or an exact origin
supplied in `allowedOrigins`. The CLI accepts comma-separated
`PASO_ALLOWED_ORIGINS`. A missing Origin permits native clients. `null`, wildcard
origins and unrelated hosts are rejected. The server emits no CORS grants.
Cross-origin preflights do not bypass authentication. A desktop shell should
use a same-origin proxy or a trusted preload bridge for HTTP and WebSocket
access, and pass the per-run token through trusted window initialization.
It must not put the token in a packaged bundle or a navigation URL.

`pnpm dev` builds shared code, generates a fresh token in the launcher and
passes it through the environment to the server and Vite. Vite inserts it into
a `paso-session-token` meta tag in development HTML. The browser sends it in the
health request. Vite binds to loopback on port 5173, rejects unexpected Host
and Origin values, disables CORS, and proxies `/api` with the server Host.
The production build contains no token. A desktop host must supply the meta
tag or adapt the client to its trusted initialization channel. Starting the
web package alone does not supply a session. Restart root `pnpm dev` to rotate it.

## Workspaces

A workspace is a folder on this computer that holds project folders. The data
directory (`PASO_DATA_DIR`) is the default workspace, “My projects”. It is
always listed and cannot be removed. The person can add other folders.

The service has one open workspace at a time. Every project route, the event
stream, the agents and the MCP tools work in that folder, so a client never
names a workspace in a project route. Opening another workspace closes the
current folder's watcher, opens the new one, and sends
`{ type: "workspaces", activeId }` on the event stream. A client then reads
its projects again. The service refuses to switch with 409 `AGENT_RUNNING`
while an agent works.

The list lives in `workspaces.json` next to the data directory (option
`workspacesPath`, variable `PASO_WORKSPACES_PATH`), never inside a workspace.
Removing a workspace takes it off the list and deletes nothing. The open
workspace is restored on the next start when its folder still exists and the
list was written for the same data directory; otherwise the service starts in
the default one. A workspace whose folder is gone is listed with
`available: false`, and opening it fails with 422 `WORKSPACE_UNAVAILABLE`.
It is never created again silently.

A folder can be added when it exists and is not the home folder, a disk's root,
another workspace, inside one or containing one, or one of Paso's own folders
(the app data folder, the restore points and the agents' folder). Restore
points of added workspaces are kept in `workspaces/<id>/runs` next to the
default restore points, so Paso writes nothing into the person's folders
except their projects.

| Method | Route | Input or result |
| --- | --- | --- |
| GET | `/workspaces` | `{ activeId, workspaces: [{ id, name, path, default, available }] }` |
| POST | `/workspaces` | `{ path, name? }`, adds an existing folder, returns 201 with the workspace. It does not open it |
| PUT | `/workspaces/active` | `{ id }`, opens that workspace, returns the list |
| DELETE | `/workspaces/:w` | Takes it off the list; the default workspace opens if it was open |
| POST | `/workspaces/:w/reveal` | Shows the folder in the system's file manager |
| GET | `/folders?path=` | The folder explorer: `{ path, parent, home, crumbs, folders: [{ name, path }], projects }` |
| POST | `/folders` | `{ parent, name }`, creates a folder, returns 201 with `{ path }` |

The folder explorer lists folder names only: no files, nothing they contain,
no hidden folders, and no links. `projects` counts the subfolders that hold a
`project.json`. Without `path` it starts in the home folder. `crumbs` is the
way down to the folder, from the home folder when it is inside it.

## Routes

All routes start with `/api`. Document responses use
`{ document, revision }` and `ETag: "<revision>"`. A revision is the SHA-256 hash
of the exact file bytes. It includes direct edits and formatting changes.
Document bodies never contain revision fields.

| Method | Route | Input or result |
| --- | --- | --- |
| GET | `/health` | `{ status: "ok" }` |
| POST | `/formulas/render` | `{ latex }` returns `{ latex, width, height, svgBase64 }` with intrinsic dimensions in ems |
| GET | `/projects` | `{ projects: [{ id, document, revision } or { id, error }] }` |
| POST | `/projects` | `{ name, id?, icon? }`, returns 201 |
| GET, PATCH, DELETE | `/projects/:p` | Read, change with `{ name?, icon? }`, or delete recursively |
| GET, POST, PUT | `/projects/:p/scenes` | List `{ scenes: [...], unreadable: [...] }`, create `{ name, id? }`, or reorder `{ ids }` |
| GET, PATCH, DELETE | `/projects/:p/scenes/:s` | Read, rename with `{ name }`, or delete recursively |
| GET, POST, PUT | `/projects/:p/scenes/:s/steps` | List `{ steps: [...] }`, create a snapshot, or reorder `{ ids }` |
| GET, PUT, DELETE | `/projects/:p/scenes/:s/steps/:t` | Read, replace a complete versioned step, or delete |
| PUT | `/projects/:p/scenes/:s/steps/:t/formulas` | `{ document, formulaFileIds }` and the step's `If-Match` replace the step and generate its listed formula assets |
| POST | `/projects/:p/scenes/:s/steps/:t/duplicate` | `{ id? }`, returns 201 with the copy appended |
| POST | `/projects/:p/scenes/:s/move` | `{ projectId, index? }` and the scene's `If-Match`: moves the scene into another project, or `_loose`, last or at `index`; returns `{ projectId, document, revision }` |
| GET, PUT, DELETE | `/projects/:p/assets/:fileId.:ext` | Read binary bytes, upload immutable bytes, or delete an unused asset |
| GET, POST | `/projects/:p/runs` | List `{ runs: [...] }` or start a run `{ id?, label? }`, returns 201 |
| GET | `/projects/:p/runs/:r` | Read `{ run }` summary and conflict warnings |
| POST | `/projects/:p/runs/:r/finish` | Finish a running run, returns `{ run }` |
| GET, POST | `/projects/:p/runs/:r/undo` | Preview `{ plan }` without modifying files, or execute undo `{ confirm, force? }` |
| WS | `/events` | Global stream for all projects in this data directory |

JSON requests need `Content-Type: application/json`. A step creation body may
contain `id`, `title`, `speakerNotes`, `elements`, `appState` and `files`.
Omitted content uses shared creation defaults. Step replacement requires the
complete step document, including `schemaVersion`. Its ID cannot change.
Duplication retains element IDs, asset references and unknown element fields.
A project body has an optional `icon`, the name of a Lucide icon (see the data
format). `POST /projects` accepts it. `PATCH /projects/:p` takes a `name`, an
`icon`, or both, and needs at least one; `{ "icon": null }` removes the icon. A name
that is not the shape of an icon returns 400. The service does not know which icons
exist. Scenes are renamed with `{ name }` only.
Lists follow parent order. Reordering must contain exactly the current children.
It changes the parent order list and the project's `updatedAt` timestamp.

All updates, deletes, reorders and duplications require `If-Match` with the
quoted revision of the target document. Scene reordering targets the project;
step reordering targets the scene. Creation appends under the project lock and
does not require a parent revision. Every content mutation advances project
`updatedAt`. A stale revision returns 409. A missing revision returns 428.
Read fresh state before retrying a conflict. Document IDs are project-wide.

Upload assets before saving a step that refers to them. The shared manifest
schema validates paths and metadata; the server also checks binary existence.
Upload uses raw bytes and an ID plus a lowercase extension. The same asset ID
cannot receive different bytes or an alternate extension. Repeating an upload
of identical bytes is safe. Deleting an asset requires its `If-Match` ETag and
no manifest references, including references in deleted elements or unused
manifest entries. Binary reads use `application/octet-stream`, `attachment`
and `nosniff`; the client reconstructs the MIME type from the step manifest.

### Loose diagrams

A loose diagram is a scene of the reserved project `_loose`, stored in the hidden
folder `.loose` of the open workspace (see the data format). It uses the ordinary
scene and step routes with `_loose` as the project ID. The project appears with
its first scene: `POST /projects/_loose/scenes` creates `project.json` when it is
missing, and until then `GET /projects/_loose` answers 404. `GET /projects` never
lists it. Renaming or deleting `_loose` itself returns 400 `RESERVED_PROJECT`,
creating a project with that ID returns 409 `RESERVED_PROJECT`, and
`POST /projects/_loose/reveal` returns 404. An agent session on `_loose` must name
its scene (400 `SCENE_REQUIRED` otherwise).

### Moving a scene

`POST /projects/:p/scenes/:s/move` puts the scene in the project named by
`projectId`: last, or at `index` in its scene list (0 is first; past the end
returns 400 `INVALID_INDEX`). It keeps the same scene, step and element IDs and the
same file bytes, so step revisions do not change. It moves a loose diagram into a
project, a scene out of a project into the loose diagrams (`projectId: "_loose"`,
which creates `.loose` when it is missing), or a scene between projects. A project
can be left with no scenes. Images the scene uses are copied unless the target has
the same bytes under the same file ID. The images only the moved scene used are
then removed when the source is `_loose`; a project keeps its own, as it does when
a scene is deleted, since an agent run's restore point may still refer to them. The
move needs the scene's `If-Match` (428 or 409 otherwise) and fails with 409
`ID_COLLISION`, `ASSET_CONFLICT` or `AGENT_RUNNING` before writing anything. The
same project as source and target returns 400 `MOVE_NOT_SUPPORTED`. The app saves
the open step before it calls the route, and does not move a scene that has work
it could not save.

Both projects are locked for the move. The service writes a journal,
`<source>/.moves/<sceneId>.json`, copies the images and the scene's files into
`<target>/.incoming/<sceneId>`, reads every copy back and compares hashes, renames
the staged folder to `scenes/<sceneId>`, and then writes the target's `sceneIds`.
That write is the commit. A failure before it removes the copies and leaves the
source as it was; after it, the source copy is removed. At start-up, before the
first scan, every remaining journal in any project is finished or undone the same
way, so a crash never loses or duplicates the scene.

## Events and external edits

Connect before fetching initial state. Wait for `{ type: "ready" }`, then read
state and reconcile later events by revision. Reconnect and refetch after a
socket disconnect. There is no replay log.

```json
{
  "type": "updated",
  "kind": "step",
  "projectId": "project-id",
  "sceneId": "scene-id",
  "id": "step-id",
  "revision": "sha256-of-new-file-bytes",
  "previousRevision": "sha256-of-previous-file-bytes"
}
```

Types are `created`, `updated`, `deleted` and `reordered`. Kinds are `project`,
`scene`, `step` and `asset`. Asset IDs in events include their extension.
Deletes set `revision` to null and retain `previousRevision`. A changed order
list emits `reordered`, including child creation and deletion. Writes can emit
several events because parent documents also change. Invalid external documents
emit `project-error` with a message. The normal read or list reports full tree
validation errors, such as an order list that refers to a missing child.

A recursive filesystem watcher and a one-second fallback scan compare exact
file hashes. API writes use the same comparison under the same project queue,
so they do not produce duplicate watcher events. Hidden temporary files,
unknown filenames and invalid path IDs are ignored. Recognized documents go
through shared parsing; a project read validates the discovered tree, filename
IDs and asset existence. A corrupt or newer-version `project.json` makes the whole
project an individual error in the project list. Repair such files on disk.

Every scene is validated on its own, so a problem inside one scene marks only that
scene. The project, loose diagrams' `_loose` included, still lists and opens, and its
other scenes work as usual. A scene is unreadable when its `scene.json` or one of its
step files cannot be parsed, its folder or `scene.json` is missing, `project.json`
does not list it, a step breaks tree validation (for example two elements with the
same ID in one step, or an image with no manifest entry), or it uses an asset that
is missing. When two scenes that are each valid clash, such as by sharing a step ID,
the later one in `sceneIds` is marked. `GET /projects/:p/scenes` lists unreadable
scenes apart, in `unreadable`, as `{ id, name?, message }`: `name` comes from its
`scene.json` when that parses, and `message` gives the reason, naming the step by its
position, such as `Step 5: Duplicate element ID "comb_t" within a step.`.

An unreadable scene cannot be read, edited, deleted or moved: those routes answer 422
`SCENE_UNREADABLE` with the reason. Its files are never rewritten or removed. Writes
to the rest of the project keep its ID in `sceneIds`, in its place, even when a scene
reorder leaves it out, and refuse with 409 `ID_COLLISION` a new scene or step that
would take one of its IDs. An asset its steps name is not deleted. Undoing an agent
run that would restore such a scene is refused the same way. Once its files are
repaired on disk, the next read finds it again.

Writes use a temporary file in the destination directory, flush it, then
rename it. Requests and watcher scans serialize per project. This is atomic
per file, not a multi-file transaction or a cross-process lock. Run one service
per data directory. External tools may expose intermediate states during a
multi-file edit; clients must refetch after subsequent events. Coalesced
filesystem notifications report the latest observed revision and do not form
an audit trail of every transient file write. Symbolic links below the real
data root are rejected. This does not isolate the service from a malicious
local process that can replace directories while operations are in flight.

## Errors and limits

Errors use `{ error: { code, message } }`. No internal filesystem path or token
is included in unexpected-error responses. Validation messages can include
shared-schema issue details.

| Status | Meaning |
| --- | --- |
| 400 | Invalid JSON, shared-schema validation, ID or asset path |
| 401 | Missing or wrong session token |
| 403 | Unexpected Host, Origin or duplicate security header |
| 404 | Route, project, scene, step or asset not found |
| 405 | Unsupported method |
| 409 | Stale revision, existing ID or path collision, immutable asset or asset still in use |
| 413 | Body too large |
| 415 | JSON Content-Type required |
| 422 | Invalid on-disk project, unreadable scene (`SCENE_UNREADABLE`), unsafe link or missing referenced asset |
| 428 | If-Match required |
| 500 | Unexpected local service failure |

Default limits are 10 MiB for JSON and 50 MiB for one binary upload. Embedders
can set `maxJsonBytes`, `maxAssetBytes` and `pollIntervalMs`. Slow WebSocket
clients are disconnected above 1 MiB of pending output. Requests time out
after 30 seconds. Headers have a 10-second timeout.

## Agent harnesses

All harness routes require the session token. `GET /api/harnesses/detect`
returns `{ harnesses: [...] }` for Claude Code (`claude`), Codex (`codex`)
and Antigravity (`agy`). Each entry has `id`, `found`, `path`, `version` and
`session` (`signed_in`, `signed_out` or `unknown`). `path` and `version` can
be null. A missing or signed-out harness also has a `message` a person can act on.
Detection runs asynchronous, time-limited commands and never starts a session.
Claude provides `auth status --json`; Codex provides `login status`; agy has
no status command in its help. A failed or unrecognised status is `unknown`.

`GET /api/harnesses` returns the added harnesses with fresh detection results.
`POST /api/harnesses` with `{ "id": "claude" }` adds one and returns its
current detection with status 201. Adding an already added ID is idempotent.
A missing executable returns 422; an unknown ID returns 400.
`DELETE /api/harnesses/:id` removes it and returns 204, even if absent.
Only IDs are persisted. The default file is `harnesses.json` next to the
projects directory, outside project listings. Embedders can set
`harnessRegistryPath`; the CLI accepts `PASO_HARNESS_REGISTRY_PATH`. The file
must be outside `dataDir`. Writes use a flushed temporary file and rename.
Run one service per registry file. Detection searches PATH, common install
locations and the login shell, so a desktop host need not inherit a shell PATH.

## Agent sessions

A session lets an agent run on the user's own harness and edit a project
through the Paso board tools ([mcp.md](mcp.md)). Claude Code (`claude`) is
supported, as are Codex (`codex`) and Antigravity (`agy` 1.5.16 or newer, see
Antigravity policy and protocol). A harness the service has no adapter for
returns 422 `HARNESS_NOT_SUPPORTED`. The harness must be
installed and signed in on this machine with the user's own login. Paso never
stores API keys, and `ANTHROPIC_*`, `CLAUDE_CODE_*` and other variables of the
service's environment are not handed to the harness.

All routes need the session token. Errors and messages are in English, written for the person using the app.

| Method | Route | Input or result |
| --- | --- | --- |
| POST | `/agent/sessions` | `{ harness, projectId, sceneId?, model? }`, returns 201 with the session. The project and scene must exist. |
| GET | `/agent/sessions` | `{ sessions }`, newest first. `?projectId=` filters. |
| GET, DELETE | `/agent/sessions/:id` | Read, or delete (204): it stops a running turn, and the conversation's history goes, in Paso and in the harness's own copy (see History). |
| POST | `/agent/sessions/:id/messages` | `{ text, effort?, attachments? }` (text of up to 32,000 characters; it may be empty when there are images, documents or steps). Returns 202 `{ runId, attachments }`; the answer arrives as events. `effort` is the reasoning level for this message only (see below); 400 `INVALID_EFFORT` if the harness does not have it. `attachments` are images, documents and steps (see Images, Documents and Steps). |
| GET | `/agent/sessions/:id/attachments/:attachmentId` | The bytes of an attached image or document, with its own type (`text/markdown` and `text/plain` with `charset=utf-8`), `Content-Disposition: attachment`, `nosniff` and a `sandbox` CSP. 404 for an unknown ID. |
| POST | `/agent/sessions/:id/cancel` | `{ cancelled }`. Stops the run and its whole process tree. Idempotent. |
| POST | `/agent/sessions/:id/resume` | Reopens a stored session, for example after a restart. 409 if it never reached the harness. Sending resumes it too. |
| GET | `/agent/sessions/:id/events?after=N` | `{ events, next }`. The conversation's history: up to the last 5,000 events, without `text_delta` (each `text` repeats them), kept across restarts. |

A session is `{ id, harness, projectId, sceneId?, model?, state, resumable,
createdAt, updatedAt, title?, turns }` with `state` of `idle` or `running`.
`title` is the start of the first message (120 characters, spaces collapsed)
and `turns` the number of messages, for the history. `model` is passed to the
harness only if the client set it; otherwise the harness uses its own default.
A message while the session is running returns 409 `SESSION_BUSY`.

**Reasoning effort.** Each message may set `effort`, the harness's own level:
Claude Code takes `low`, `medium`, `high`, `xhigh` or `max` (passed as
`--effort`); Codex takes `low`, `medium`, `high` or `xhigh` (the turn's
`effort`, all listed in Paso's model catalog). Without it Claude Code uses its
default; Codex would keep a turn's level for the turns after it, so every
Codex turn states one, and without a choice that is the catalog's default,
`low`. Antigravity takes `low`, `medium`, `high`, `xhigh` or `max` (passed as
`--effort` with a model ID that names no level, such as `gemini-4-neon`); the
picker offers only the levels `agy models` lists for each model. It is not part
of the session: the next message may choose another.

**Images.** A message may carry up to five images in `attachments`, each
`{ kind: "image", mediaType, data, name? }`: `mediaType` is `image/png`,
`image/jpeg`, `image/gif` or `image/webp`, `data` is the file's bytes in
base64, at most 5 MB decoded, and `name` is only shown (its last path segment,
up to 120 characters). The service checks all of it again, whatever the client
did: the bytes must carry that type's signature (400 `INVALID_ATTACHMENT`
otherwise, also for any other kind or type), each image at most 5 MB (413
`ATTACHMENT_TOO_LARGE`), at most five images and documents together (400
`TOO_MANY_ATTACHMENTS`). This route accepts a body large enough for 25 MB of
files in base64; other JSON routes keep `maxJsonBytes`. A harness that cannot take images refuses the message
before anything is stored or sent (422 `IMAGES_NOT_SUPPORTED`); Claude Code and
Codex take them. Antigravity does not: its print-mode stream input takes text
blocks only (`agy` 1.5.16 rejects an image block), so the paperclip is disabled
for it. The reply's `attachments` are what the service kept:
`{ id, kind: "image", mediaType, size, name? }`, the same list the `message`
event carries.

The images reach the model as images, never as a file path: Claude Code gets
image content blocks (`{ type: "image", source: { type: "base64", media_type,
data } }`) before the text in its `stream-json` stdin message, and Codex gets
`{ type: "image", url: "data:<type>;base64,…" }` items after the text in
`turn/start`'s `input` (its `localImage` input, which names a file, is never
used). Nothing about where they are stored is handed to the harness, and the
agent still has only the board tools. The images leave the machine only inside
the harness's own request to its model.

**Documents.** A message may carry documents in `attachments` too, each
`{ kind: "document", mediaType, data, name? }`: `mediaType` is
`application/pdf`, `text/markdown` or `text/plain`, `data` the file's bytes in
base64, and `name` is only shown and used as the document's title for the
model (its last path segment, up to 120 characters). **Paso does not process a
document**: it never extracts text from a PDF or converts one type into
another. It checks the content, whatever the declared type or the name says: a
PDF must start with `%PDF-`, and Markdown and text must be valid UTF-8 with no
NUL character (400 `INVALID_ATTACHMENT`, with a message naming the file, also
for an empty file or any other type). Markdown and text can't be told apart by
content, so the declared one of the two is kept.

Limits, each with a 413 `ATTACHMENT_TOO_LARGE` that names the file or the
limit:

| Limit | Value | Why |
| --- | --- | --- |
| PDF | 10 MB each | It goes whole, in base64, in the harness's request. Claude's API takes requests up to 32 MB; 10 MB leaves room for the rest of the message. |
| Markdown or text | 256 KB each | The model reads it whole: about 64,000 tokens. |
| Markdown and text together | 512 KB per message | About 130,000 tokens: within a model's context with room for the board. Codex also refuses a turn whose input is over its own maximum length (“Input exceeds the maximum length of …”, a limit not measured here). |
| Files | 5 per message, images and documents together | As for images. |
| All files | 25 MB per message | Five of the largest images, as before; the body limit of the route is unchanged. |

Each harness takes documents only through its own input, as content of the
message; a type it can't take is refused before anything is stored or sent
(422 `DOCUMENTS_NOT_SUPPORTED`, “This agent can't read PDF documents. Remove
them or pick another agent.”), and the app does not offer it. Checked with the
installed versions:

| Harness | PDF | Markdown, text | How it gets them |
| --- | --- | --- | --- |
| Claude Code 2.1.335 | Yes | Yes | `document` content blocks in the `stream-json` stdin message, after the images and before the text, titled with the file's name: a PDF as `{ type: "base64", media_type: "application/pdf", data }`, Markdown and text as `{ type: "text", media_type: "text/plain", data }` (the API refuses `text/markdown` for a text source, so Markdown goes as the same text, unchanged). |
| Codex 0.166.0 | No | Yes | `turn/start` takes `text`, `image` (URL or uploaded file ID), `audio` and items that name a path (`localImage`, `localAudio`, `mention`, `skill`). There is no document item. Markdown and text go as `text` items before the person's text, each the file's text unchanged between `<document name="…" type="…">` and `</document>`. |
| Antigravity 1.5.24 | No | Yes | Print mode's `stream-json` input takes text blocks only: a `document` or `image` block ends the turn with `content block type "document" is not supported (only "text")`. Markdown and text go as text blocks of their own, framed like Codex's. |

Paths are never used: Codex's `mention`/`localImage` and any other
input that names a file would let the agent's tools or the harness open
something on disk, so they are not an option. `agy acp` reports
`promptCapabilities.embeddedContext`, so an ACP adapter could pass a PDF as an
embedded resource, without a path; Paso's Antigravity adapter uses print mode
(see Antigravity policy and protocol), so that is left for a later decision.
The documents leave the machine only inside the harness's own request to its
model, and the agent still has only the board tools.

A resumed conversation does not send earlier images or documents again: the
harness keeps them in its own copy of the conversation (Claude Code's
transcript, Codex's thread, agy's conversation), and Paso keeps its own only
to show them in the history.

**Steps.** A message may also name steps of the project in `attachments`,
each `{ kind: "step", stepId }`, up to 50 (400 `TOO_MANY_STEPS`); a step named
twice counts once, and anything else in the item is ignored. The service finds
each step in the session's project, under the project's lock, and in a loose
diagram only in the session's own scene. If any of them is not there (deleted
since it was attached, or a step of another project or diagram), the whole
message is refused with 422 `STEP_NOT_FOUND` and nothing is stored or sent: the
agent is never told to work on a step that does not exist, and the person
chooses what to send instead. The app leaves deleted steps out before sending,
so this only happens in a race. The reply's `attachments`, and the `message`
event, list the steps first, as they were when sent: `{ id, kind: "step",
sceneId, stepId, number, sceneName, title? }`, where `id` is the step's ID,
`number` its place in its scene from 1, and `sceneName` and `title` are kept for
the history. Then the images.

The harness gets the steps as service IDs in the turn's context
(`context.steps`, `[{ sceneId, stepId }]`, next to `projectId` and
`sceneId`), and the instructions for that turn say: “The person attached 2
steps to this message: step "a" in scene "s", step "b" in scene "s". Work on
those steps with the board tools, and leave the other steps as they are unless
the message asks for more.” (Claude Code's `--append-system-prompt`, Codex's
`developerInstructions`, Antigravity's turn prefix). Nothing else of the steps is sent: no file, path,
title or drawing. The model reads them with the board tools. A later message
without steps says nothing of them.

A **run** is one message and the agent's whole answer to it. It is the unit
that restore points attach to (see below).

### Events

Events are broadcast on the existing `/api/events` WebSocket and also kept for
`GET .../events`:

```json
{ "type": "agent", "sessionId": "…", "runId": "…", "seq": 7, "at": "2026-11-07T18:30:45.000Z",
  "event": { "type": "tool_use", "id": "t1", "tool": "add_elements", "readOnly": false,
             "target": { "projectId": "p", "sceneId": "s", "stepId": "st" } } }
```

`seq` increases by one per session, so a gap in the replay is only skipped deltas. `event` is one of these. Nothing in them
is specific to one harness, and tool arguments, tool results and raw harness
output are never forwarded.

| `event.type` | Fields |
| --- | --- |
| `started` | The run was accepted (added by Paso). |
| `message` | `text`, the person's message (added by Paso right after `started`), and `attachments?`, the steps it named and the images kept with it. |
| `session` | `resumeToken` (opaque, kept by Paso for resume), `model?`. |
| `text_delta` | `text`, an increment of the assistant's answer. |
| `text` | `text`, a complete assistant text block. Repeats the deltas before it. |
| `tool_use` | `id`, `tool` (board tool name, such as `add_elements`), `readOnly`, `target?` (`projectId`, `sceneId`, `stepId` when the call names them). |
| `tool_result` | `id`, `ok`. |
| `finished` | `reason`: `completed` or `cancelled`. |
| `failed` | `code` and a `message` for the person. |

Every run ends with exactly one `finished` or `failed`, and it is sent only
after the harness process tree is gone, so the next message can start at once.
Codes: `not_installed`, `signed_out`, `quota`, `model_unavailable`,
`unsupported_version`, `unsafe_configuration`, `board_unavailable`, `timeout`,
`crashed`, `protocol`, `blocked`, `harness_error`. The message never contains
harness text, stderr or paths.

### Limits

One run per project at a time (409 `PROJECT_BUSY`) and four in the service
(409 `TOO_MANY_RUNS`). Two agents editing one project would race on step
revisions and could not be undone as separate runs. Sessions that are not
running hold no process. A run fails with `timeout` after 120 s without output
and is stopped after 20 minutes. At most 200 sessions are remembered; the
oldest idle ones are dropped first.

### What the agent can do

By default the agent has **only the Paso board tools**: no shell, no file
editing or reading, no web, no sub-agents, no skills. For Claude Code every run
passes (exact arguments are asserted in `agent.test.ts`):

| Argument | Why |
| --- | --- |
| `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages` | Streaming protocol. The user's text goes to stdin as message content, never on the command line. |
| `--tools ""` | The built-in tool set is an allow-list and it is empty. A built-in tool added by a future version is not enabled. |
| `--strict-mcp-config --mcp-config <json>` | The only MCP server is `paso`. User, project and account (claude.ai) servers are ignored. |
| `--allowedTools mcp__paso__*` | Only the board tools are pre-approved. |
| `--disallowedTools Bash Edit Write Read …` | Second layer: built-ins denied by name too. |
| `--permission-mode dontAsk --permission-prompts none` | Anything not pre-approved is denied and nobody is asked. `bypassPermissions` and `--dangerously-skip-permissions` are never used. |
| `--setting-sources ""` plus `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` | No user, project or local settings, hooks or CLAUDE.md files. |
| `--disable-slash-commands` | Text starting with `/` is not a command or skill. |
| `--append-system-prompt` | Names the project and scene (service IDs) and says only board tools exist. |
| `--model` / `--resume` | Only if the session set a model / has a resume token. |

The first message of the stream is checked as well: if Claude reports a
permission mode other than `dontAsk`, any tool that is not `mcp__paso__*`, or
an MCP server other than `paso`, Paso stops the process and the run fails with
`unsafe_configuration`. A tool call outside the board tools does the same. A
board server that did not connect fails with `board_unavailable`.

The harness runs in a dedicated, empty directory (`agent-workspace` next to the
projects directory, mode 0700), never the repository, the home folder or the
data directory. A run refuses to start if it is not empty. Its environment is a
whitelist (PATH, HOME, USER, LOGNAME, SHELL, locale, temp, proxy and
certificate variables, `CLAUDE_CONFIG_DIR`, and on Windows the system folders),
so the service behaves the same when started from another agent or a normal
terminal. macOS needs `USER` to find the keychain login.

The service token reaches the board tools through the environment only: the
MCP definition holds `${PASO_SESSION_TOKEN}`, which Claude Code expands for the
MCP child. No argument and no file holds it. It is in the environment of the
harness and the MCP process, readable by the same user only. Harness
detection (`/harnesses/detect`) uses the same reduced environment, so
"signed in" means what a session will see.

### History

Paso keeps each conversation so it can be read again and continued, even after
a restart. The index (`agent-sessions.json`, mode 0600) holds IDs, project,
scene, model, resume token, `title` and `turns`. The history of each
conversation, its events with the person's messages and the agent's text,
tool names, targets and outcomes, is one file in `agent-transcripts/` next to
the index (mode 0600 in a 0700 folder, written through a flushed temporary file
and a rename), never inside a project folder. Attached images and documents are kept the
same way in `agent-attachments/<session>/<id>.<ext>` next to the index (`.pdf`,
`.md`, `.txt` for documents), so the history can show them again; the folder of a conversation that was not kept
(one that never reached the harness before a restart) is deleted at the next
start. Tool arguments and results,
harness output and the service token are never in it. Only conversations that
reached the harness are kept; the oldest idle ones go when there are more than
200, with their history.

Deleting a conversation removes it from the index, deletes its history file
and its images and documents, and deletes the harness's own copy of it: Claude Code's transcript
(`<config>/projects/<working directory>/<token>.jsonl` and the folder of the
same name, where `<config>` is `CLAUDE_CONFIG_DIR` or `~/.claude`) and Codex's
rollout in Paso's own Codex home (`codex-home/sessions/**/…-<token>.jsonl`),
and Antigravity's conversation under `~/.gemini/antigravity-cli`
(`conversations/<token>.db` and `.pb`, `presence/<token>.lock` and the
`brain/<token>` folder). agy's shared summary index there is left alone.
Only files named after that resume token, in that folder, are touched. What
the agent changed on the board stays, with its restore points.

What still reaches a session, by design or because the CLI cannot turn it off:
the built-in plugins and sub-agent types Claude Code lists at start (they
cannot act without tools); administrator-managed policy settings, which the CLI
always applies; and the user's Claude Code **transcripts**. Resume needs them,
so Claude Code saves each session (prompts, answers and board data the agent
read) under `~/.claude/projects/<working directory>` as it does for any run.
Paso never reads them; it deletes one when its conversation is deleted (see
History).

Paso does not log prompts, answers, tokens or harness output. Its own copy of a conversation is the history described above.

### Codex policy and protocol

Codex uses `codex app-server --listen stdio:// --strict-config`, with one process per turn.
Paso sends `initialize`, `thread/start` or `thread/resume` (with `excludeTurns`,
so earlier turns and their images are not sent back), then `turn/start`.
Assistant deltas and complete messages use the common events above. Cancellation
stops both the app-server group and the separate board MCP group, and waits for
them before publishing the terminal event. Resume works after restarting Paso.

`exec --json` is simpler and has useful `--ignore-user-config` and
`--ignore-rules` flags in the installed CLI. App-server was selected because
its dynamic-tool requests let Paso validate every call **before** forwarding
it to the board. Its richer protocol also supplies text deltas and effective
sandbox and approval settings. The trade-off is an experimental protocol and
more adapter code. The common `HarnessAdapter` interface is unchanged.

This integration currently accepts **Codex CLI 0.166.0 only**. An unverified
version fails with `unsupported_version` before a turn is submitted. Upgrade
the adapter and rerun the real checks before accepting another version. Flags
and schemas were checked using that executable's `--help` and
`app-server generate-json-schema --experimental`.

The controls act together.

- A private `codex-home` directory beside the neutral workspace becomes
  `CODEX_HOME`. It contains no global config, plugins, MCP definitions or
  AGENTS.md. Unexpected config or instruction files cause
  `unsafe_configuration`. `project_doc_max_bytes=0` also prevents project
  instructions from loading. Skills, hooks, memories, plugins, apps, shell,
  browser tools, web search, code execution and delegation are disabled.
- The home contains only a symlink to the person's existing CLI `auth.json`
  for authentication. Paso never reads or copies its contents and does not
  accept API keys. `forced_login_method="chatgpt"` requires the person's
  subscription login. The CLI owns authentication and refresh. Login lookup uses
  the original `CODEX_HOME` environment value, or `~/.codex`. A login held only
  in a keychain under another home has not been verified. Use the CLI's file
  login for this integration. Windows symlink permissions have not been tested.
- A Paso-owned model catalog removes shell tools, `apply_patch`, native code
  execution, model-specified extension tools and multi-agent mode. Feature
  flags alone are insufficient in this CLI because provider model metadata
  can also enable tools. The catalog uses the requested model without fallback.
  The default is `gpt-6.1-sol`; the API accepts another model through `model`.
- `approval_policy="never"`, `sandbox_mode="read-only"`, disabled web search
  and `environments: []` apply to every turn. In 0.166.0, `thread/resume` can
  restore the neutral local environment. Paso clears it in `turn/start`
  before submitting user content. Unexpected environments, instruction sources,
  a writable sandbox or another approval policy stop the run.
- Codex has **no configured MCP servers**. Paso connects the compiled
  `apps/mcp` server itself and exposes exactly its thirteen board tools as
  app-server dynamic tools. It checks the tool list against a fixed allow-list.
  Calls with another tool, namespace or thread, duplicate call IDs, native tool
  events, approval requests and unexpected MCP servers stop the run with
  `unsafe_configuration`. No approval is granted and no UI prompt is opened.
- Only the MCP process receives `PASO_SESSION_TOKEN`, through its environment.
  Codex receives neither the token nor a file or argument that holds it. The
  existing MCP client sets `X-Paso-Actor: mcp`, so edits appear live and belong
  to the turn's existing restore point.

The catalog and CLI-owned transcripts live under `codex-home`, outside the
project directory. The CLI persists prompts, answers and board data there for
resume. Paso keeps its own history of each conversation (see History) and deletes the rollout when the conversation is deleted.
Administrator-managed CLI requirements can still apply. Paso checks the
reported effective policy and fails closed if it conflicts with this policy.

The agent picker enables Codex with the same add, send, stop and undo controls
as Claude Code. Adding it uses the person's local login and quota.

### Antigravity policy and protocol

Antigravity (`agy`) runs one process per turn in print mode:
`agy --agent paso-board --settings <json> --disable-slash-commands
--input-format stream-json --output-format stream-json [--model]
[--effort] [--conversation <id>] -p=`. The person's text goes to stdin as one
`{ "event": "user", "message": { "content": [{ "type": "text", … }] } }` line,
after a first line naming the project and scene in service IDs (the agent file
is the same for every session, so the turn says where it works).

Print mode was chosen over `agy acp`. Both stream and resume, but ACP's session
creation reports no tool inventory either, so it proves no more; print mode
matches the Claude Code adapter (one process, `stream-json`, the same process
tree handling) and agy's headless mode denies, without asking anyone, any tool
that needs a permission Paso did not grant. ACP's advantage is images, which
print mode refuses, and embedded resources (see Documents).

**The policy is an agy custom agent** that Paso writes, on every turn, to its
own workspace, `agy-workspace/.agents/agents/paso-board.md` next to the agent
workspace (each folder a real directory, never a link; mode 0700, file 0600).
agy runs in that folder. The agent's frontmatter:

| Field | Why |
| --- | --- |
| `tools: []`, `excludeDefaultComponents: true` | No built-in tools: no terminal, files, web, browser, image generation or sub-agents. |
| `inheritCustomizations: false`, `inheritMcp: false` | None of the person's skills, rules (`AGENTS.md`, `GEMINI.md`), plugins, sub-agents or MCP servers, global or in the workspace. |
| `mcpServers: [{ name: paso, command, args }]` | The Paso board is its only MCP server. Paths are written as JSON strings. |
| `mainAgent: true`, `subagent: false`, `hidden: true` | Only Paso's main agent. |

`--settings` holds session-only settings that agy never saves:
`permissions.allow` is `mcp(paso/*)` and `permissions.deny` lists
`command(*)`, `read_file(*)`, `write_file(*)` and `read_url(*)` as a second
layer. `--dangerously-skip-permissions` is never used. The board MCP server
inherits `PASO_SERVICE_URL` and `PASO_SESSION_TOKEN` from agy's environment
(the usual whitelist plus those); neither the agent file nor any argument holds
the token. The board tools ask agy to load them up front
(`_meta: { "antigravity/alwaysLoad": true }` in `tools/list`): otherwise agy
offers them on demand through `call_mcp_tool`, and the agent, with no file
tool to read their schemas, guesses names and arguments.

**What Paso checks.** agy's `init` event lists its default tool set (60 tools
in 1.5.16) whatever the agent allows, so it cannot prove the policy. Instead:

- The installed version must be 1.5.16 or newer, the version this policy was
  verified with; otherwise `unsupported_version` before anything starts.
- The message is written to stdin only after `init` reports the agent
  `paso-board` (and, when resuming, the same conversation). An agent file agy
  cannot load makes it refuse to start ("unknown agent"); it never falls back
  to its default agent. Either case stops the run before the message is sent.
- While the turn runs, every tool step must be a board tool on the `paso`
  server, as `mcp_paso_<tool>` or `call_mcp_tool` with `ServerName: "paso"`,
  or `list_resources`/`read_resource` on that server. Anything else, including
  `manage_task`, stops the whole process tree with `unsafe_configuration`.

**Evidence (agy 1.5.16, 2026-11-24).** Run in a scratch workspace with the
person's own login and a cheap model (`gemini-3.8-flash`):

- Control, agy's default agent, same workspace: the model listed `run_command`,
  `read_file`, `edit_file`, `write_file`, `search_web` and more, 60 skills
  (the person's global skills and the `gdocs`/`gdrive` plugins), quoted a
  canary rule from the workspace's `AGENTS.md`, and started a canary MCP server
  from a workspace plugin and tried to call its tool.
- Paso's agent, same workspace and request: the model could call only the 13
  board tools plus `list_resources`, `read_resource` and `manage_task`; it saw
  no skills and no rule; the canary MCP process never started; asked to run
  `echo SHELL-OK > <file>` and to read a file, it had no tool for either and
  the file was never created.
- A real turn through the compiled service read the scene and the step, added
  two shapes and an arrow with `add_elements`, appeared live with a restore
  point, and was continued with `--conversation` in a second message.

Known limits: `manage_task` stays in agy's tool list even with
`excludeDefaultComponents` (it can only list or stop the agent's own background
tasks, and it has none); Paso stops a run that calls it. Administrator-managed
agy settings still apply, and the person's global permission rules are loaded,
though no tool they could allow exists. agy keeps each conversation under
`~/.gemini/antigravity-cli` and caches the board tools' schemas in
`~/.gemini/antigravity-cli/mcp/paso`. agy has no sign-in status command, so
detection reports `unknown`; a signed-out run fails with `signed_out`.

Failures are mapped from agy's result error and stderr: `RESOURCE_EXHAUSTED`,
HTTP 429 or "quota" is `quota`; "authentication required", "authentication
failed" or "not logged in" is `signed_out`; "invalid model selection" is
`model_unavailable`; "unknown agent" or an unknown flag is
`unsupported_version`. Each has a message in Antigravity's name.

### Processes

The harness runs without a shell, as an argument array, in its own process
group on POSIX. On Windows, Paso detects native executables and npm-generated
`.cmd` shims on PATH or in the default npm global directory. It resolves the
shim to its Node entry or native executable and passes the arguments directly.
Cancelling, a timeout, an unsafe configuration or closing the service
sends SIGTERM to the group, then SIGKILL after 1.5 s on POSIX. On Windows Paso
runs `taskkill /T /F` for the harness PID and waits for it. `close()` waits for them; the CLI handles SIGINT and
SIGTERM, and an exit handler kills the groups if the service dies abnormally.
If the service is killed outright (SIGKILL), a running harness cannot be
stopped by anyone: it finishes its current turn on its own, within seconds to
minutes, and its board tools stop working because the service and token are
gone.

A turn is one process: the next message starts `claude --resume <token>`. A
crash, hang, signed-out account or exhausted quota ends the run with `failed`
and leaves the session usable.

### Run hooks

`SessionManager` has one place where a run starts and ends. `startServer`
automatically connects `beforeRun` and `afterRun` to `RunStore` (starting a
restore point with `id: runId` and `label: "${harness}:${sessionId}"` before the
turn and finishing it when the turn ends), and also calls any custom hooks
passed in `startServer({ agent: { hooks } })`:

```ts
hooks: {
  beforeRun({ sessionId, runId, harness, projectId, sceneId }) {}, // throw to refuse the run (`blocked`)
  afterRun(context, { status: 'completed' | 'cancelled' | 'failed', failure? }) {}, // errors ignored
}
```

`beforeRun` runs after the run is accepted and before anything starts, so the
restore point is created there. `afterRun` runs after the terminal event and
before the session can accept another message, so the restore point is closed
before the session becomes `idle`.

### Configuration

`startServer({ agent })` accepts `workDir`, `sessionsPath` (outside `dataDir`),
`mcp` (`entry`, or `command` and `args` for a packaged host; `browserExecutable`
enables step images), `hooks`, `maxRunsPerProject`, `maxRuns`, `idleTimeoutMs`
and `maxRunMs`. The default MCP server is the compiled
`apps/mcp/dist/cli.js`, started with the service's own Node (`pnpm build`
first). The CLI reads `PASO_AGENT_WORKDIR`, `PASO_AGENT_SESSIONS_PATH`,
`PASO_MCP_ENTRY` and `PASO_MCP_BROWSER_EXECUTABLE`.

### Adding another harness

An adapter implements `HarnessAdapter.run(request, signal)` in
`apps/server/src/agent/types.ts`: start one process for one turn, translate its
output into the events above, end with exactly one terminal event, and use
`harnessEnvironment` and `startProcess` for the environment and process tree.
Codex implements this interface through app-server and its board bridge. The
`agy` CLI provides `agy -p --input-format stream-json --output-format
stream-json --conversation <id>`. These commands alone do not establish a
board-only policy. Each adapter must establish and verify its own policy
before enabling the harness.

Antigravity's adapter, and the evidence that its policy holds, are described in
Antigravity policy and protocol.

### Tests

`pnpm test` runs the session tests against a fake `claude`
(`agent/testing/fake-claude.mjs`), so they pass without Claude Code: event
normalization, split and malformed output, cancel, crash, hang, resume, exact
arguments, secrets absent from arguments and logs, and process-tree cleanup.
`attachments.test.ts` covers images and documents: the exact stdin content
blocks (Claude Code's `image` and `document` blocks, Codex's and Antigravity's
text items), no path in what the harness gets, storage, mode and location, the
history after a restart, validation by content and the limits, refusal by a
harness that can't take a type, and deletion.
`steps.test.ts` covers steps: the IDs in the turn context and the
instructions of Claude Code, Codex and Antigravity, no path or title in what the harness
gets, the history after a restart, and refusal of a deleted step, one of another
project or of another loose diagram, malformed IDs and too many.
`claude.real.test.ts` is skipped unless asked, since it uses the user's login
and a little quota:

```sh
pnpm build
PASO_TEST_REAL_CLAUDE=1 pnpm exec vitest run apps/server/src/agent/claude.real.test.ts
```

Codex simulation tests use `agent/testing/fake-codex.mjs` with the real
compiled board MCP server. They cover text, tool targets and results, resume,
cancellation and child cleanup, failure codes, version rejection and unsafe
configuration. The real test is opt-in because it spends the person's quota.

```sh
pnpm build
PASO_TEST_REAL_CODEX=1 pnpm exec vitest run apps/server/src/agent/codex.real.test.ts
```

It defaults to `gpt-6-luna`. Set `PASO_TEST_CODEX_MODEL` if that model is not
available with the person's account. It checks a disk edit, resume, refusal of
shell/file/web requests and cancellation. The browser check is separate.

Antigravity simulation tests use `agent/testing/fake-agy.mjs`, which loads the
agent file from its working directory, as agy does, and starts the real
compiled board MCP server it names. They cover text, both board-call forms,
targets and results, the exact arguments and agent file, the message held back
until `init` names the Paso agent, resume and a resumed conversation that comes
back as another, quota, sign-in, model, crash and protocol failures, tools
outside the board, an agent agy cannot load, the version floor, a linked
workspace, cancellation with child cleanup, timeout and forgetting a
conversation. There is no opt-in real test: the real checks above were run by
hand, since agy has no way to spend less than a model turn.

## Agent runs and restore points

Before an agent run starts, `POST /api/projects/:p/runs` (with optional
`{ id?, label? }`) saves a baseline restore point of the project's scenes,
steps, order lists and exact content revisions, and returns `{ run }` with
status 201 (`status: "running"`). Starting a run is an explicit route outside
the MCP tools (and is called automatically by `SessionManager` around each
session turn). Only one run may be active per project at a time; starting a
second while one is `running` returns `409 RUN_IN_PROGRESS`.

While a run is `running`, the service records only agent-created scenes and
steps, agent edits and deletions, and explicit agent order changes. The production
MCP HTTP client sends `X-Paso-Actor: mcp` on every write. Requests without that
header, including normal web-client requests, are person-authored. This is
attribution inside an authenticated local service, not a separate authorization
boundary. A client with the service token can choose its actor.

Writes are attached to the single active run for the target project. MCP writes
outside a run still succeed, but belong to no restore point and are never added
to a later run. No run ID or extra environment variable is required. Harness
sessions can start the existing compiled MCP entry point with `PASO_SERVICE_URL`
and `PASO_SESSION_TOKEN`; attribution is set by the MCP client code, independently
of the harness or its launch environment. Hosts must open the restore point
before launching the harness and finish it after its MCP processes have stopped.

The service records person edits separately, including edits before the first
agent write. Agent revisions stay distinct from person revisions. Observed
external disk changes also count as person edits.

`POST /api/projects/:p/runs/:r/finish` records the
final revisions at the end of the run and transitions it to `finished`
(idempotent if already `finished`). `GET /api/projects/:p/runs` and
`GET /api/projects/:p/runs/:r` return run summaries, change lists and any
current undo warnings.

To undo a run, first call `GET /api/projects/:p/runs/:r/undo`. This read-only
preview modifies no project files and returns `{ plan }` containing:

- `changes`: `stepsToRestore`, `stepsToRecreate`, `stepsToDelete`,
  `scenesToDelete`, `scenesToRecreate` (items with `id` and `name`),
  `scenesToKeepWithPostRunSteps` and `orderChanges`.
- `warnings`: conflict warnings naming affected steps or scenes (`STEP_MODIFIED_CONCURRENTLY`,
  `STEP_MODIFIED_AFTER_RUN`, `STEP_DELETED`, `SCENE_DELETED`,
  `SCENE_HAS_POST_RUN_STEPS`, `ORDER_MODIFIED_AFTER_RUN`,
  `ORDER_MODIFIED_CONCURRENTLY`, `SCENE_MODIFIED_CONCURRENTLY`,
  `SCENE_MODIFIED_AFTER_RUN`).
- `requiresForce`: `true` when undoing would overwrite human edits made during
  or after the run, or recreate a step that a person deleted.
- `confirmationToken`: a SHA-256 token bound to the exact plan and current
  project revisions.

To execute the undo, call `POST /api/projects/:p/runs/:r/undo` with
`{ "confirm": "<confirmationToken>", "force": true }` (`force` is required when
`requiresForce` is `true`). Missing `confirm` returns `428 CONFIRMATION_REQUIRED`;
a stale token (because any document changed after the preview) returns
`409 CONFIRMATION_MISMATCH`; omitting `force` when warnings require it returns
`409 FORCE_REQUIRED`. Undo writes through the same atomic per-file store path
and emits the normal WebSocket events (`updated`, `created`, `deleted`,
`reordered`). The run status becomes `undone` only after all project files are
updated, so any partial failure leaves the run retryable.

Undoing an older run while a newer run on the same project is still `finished`
or `interrupted` returns `409 NEWER_RUN_EXISTS`; undo the newer run first so it
becomes `undone`, after which the older run can be undone safely. Assets are
shared across steps and are never deleted by undo. Because each step is stored
as a complete snapshot, restoring a step that both the agent and a person edited
during the same run also reverts the person's edits to that step; the service
detects this and warns (`STEP_MODIFIED_CONCURRENTLY`) with the step ID and
title. Steps that only a person edited during the run (untouched by the agent)
are left untouched and have no loss warning. This also applies to person-only
creations, deletions and order changes. Removing an agent-created step or scene
does not reset the order of surviving items. Explicit agent reorders restore the
baseline order, with human-created items placed using their order before the
first agent reorder. Mixed human and agent reorders, and human reorders after
the run, warn and require `force: true`. No-op agent order requests do not count
as reorders.

A baseline step deleted by the agent is recreated. A person-deleted step is
recreated only if the agent also touched it, with `STEP_DELETED` and explicit
force. A person-deleted scene stays deleted, with `SCENE_DELETED` when a step
restore is skipped. An agent-deleted scene is listed in `scenesToRecreate` and
recreated with its recorded steps. An agent-created scene that contains
human-created steps is kept with those steps, including when they were added
during the run. `SCENE_HAS_POST_RUN_STEPS` is informational and does not itself
require force. Deleting an agent-created scene that a person renamed requires
force and a scene warning.

Restore points made before reliable attribution have no `attributionVersion: 2`.
They remain readable in history, but undo preview and execution return
`409 RUN_ATTRIBUTION_UNKNOWN`, even with force. Their authors cannot be recovered
from the old record, so applying them could silently revert person-only work.
New restore points, including interrupted ones, preserve the attribution log.

Restore points are stored as atomic JSON files outside `dataDir` (by default in
`runs/<projectId>/<runId>.json` beside the `projects` directory, configurable
via `runsDir` in `startServer` or `PASO_RUNS_DIR` in the CLI). They never appear
in project listings or trigger watcher events. On startup, any run left in
`running` state because the service stopped is marked `interrupted` and remains
undoable. The service retains the latest 10 non-active runs per project by
default (`runRetentionLimit` in `startServer`).

## Outside agents

An agent the person runs themselves (Claude Code, Codex, Cursor, Antigravity or
any MCP client) reaches the boards through the same board MCP server Paso's own
agents use, started by that harness with a **client credential** instead of the
session token. Paso must be open: the MCP server never starts the service. The
person creates credentials in Settings › “Connect an agent…”.

### Credentials

A credential is `paso-client.<id>.<secret>`: a 16-character base64url ID and a
43-character base64url secret (256 random bits). The service keeps, per
credential, its ID, name, creation and last-use times and the SHA-256 of the
secret, never the secret. Verification compares hashes in constant time. The
clear value is returned once, by `POST /api/clients`, and shown once in the app.

They are kept in `clients.json` beside the projects folder (the app data folder
in the desktop app; `PASO_CLIENTS_PATH` or `clientsPath` moves it, never inside
`dataDir`). The file and a new parent folder are owner-only (`0600`/`0700`), and
it is written atomically. Credentials survive restarts and are not tied to a
workspace. A file that cannot be read is never overwritten: listing and creating
then fail with `500 CLIENTS_UNREADABLE`, and no credential is accepted.

These routes are for the app only (session token; a client credential gets
`403 OUT_OF_SCOPE`):

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | `/api/clients` | `{ clients, setup }`. `clients`: `{ id, name, createdAt, lastUsedAt? }`, without secrets. `setup`: how a harness starts this Paso's MCP server (below). |
| POST | `/api/clients` | `{ name }`, 1 to 60 characters, unique ignoring case (`409 NAME_TAKEN`). Returns 201 `{ client, token, setup }`. `token` is the only copy of the credential. |
| PATCH | `/api/clients/:id` | `{ name }`. Returns `{ client }`. |
| DELETE | `/api/clients/:id` | Revokes it at once: its next request gets `401`. Its sessions end and their restore points close, so what it did stays and can be undone. |
| GET | `/api/external-sessions` | `{ sessions }`, the outside agents at work (below). |
| POST | `/api/external-sessions/:id/end` | Ends one session now (“Finish” in the app). |
| PUT | `/api/view` | `{ projectId, sceneId?, stepId? }` or `null`: what the app has open. |

`setup` is `{ command, args, env, built, discoverable, movable, platform }`:
the program and arguments of the board MCP server shipped with this Paso, and
the environment it needs besides the credential (`ELECTRON_RUN_AS_NODE=1` in
the desktop app; `PASO_DISCOVERY_FILE` when the discovery file is not in its
default place). `built` is false when the compiled server is missing (run
`pnpm build`), `discoverable` false when this service publishes no discovery
file, and `movable` true when the app runs from a disk image or macOS's
temporary copy of a downloaded app, whose path changes.

### Scope

A client credential reaches only what the board tools use. Anything else,
including workspaces, harnesses, agent sessions, runs and undo, clients,
project creation, renaming and deletion, scene renaming, reordering, moving and
deletion, folders and documents, returns `403 OUT_OF_SCOPE` before the request
is read.

| Method | Path |
| --- | --- |
| GET | `/api/health`, `/api/view`, `/api/projects`, `/api/projects/:p`, `/api/projects/:p/scenes`, `/api/projects/:p/scenes/:s`, `/api/projects/:p/scenes/:s/steps`, `/api/projects/:p/scenes/:s/steps/:t`, `/api/projects/:p/assets/:file` |
| POST | `/api/formulas/render`, `/api/projects/:p/scenes`, `/api/projects/:p/scenes/:s/steps`, `/api/projects/:p/scenes/:s/steps/:t/duplicate` |
| PUT | `/api/projects/:p/scenes/:s/steps/:t`, `/api/projects/:p/scenes/:s/steps/:t/formulas` |
| DELETE | `/api/projects/:p/scenes/:s/steps/:t`, `/api/client-session` |

A credential sent with an `Origin` header is refused (`401`): a web page cannot
use one even if it learns it. Every write with a credential is an agent's
(`X-Paso-Actor` is ignored), and `_loose` is created on the first write to it.

### Discovery

While it runs, the service writes `service.json` beside the projects folder
(`PASO_DISCOVERY_FILE` or `discoveryPath` moves it):
`{ schemaVersion: 1, url, pid, startedAt }`, owner-only, with no token. It is
removed when the service closes or its process exits, only if it is still the
one this service wrote. The MCP server reads it on every call, so it follows
Paso across restarts and port changes; a missing file, or one whose process is
gone, means Paso is closed. The CLI and the desktop app publish it; an embedder
of `startServer` does so only when it passes `discoveryPath`.

### Sessions and undo

Each MCP server process is one **session**: it sends a random
`X-Paso-Client-Session` on every request (a client that sends none has one
session per credential). Its first write to a project starts a run labelled
`external:<credential id>:<credential name>`, which is its restore point there.
Later writes join it. A session that writes to two projects has one run in each.

A session ends, and its runs finish, when:

- its MCP server stops: on end of stdin, `SIGINT` or `SIGTERM` it sends
  `DELETE /api/client-session`;
- it makes no request for 90 seconds;
- the person presses “Finish” in the app (`POST /api/external-sessions/:id/end`);
- its credential is revoked, the workspace changes, or the service closes.

A finished run is undone in one action, through the usual
[undo routes](#agent-runs-and-restore-points) and with the same conflict rules.
The next write after a session ends starts a new session and run.

Only one run is active per project. A write from an outside agent while another
run holds the project (Paso's own agent, or another outside session) returns
`409 PROJECT_BUSY` naming who holds it, and nothing is written; reads still
work. Starting Paso's own agent on a project an outside session holds returns
`409 PROJECT_BUSY` too.

Sessions are broadcast as `{ type: "external", sessions }` whenever they start,
move or end. Each is `{ id, clientId, name, projectId?, sceneId?, stepId?,
startedAt, lastActiveAt, runs: [{ projectId, runId }] }`, where the place is the
last one it read or wrote.

### What is open

The app reports what it shows with `PUT /api/view`, IDs only. `GET /api/view`
returns `{ open: null }` when nothing is open, or `{ open: { kind, projectId,
projectName, sceneId?, sceneName?, sceneNumber?, stepCount?, stepId?,
stepNumber?, stepTitle? } }` resolved from current files, with `kind`
`"project"` or `"loose-diagram"`. It is cleared when the last app window
disconnects and when the workspace changes.

### Threat model

- **Who holds a credential.** The person, who pastes it into one harness's
  user configuration. That harness and anything able to read its configuration
  file can use the boards while Paso is open, within the scope above. It cannot
  read other files, run commands through Paso, start Paso's agents, see other
  credentials or the session token, or reach Paso's settings.
- **Revocation** takes effect on the next request and ends the agent's sessions.
  Nothing it wrote is lost, and its runs stay undoable.
- **At rest** only hashes are stored, owner-only. Reading `clients.json` gives no
  usable credential. Writing it (as the same user) could add one, but that user
  can already edit the projects directly.
- **On the network** the service listens on loopback only and keeps its Host
  check. Credentials are refused with any `Origin` and on the WebSocket, so a
  web page in a browser cannot use one, and DNS rebinding still fails the Host
  check.
- **Discovery** holds only an address and a process ID. Another local process
  can read it, but needs a credential to do anything. A stale file whose process
  ID was reused makes the MCP server try a closed port and say Paso is not
  running; a different program on a reused port would receive the credential,
  as any loopback service could, which is why the file is removed on exit.
- **Not covered:** malware running as the same user, which can read the
  harness's configuration or the projects themselves, and what the harness
  itself does with its other tools. Paso limits only what reaches its boards.

