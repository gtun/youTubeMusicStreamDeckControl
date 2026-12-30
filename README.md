# Now Playing Radio: Stream Deck + dial for Spotify and YouTube Music

One Stream Deck + dial that controls **whichever of Spotify or YouTube Music started playing most recently**:

> **Unofficial, and use at your own risk.**
>
> - **Not affiliated** with, endorsed by or supported by Spotify, Google/YouTube or Elgato. "Spotify", "YouTube Music" and "Stream Deck" are their owners' trademarks.
> - **Relies on app internals.** The Spotify side runs inside the Spotify desktop app through [Spicetify](https://spicetify.app), which modifies the app and uses its private APIs. The YouTube Music side drives the web app's own controls. Either can break after an app update, and Spotify's terms may not allow modified clients, so check them yourself.
> - **Written with AI.** This project was coded with [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant. It was reviewed and tested on one Windows 11 PC, not audited.

| | |
|---|---|
| Touch screen | album art (with a small Spotify / YT Music badge), **title**, artist, elapsed time, shuffle, play/pause, repeat, track length, progress bar. Shuffle and repeat are gray when off and the app's color when on (Spotify green, YouTube Music red). Titles and artists too long to fit scroll slowly. |
| Press dial / tap screen | play / pause |
| Turn dial | volume (shows `Vol 64%` on the bar for a moment) |
| **Hold** dial / screen | Spotify: **Go to song radio** and play it from the first track. YouTube Music: **Start mix** for the current song |

Which app is shown: anything playing beats anything paused; between two playing apps, the one that started most recently wins; when both are paused, it stays on the one that was playing last.

## How it works

```
Spotify desktop ──(Spicetify extension: bridges/spicetify)──┐
                                                            ├─ ws://127.0.0.1:<port> ─ Stream Deck plugin ─ dial
YouTube Music ──(Chrome extension: bridges/chrome-extension)┘
```

Each app gets a small bridge that runs *inside* it, reports what's playing, and carries out commands. That's what makes song radio possible: Spotify's public Web API has no song radio, but inside the Spotify app the bridge can call the same internal endpoint the right-click menu uses (`inspiredby-mix/v2/seed_to_playlist`) with the app's own login. There's no Spotify developer app or OAuth. For YouTube Music's Start mix, the bridge presses the real **Start mix** item in the song's ⋮ menu (found by its `RDAMVM<videoId>` mix link, so any UI language works), and falls back to loading the mix URL if the menu isn't there.

The plugin's server only listens on 127.0.0.1 and refuses browser connections from any site other than the extension and Spotify. It uses the first free port of **47911, 37911, 27911, 17911**, and the bridges try each in turn. There are several because another program can hold one. In particular, WSL's mirrored networking reserves a block of about 4096 ports that moves each time WSL starts, and Windows apps can't use it. If none is free, the plugin logs an error and keeps retrying every 5 seconds.

## Install from a release (no build tools)

Needs Windows 10/11, Stream Deck 7.1+ and a Stream Deck + (or + XL). Download these from the [latest release](https://github.com/gtun/youTubeMusicStreamDeckControl/releases/latest):

| File | What it is |
|---|---|
| `com.gtun.nowplaying.streamDeckPlugin` | the Stream Deck plugin |
| `youtube-music-bridge-extension.zip` | the YouTube Music bridge (Chrome/Edge extension) |
| `streamdeck-bridge.js` | the Spotify bridge (Spicetify extension) |

1. **Plugin:** double-click `com.gtun.nowplaying.streamDeckPlugin`. Then drag **Now Playing Radio → Now Playing** onto a dial.
2. **YouTube Music:** unzip `youtube-music-bridge-extension.zip` into a folder you'll keep (Chrome loads it from there), for example `Documents\NowPlayingRadio\chrome-extension`. Then in `chrome://extensions` (or `edge://extensions`): turn on **Developer mode** → **Load unpacked** → pick that folder. Reload YouTube Music.
3. **Spotify:** set up the spotify.com version of Spotify and Spicetify as in [Spotify (Spicetify)](#spotify-spicetify) steps 1–3, then in PowerShell, from the folder you downloaded `streamdeck-bridge.js` to:
   ```powershell
   Copy-Item streamdeck-bridge.js "$(spicetify path userdata)\Extensions\"
   spicetify config extensions streamdeck-bridge.js
   spicetify apply
   ```
   `spicetify apply` restarts Spotify.

You can set up just one of the two apps. To update later, install the new plugin file the same way; for the extension, replace the folder's contents and click the reload arrow on its card; for Spotify, copy the new `streamdeck-bridge.js` and run `spicetify apply`.

## Build from source

Needs:

- **Windows 10/11** (the install scripts are Windows-only; they run from Windows or WSL). The plugin itself may work on macOS but hasn't been tested there.
- **Stream Deck 7.1+** and a **Stream Deck +** (or + XL): the action uses the dial and touch strip.
- **Node.js 20+** and **git**, to build from source.
- **Chrome or Edge** for YouTube Music, and the **Spotify desktop app** (spotify.com version) for Spotify. You can set up either one alone.

```bash
git clone https://github.com/gtun/youTubeMusicStreamDeckControl.git
cd youTubeMusicStreamDeckControl
npm install
npm run install-windows     # build + copy the plugin into Stream Deck
npm run install-bridges     # copy the Chrome extension; install the Spicetify bridge if Spicetify exists
```

The first time, quit Stream Deck from its tray icon and reopen it so it finds the new plugin. Then drag **Now Playing Radio → Now Playing** onto a dial.

### YouTube Music (Chrome or Edge, tab or installed app)

1. `chrome://extensions` (or `edge://extensions`) → turn on **Developer mode** → **Load unpacked** → choose `%LOCALAPPDATA%\NowPlayingRadio\chrome-extension` (the installer prints the path).
2. Reload YouTube Music. An installed YouTube Music app window uses the same extension.

After updating (`npm run install-bridges`), click the reload arrow on the extension's card. Open YouTube Music windows pick up the new version by themselves; no page reload needed.

Casting YouTube Music to a Google Cast speaker works: the dial follows the speaker's play state and time.

While casting, the extension also keeps the Windows media card (Win+A) and the keyboard's media keys working. Without it, Chrome drops both on the first track skip, because YouTube Music unloads its local player and Chrome has nothing left to attach them to. The extension plays one second of pure silence, then pauses it, to give Chrome something to hold on to; it's removed when casting ends. If Spotify is playing on the PC, it keeps the media keys.

### Spotify (Spicetify)

Spicetify doesn't work with the **Microsoft Store** build of Spotify, so it must be the spotify.com build:

1. Uninstall Spotify from *Settings → Apps* (the Store version shows as "Spotify Music").
2. Install the full desktop version: <https://www.spotify.com/download/windows/>. If that link sends you to the Store, use the direct installer <https://download.scdn.co/SpotifySetup.exe>. Afterwards `%APPDATA%\Spotify\Spotify.exe` should exist.
3. Install Spicetify (PowerShell, **not** as admin): `iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex`
4. From source: `npm run install-bridges` again. (From a release: see step 3 of [Install from a release](#install-from-a-release-no-build-tools).) It copies `streamdeck-bridge.js`, enables it and runs `spicetify apply` (which restarts Spotify). Later runs only re-apply when the bridge changed.

After some Spotify updates you'll need `spicetify backup apply` (or `spicetify restore backup apply`) to re-apply.

### Check it

Open the dial's settings in Stream Deck: **Connected** lists each bridge live. Plugin logs are in `%APPDATA%\Elgato\StreamDeck\Plugins\com.gtun.nowplaying.sdPlugin\logs`. The Spotify bridge logs to Spotify's DevTools (`spicetify enable-devtools`), and the YouTube Music side logs to the extension's service worker console.

## Settings (per dial)

- **Volume step**: % per dial click (default 2).
- **Hold for radio**: how long a dial press counts as a hold (default 600 ms). Touch-and-hold uses Stream Deck's own long-touch.

## Development

```bash
npm run typecheck && npm test && npm run validate
npm run icons    # re-render PNG icons (needs Chrome + ImageMagick)
node scripts/cli.mjs status                    # what each bridge reports (raw too), and which one the dial shows
node scripts/cli.mjs playPause|radio [--player <id>]
node scripts/cli.mjs volume 30 [--player <id>]
```

The CLI talks to the running plugin like the dial does. Without `--player` it targets whichever app the dial is showing. It only works from local programs; web pages are refused.

`scripts/media-session-log.js` helps when the media card or media keys misbehave: paste it into the DevTools console of YouTube Music, reproduce the problem, then run `ytmLog.save()` to download a log of the player, the media session and each media key press.

`src/hub.ts` picks the active player, `src/server.ts` is the bridge WebSocket server, `src/render.ts` draws the touch strip (`layouts/nowplaying.json`), and `src/action.ts` handles the dial.

## Known limits

- Both bridges rely on app internals (Spotify's private radio endpoint and Spicetify's `Platform.PlayerAPI`, YouTube Music's player API and in-app navigation). An app update can break them; the dial then shows "Couldn't start radio/mix" and the Stream Deck alert.
- YouTube Music volume uses the app's own slider numbers (what YouTube Music shows), not the player's internal level.
- While casting YouTube Music, the Windows media card always shows the play icon, even when the speaker is playing. Its button still plays and pauses the speaker.
- Podcasts/episodes on Spotify have no song radio.

## License

MIT. See [LICENSE](LICENSE).
