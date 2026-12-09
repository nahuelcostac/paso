# Demo scenes

Each folder is an ordinary Paso project ([docs/data-format.md](../../../docs/data-format.md)) with one scene. Copy one into Paso's projects folder to open it in the app.

| Folder | Scene | Steps | On the page |
| --- | --- | --- | --- |
| `model-vs-agent` | Model vs agent | 15 | Yes |
| `batteries` | Batteries (inside a lithium-ion cell) | 8 | Yes |
| `model-vs-agent-es` | Modelo vs agente | 15 | Yes, on the page in Spanish |
| `batteries-es` | Baterías | 8 | Yes, on the page in Spanish |

- **Model vs agent** is an English translation of the author's own scene, with its element IDs, layout and cameras kept. The chip icon is a new drawing made for the site.
- **Batteries** was made for the site and the trailer by a script rather than through the board tools, which can't draw lines: a cell with graphite sheets, a separator and an oxide lattice, ions and electrons as small balls, a phone or a charger on the wire, and a charge gauge on every step. The agent demo's **Change two steps** starts from it.
- The Spanish folders are the same scenes, element for element, with the words in Spanish. **Modelo vs agente** takes its words from the author's original Spanish scene. **Baterías** comes from the same script, with the same element IDs and positions and the words in Spanish.

`scripts/render-demo.mjs` turns each folder into `public/demo/<slug>/<step>.<theme>.svg` and `src/decks/<slug>.json`. Deleted elements and unused images are not kept here: they are history, not drawing.

The agent demo's scenes are in [agent/](../agent/README.md).
