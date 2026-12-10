# Installing Mindora (Desktop)

Mindora for Windows installs like any regular desktop app. You do **not** need to install Node.js, Docker, or anything else first, and there is no terminal, browser, or localhost address to deal with. This guide is for everyday users — no developer steps.

## Download and install

1. Download **Mindora-Setup.exe** (Windows 10/11, 64-bit).
2. Double-click it and follow the installer. Installation is per-user (no administrator password needed), and adds Mindora to the Start menu. During setup you may optionally create a desktop shortcut.
3. If Windows is missing the Microsoft Edge WebView2 runtime, the installer downloads Microsoft's small bootstrapper and installs it first — this is normal and only happens once.

## First launch

Launch **Mindora** from the Start menu or desktop shortcut. A normal application window opens (no browser). Mindora starts its built-in local backend automatically and opens your workspace — usually in about a second.

Your data lives on this computer, in:

```text
%LOCALAPPDATA%\com.mindora.desktop\        (shown as C:\Users\<you>\AppData\Local\com.mindora.desktop)
├── database\mindora.sqlite   ← your workspace
├── attachments\
├── backups\
└── logs\
```

To open this folder from inside Mindora, use **Settings → Open data folder** (or the **Mindora** menu → *Open Data Folder…*).

## Coming from the browser version?

The desktop app does not share your browser's storage, and your existing data is **never overwritten automatically**. Pick the method that matches what you have:

- **Have a Mindora backup (.json) from the browser app?** In the desktop app, open **Vault & backup → Restore complete backup** and choose the file. Your pages, databases, canvases, conversations, and attachments come across; IDs are remapped safely if needed.
- **Have the old development database (`mindora.sqlite`)?** In Settings, choose **Import existing database…** and pick the file. Mindora first backs up its current (empty) database, copies your file in, and restarts — your original file is left exactly where it is.
- **Only have browser localStorage (very old installs)?** Open the browser version once, export a complete backup from **Vault & backup**, then restore it in the desktop app as above.

## Backing up

Use **Vault & backup → Export complete backup** regularly. The file is checksummed and contains everything (pages, revisions, tags, links, databases, views, conversations, attachments). Keep copies somewhere you trust (another drive or cloud folder of your choice). You can also simply copy the whole `com.mindora.desktop` folder shown above while Mindora is closed.

## Updating

Download the newer `Mindora-Setup.exe` and run it over your installation. Your database, attachments, and settings are **not** touched by the installer — only the program files are replaced. Mindora's internal data migrations run automatically and safely on the next launch.

## Optional: AI providers

Mindora works fully without AI. If you want it:

- **Ollama (local):** install Ollama yourself, pull a model, and Mindora will use `http://127.0.0.1:11434` by default — you can change the address in Settings. No models are included in the Mindora installer.
- **Cloud providers (OpenAI, Anthropic, Gemini, OpenRouter):** paste the provider's API key in Settings. Keys are kept only in memory for that run (never saved into your workspace or backups) and are sent only to the provider you choose.

## Optional: connecting MCP clients (Claude Desktop, Cursor, …)

Mindora includes a built-in MCP server so external AI tools can search and edit your workspace through the same database. In **Settings → Copy MCP config**, then paste the result into your MCP client's configuration. No separate Node.js installation is needed — the config points at the copy of Node bundled inside Mindora.

## Uninstalling safely

Running the uninstaller removes only the program files. **Your data folder is deliberately left in place**, so reinstalling Mindora later brings your workspace back. To remove everything permanently:

1. Uninstall Mindora (Settings → Apps, or `uninstall.exe` in `C:\Users\<you>\AppData\Local\Mindora`).
2. Delete the folder `C:\Users\<you>\AppData\Local\com.mindora.desktop`.

Make a backup first if there is anything you might want again.

## macOS and Linux

- **macOS:** download the DMG for your chip (Apple Silicon or Intel), open it, and drag Mindora to Applications. Builds are not yet notarized, so on first launch macOS may ask you to confirm via right-click → Open.
- **Linux:** use the `.deb` package (Debian/Ubuntu) or the AppImage. WebKitGTK (`libwebkit2gtk-4.1`) and GTK 3 must be installed; the packages declare these dependencies.

## If something goes wrong

- **The window opens but shows a “backend stopped” banner:** click **Restart backend**, or reopen Mindora. If it persists, check `logs\backend.log` in the data folder above.
- **You launched Mindora twice:** by design, the second launch just focuses the existing window.
- **Still stuck:** export a backup if you can open the app, then reinstall over the top — reinstalling never deletes your data folder.
