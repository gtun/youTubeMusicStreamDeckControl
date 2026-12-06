# Now Playing Radio: Stream Deck + dial for Spotify and YouTube Music

One Stream Deck + dial that controls **whichever of Spotify or YouTube Music started playing most recently**:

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
                                                            ├─ ws://127.0.0.1:47911 ─ Stream Deck plugin ─ dial
YouTube Music ──(Chrome extension: bridges/chrome-extension)┘
```

Each app gets a small bridge that runs *inside* it, reports what's playing, and carries out commands. That's what makes song radio possible: Spotify's public Web API has no song radio, but inside the Spotify app the bridge can call the same internal endpoint the right-click menu uses (`inspiredby-mix/v2/seed_to_playlist`) with the app's own login. There's no Spotify developer app or OAuth. YouTube Music's Start mix is the `RDAMVM<videoId>` radio queue, opened by in-app navigation (falling back to loading the mix URL).

The plugin's server only listens on 127.0.0.1 and refuses browser connections from any site other than the extension and Spotify.

## Setup

Needs Node 20+ in WSL or Windows, Stream Deck 7.1+, a Stream Deck + (or + XL).

```bash
npm install
npm run install-windows     # build + copy the plugin into Stream Deck
npm run install-bridges     # copy the Chrome extension; install the Spicetify bridge if Spicetify exists
```

The first time, quit Stream Deck from its tray icon and reopen it so it finds the new plugin. Then drag **Now Playing Radio → Now Playing** onto a dial.

### YouTube Music (Chrome, tab or installed app)

1. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose `%LOCALAPPDATA%\NowPlayingRadio\chrome-extension` (the installer prints the path).
2. Reload YouTube Music. The installed-app window uses the same extension.

### Spotify (Spicetify)

Spicetify doesn't work with the **Microsoft Store** build of Spotify, so it must be the spotify.com build:

1. Uninstall Spotify from *Settings → Apps* (the Store version shows as "Spotify Music").
2. Install the full desktop version: <https://www.spotify.com/download/windows/>. If that link sends you to the Store, use the direct installer <https://download.scdn.co/SpotifySetup.exe>. Afterwards `%APPDATA%\Spotify\Spotify.exe` should exist.
3. Install Spicetify (PowerShell, **not** as admin): `iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex`
4. `npm run install-bridges` again. It copies `streamdeck-bridge.js`, enables it and runs `spicetify apply`.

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

`src/hub.ts` picks the active player, `src/server.ts` is the bridge WebSocket server, `src/render.ts` draws the touch strip (`layouts/nowplaying.json`), and `src/action.ts` handles the dial.

## Known limits

- Both bridges rely on app internals (Spotify's private radio endpoint and Spicetify's `Platform.PlayerAPI`, YouTube Music's player API and in-app navigation). An app update can break them; the dial then shows "Couldn't start radio/mix" and the Stream Deck alert.
- YouTube Music volume uses the app's own slider numbers (what YouTube Music shows), not the player's internal level.
- Casting YouTube Music works: play state, time and play/pause follow the speaker.
- Podcasts/episodes on Spotify have no song radio.
