# Duo Hub Mac helper

A background macOS app that syncs Apple Reminders with Duo Hub and uploads a read-only snapshot of today's and tomorrow's calendar events.

## Configure

1. Set the hub URL with the `DUO_HUB_URL` environment variable, or create `~/.config/duo-hub/config.json`:

   ```json
   { "baseURL": "https://your-pages-project.pages.dev" }
   ```

2. Store the Mac helper service-token credentials outside this repository at `~/.config/duo-hub/box-sync-credentials.json`. The helper reads that file at runtime and does not log it.

3. Build `main.swift` with the Swift compiler and place the binary at `$HOME/Applications/DuoHubSync.app/Contents/MacOS/duo-hub-sync`, using `Info.plist` as the bundle property list.

4. Copy `com.grokbot.duo-hub-sync.plist` to `~/Library/LaunchAgents/` after replacing `$HOME` with your home directory if your launchd version does not expand it. The sample runs every 15 minutes.

The launch agent paths use `$HOME` so the file does not contain a personal username.
