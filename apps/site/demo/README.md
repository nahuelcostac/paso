# Demo scenes

Each folder is an ordinary Paso project ([docs/data-format.md](../../../docs/data-format.md)) with one scene. Copy one into Paso's projects folder to open it in the app.

| Folder | Scene | Steps | On the page |
| --- | --- | --- | --- |
| `model-vs-agent` | Model vs agent | 15 | Yes |
| `batteries` | Batteries (inside a lithium-ion cell) | 8 | Yes |
| `ecg` | ECG (how an ECG reads the heart) | 8 | In the agent demo, drawn from scratch ([agent/README.md](../agent/README.md)) |
| `model-vs-agent-es` | Modelo vs agente | 15 | Yes, on the page in Spanish |
| `batteries-es` | Baterías | 8 | Yes, on the page in Spanish |
| `ecg-es` | ECG | 8 | In the agent demo in Spanish |

- **Model vs agent** is an English translation of the author's own scene, with its element IDs, layout and cameras kept. The chip icon is a new drawing made for the site.
- **Batteries** and **ECG** were drawn by an AI agent through Paso's board tools ([docs/mcp.md](../../../docs/mcp.md)), on a running Paso service.
- The Spanish folders are the same scenes, element for element, with the words in Spanish. **Modelo vs agente** takes its words from the author's original Spanish scene. **Baterías** was translated through the board tools (`update_step` and `update_elements`), so the service measured every text and centred every label. **ECG** in Spanish was drawn by replaying `ecg-tool-calls.json` with its words translated (`ecg-es-tool-calls.json`).

`scripts/render-demo.mjs` turns each folder into `public/demo/<slug>/<step>.<theme>.svg` and `src/decks/<slug>.json`. Deleted elements and unused images are not kept here: they are history, not drawing.

## How the ECG was drawn

`ecg-tool-calls.json` records how the ECG scene was made, so the drawing can be replayed one call at a time:

- `setup` is the one service request that made the empty project. The board tools can't create projects.
- `calls` lists every board tool call, in order, with its arguments as sent and the revision it returned.

Each write passes the step's revision. In the record that is the revision an earlier call returned, so a replay passes the revision its own earlier call returned instead. Labels and formulas get new IDs from the service on each run. Everything else comes out the same: `src/agent/agent.test.ts` replays the record through the compiled MCP server into a temporary service and compares the result with `ecg/`. The agent demo plays this record as its “From scratch” request.
