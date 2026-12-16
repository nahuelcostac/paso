<img src="docs/images/paso-icon.svg" width="96" alt="Paso icon">

# Paso

A whiteboard for explaining ideas step by step.

**[Website](https://nahuelcostac.github.io/paso/)** · **[Try the demo](https://nahuelcostac.github.io/paso/#demo)** · **[Download](https://github.com/nahuelcostac/paso/releases/latest)**

I always wanted a tool like this for my classes, but it didn't exist, so I decided to build it myself.

Also, I like quick prototyping, but creating diagrams takes time. Paso lets you choose your own harness so you and your agents edit the same board. Everything is saved as plain files on your computer, and the app works offline.

<p>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/diagram-dark.png"><img src="docs/images/diagram-light.png" width="49%" alt="Paso on macOS in the Diagram view: the Projects panel with the project “Welcome to Paso” and its scene, the third step on the canvas, and the scene's three steps in the strip below"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/studio-dark.png"><img src="docs/images/studio-light.png" width="49%" alt="Paso on macOS in the Studio view: the scene's three steps as cards, and the Agent panel with the third step added to the chat and a request typed in the message box"></picture>
</p>

## See it in action

[![Paso's trailer: a diagram of how the heart beats, built in five steps](apps/site/public/trailer/poster-en.jpg)](https://nahuelcostac.github.io/paso/#trailer)

On [the website](https://nahuelcostac.github.io/paso/), in English and Spanish, you can:

- [watch the video](https://nahuelcostac.github.io/paso/#trailer) (1:26);
- [step through two real scenes](https://nahuelcostac.github.io/paso/#demo), with the laser pointer;
- [see an agent at work](https://nahuelcostac.github.io/paso/#agent): a recorded demo that adds steps, changes two of them, and turns a handout or a sketch into a diagram.

## What it does

- **Steps.** Each step is a complete drawing. Duplicate it, add the next part, and present the scene step by step, with a camera and a laser pointer.
- **Your own agents.** Chat with Claude Code, Codex or Antigravity inside Paso, or connect an agent you run yourself over MCP. Changes appear live, and you can undo a whole run in one action.
- **Local-first.** Projects are folders of readable JSON on your computer. There is no account and no telemetry, and Paso stores no API keys.
- **Documents and images in the chat.** Attach a handout or a photo of a sketch and ask for a scene.
- **PowerPoint and PDF.** Export a scene with one slide or page per step.
- **LaTeX formulas** on the canvas.

## Install

Download the latest version from [GitHub Releases](https://github.com/nahuelcostac/paso/releases/latest), or from [the website](https://nahuelcostac.github.io/paso/).

| System | File | First launch |
| --- | --- | --- |
| Mac with Apple Silicon | `Paso-<version>-arm64.dmg` | Open it and drag **Paso** to **Applications**. The app isn't notarized yet, so macOS may ask you to allow it in [Privacy & Security](https://support.apple.com/en-us/102445). |
| Windows 10 or 11 (x64) | `Paso-Setup-<version>-x64.exe` | Run it, then open **Paso** from the **Start** menu. If SmartScreen blocks an unsigned installer, choose **More info**, then **Run anyway**. |

Each release's notes say whether it is signed (see the [code signing policy](#code-signing-policy)). Paso doesn't update itself yet: to update, download the new version and install it over the old one. Updating or uninstalling keeps [your projects](#where-your-data-lives).

### Run it from source

You need [Node.js](https://nodejs.org/) 22.14, [pnpm](https://pnpm.io/) 10.28 and Git.

```sh
git clone https://github.com/nahuelcostac/paso.git
cd paso
pnpm install
pnpm exec install-electron   # downloads Electron's binary, which pnpm install doesn't
pnpm dev:desktop
```

Paso opens in its own window. Keep the terminal open while you use it. To run it in a browser instead, use `pnpm dev` and open <http://127.0.0.1:5173>; its local service listens on port 3001.

Both use the same projects as the installed app. To work on a separate set, set `PASO_DATA_DIR`, for example `PASO_DATA_DIR=/tmp/paso-test/projects pnpm dev:desktop`.

To build the app yourself, run `pnpm --filter @paso/desktop package` on the system you want it for. See [docs/desktop.md](docs/desktop.md).

## Add an agent

Paso runs agents through command-line tools that you install and sign in to yourself. It never asks for or stores an API key; the agent uses your own account and quota. It gets only the board tools: it can read and change your projects, but it can't use a terminal or see your other files.

| Agent | Command | Notes |
| --- | --- | --- |
| Claude Code | `claude` | Reads images, and PDF, Markdown and text documents. |
| Codex | `codex` | Reads images, and Markdown and text documents. |
| Antigravity | `agy` | Needs version 1.5.16 or newer. Reads Markdown and text documents, but not images. |

1. Install the agent's command-line tool and sign in to it from a terminal, following its own instructions.
2. In Paso, open a project or a diagram.
3. Open the **Agent** panel with the chat-bubble button at the top of the sidebar.
4. In the agent's chat box, open the agent and model picker (it shows the current model, such as **Default**). Choose the agent on the left, then a model and, where the agent has them, a reasoning level.
5. If the agent isn't added yet, the panel explains what it will be able to do and shows **Add Claude Code**, **Add Codex** or **Add Antigravity**. Choose it.
6. Type a request in **Ask for a change…** and send it.

What happens next:

- The agent works on the scene selected in the sidebar, and its changes appear live on the canvas.
- When it finishes, **Undo run** reverts everything that run did, in one action.
- The clock button keeps this scene's past conversations, and the pencil button starts a new one.
- To show the agent an image or a document, use the paperclip button, or drop the files on the chat (up to five per message).
- To point the agent at specific steps, switch to the **Studio** view and choose **Add to chat** on a step card. To add several steps at once, select them first: ⌘-click on macOS or Ctrl-click on Windows to pick steps, Shift-click to pick a range, then **Add to chat**.

If Paso says an agent "isn't on this computer" or "isn't signed in", fix that in a terminal and choose **Check again** or **Detect again**. Paso checks Claude Code's and Codex's sign-in; it can't check Antigravity's, so sign in to `agy` before you use it.

### How Paso finds the agent

**macOS.** Paso looks in your `PATH`, then in `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`. If the command is still missing, it asks your login shell (`command -v`). So an agent you can run from Terminal is found even when Paso is opened from Finder or the Dock.

**Windows.** Paso looks for `claude.exe` or `claude.cmd` (and the same for `codex` and `agy`) in the folders of your `PATH`, then in `%APPDATA%\npm`, `%USERPROFILE%\.local\bin` and `%USERPROFILE%\bin`. A `.cmd` file must be the standard shim that npm creates for a global install. Paso reads the program it points to and runs that directly, never through `cmd.exe`. It doesn't use a login shell. If you installed the agent while Paso was open, quit Paso and open it again so it sees the new `PATH`.

### Agents outside the app

You can also work from your own Claude Code, Codex, Cursor, Antigravity or any other MCP client, without using Paso's chat. Keep Paso open, choose **Settings › Connect an agent…** and follow the steps for your agent. More in [docs/mcp.md](docs/mcp.md#agents-run-outside-paso).

## Create your first presentation

1. In the sidebar's **Projects** panel, choose **New project**: the folder button next to **Search**, or the button in the middle of the empty window. Type a name and press Enter.
   The project opens with **Scene 1** and an empty first step. To add a scene, choose **Add scene** under the project in the sidebar.
2. Draw the first step with Excalidraw's tools at the top of the canvas.
3. Add the next step with **+** at the end of the step strip under the canvas. The new step starts as a copy of the last one, so you only draw what changes. Drag a card in the strip to reorder it. Each card also has **Duplicate step** and **Delete step**.
4. Optional: choose where the presentation looks on each step. Choose **Frame** under **Present**, then drag over the canvas, or press Enter to use what you see. On later steps, **Keep previous step's framing** keeps the camera still.
5. Optional: switch to the **Studio** view, at the top right, to see all the steps of the project as cards. Click a card's title to name the step, and click a card to open it. **Diagram** goes back to the canvas. The shortcuts are ⌘⌥1 and ⌘⌥2 on macOS, and Ctrl+Alt+1 and Ctrl+Alt+2 on Windows.
6. Choose **Present**. Paso goes full screen and presents the project from the step you have open, one scene after another.
   - → or Page Down: next step. ← or Page Up: previous step. Home and End: first and last of the scene.
   - After a scene's last step, the same keys, or the button with the next scene's name, go on to the next scene. Before the first step, they go back to the previous one.
   - Hold the mouse button to use a laser pointer. + and − zoom, and 0 resets.
   - Esc, or **Exit**, ends the presentation.
7. Optional: choose **Export…** while presenting to save the scene on screen as PowerPoint or PDF, with one slide or page per step.

A **diagram** (**New diagram**, the pencil button next to **New project**) is a single drawing outside any project, for a quick sketch.

Paso saves as you go. There is no Save button.

## Where your data lives

Each project is a folder of readable JSON files: `project.json`, then `scenes/<scene>/scene.json`, with one `steps/<step>.json` file per step. The format is described in [docs/data-format.md](docs/data-format.md). To back up your projects, copy the folder.

| Platform | Projects folder |
| --- | --- |
| macOS | `~/Library/Application Support/Paso/projects` |
| Windows app | `%APPDATA%\Paso\projects`, usually `C:\Users\<you>\AppData\Roaming\Paso\projects` |
| Windows, from source (`pnpm dev`) | `%LOCALAPPDATA%\Paso\projects`, usually `C:\Users\<you>\AppData\Local\Paso\projects` |
| Linux, from source | `$XDG_DATA_HOME/paso/projects`, or `~/.local/share/paso/projects` |

In the desktop app, **Help › Open Data Folder** opens the `Paso` folder that contains `projects`.

Next to `projects`, Paso keeps its own records: the agents you added (`harnesses.json`), the agent conversations (`agent-sessions.json`), the restore points that **Undo run** uses (`runs`), the list of workspaces (`workspaces.json`) and the agent's empty working folder (`agent-workspace`).

**Workspaces.** The layers button at the bottom of the sidebar switches between workspaces. **New workspace…** adds any folder of yours as another place for projects. Projects in that workspace are saved in that folder. **Remove from list** forgets the workspace, but leaves the folder and its projects where they are.

**`PASO_DATA_DIR`.** Set this variable to an absolute path before starting Paso, and it uses that folder for projects, with its records next to it. The desktop app then also uses a separate profile next to it (`desktop-profile`), so it runs separately from your normal Paso.

## Development

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

The repository is a pnpm workspace:

- `packages/shared`: the data model and file format;
- `apps/server`: the local service, which reads and writes projects and runs agents;
- `apps/web`: the React interface;
- `apps/mcp`: the board tools for agents, over MCP;
- `apps/desktop`: the Electron app and its packaging;
- `apps/site`: [the website](https://nahuelcostac.github.io/paso/).

More documentation:

- [docs/data-format.md](docs/data-format.md): projects, scenes, steps and framing on disk;
- [docs/server-api.md](docs/server-api.md): the local service API, session token, agents and restore points;
- [docs/mcp.md](docs/mcp.md): the MCP server and its board tools;
- [docs/desktop.md](docs/desktop.md): the desktop app, its security and packaging;
- [apps/site/README.md](apps/site/README.md): working on the website and publishing it.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Status: Paso is applying to SignPath Foundation. Releases up to v0.1.0 are unsigned, and the notes of each release say whether it is signed.

What is signed: `Paso.exe` and the installer, `Paso-Setup-<version>-x64.exe`. GitHub Actions builds both on GitHub-hosted runners from the tagged commit of this repository ([release workflow](.github/workflows/release.yml)), and SignPath signs them. The Electron libraries Paso ships are Electron's own files and stay as Electron publishes them. How it works: [docs/windows-signing.md](docs/windows-signing.md).

Team roles:

- Committers and reviewers: [nahuelcostac](https://github.com/nahuelcostac)
- Approvers: [nahuelcostac](https://github.com/nahuelcostac)

Changes from anyone else, including changes written by AI coding agents, arrive as pull requests, and a committer reviews each one before merging it. Every signing request is approved by hand in SignPath. Team members use multi-factor authentication for GitHub and SignPath.

### Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

Paso's local service listens only on the loopback address (127.0.0.1), and the app talks only to it. Paso sends no telemetry or crash reports and does not check for updates. Projects stay on your computer, in Paso's data folder or a folder you choose. A link opens in your web browser only when you click it. When you chat with an agent in Paso, Paso starts the coding agent you picked (Claude Code, Codex or Antigravity), which you installed and signed in to yourself. That program sends your messages, and the board content it reads through Paso's board tools, to its provider under that provider's terms. Paso stores no API keys.

## License

Paso is released under the [MIT License](LICENSE). Bundled fonts keep their own licenses: Inter, Excalifont and Liberation Sans are under the SIL Open Font License 1.1.
