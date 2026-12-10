// @ts-check
// NAME: Stream Deck Bridge
// AUTHOR: gtun
// DESCRIPTION: Connects Spotify to the "Now Playing Radio" Stream Deck plugin (ws://127.0.0.1, port 47911
//              or a fallback):
//              reports what's playing, and takes play/pause, volume and "Go to song radio" commands.

(function streamDeckBridge() {
	const S = /** @type {any} */ (window).Spicetify;
	if (!S?.Player?.addEventListener || !S?.CosmosAsync || !S?.Platform?.PlayerAPI) {
		setTimeout(streamDeckBridge, 300);
		return;
	}

	const VERSION = "1.1.0";
	// The plugin listens on the first free one of these (same list as PORTS in src/server.ts).
	const PORTS = [47911, 37911, 27911, 17911];
	let portIdx = 0; // the port to try next; stays on the one that last worked
	let tried = 0; // failed ports in a row; a full round of them waits retryMs
	const REPEAT = ["off", "all", "one"];
	/** @type {WebSocket | null} */
	let ws = null;
	let retryMs = 1000;

	const item = () => S.Player.data?.item ?? S.Player.data?.track ?? null;

	/** "spotify:image:abc" → "https://i.scdn.co/image/abc" */
	function imageUrl(/** @type {string | undefined} */ uri) {
		if (!uri) return null;
		if (uri.startsWith("https://")) return uri;
		const m = /^spotify:image:([0-9a-f]+)$/i.exec(uri);
		return m ? `https://i.scdn.co/image/${m[1]}` : null;
	}

	function snapshot() {
		const it = item();
		const md = it?.metadata ?? {};
		const artists = Array.isArray(it?.artists) && it.artists.length ? it.artists.map((/** @type {any} */ a) => a.name).join(", ") : md.artist_name ?? "";
		let volume = null;
		try {
			volume = Math.round(S.Player.getVolume() * 100);
		} catch {}
		return {
			title: it ? (it.name ?? md.title ?? "") : "",
			artist: artists || md.show_name || "",
			// ~300px is plenty for a 46px tile; fall back to whatever exists.
			artUrl: imageUrl(md.image_url ?? md.image_large_url ?? md.image_small_url ?? it?.images?.[0]?.url),
			isPlaying: !!it && S.Player.isPlaying(),
			positionMs: S.Player.getProgress() || 0,
			durationMs: S.Player.getDuration() || 0,
			shuffle: !!S.Player.getShuffle(),
			repeat: REPEAT[S.Player.getRepeat()] ?? "off",
			volume,
		};
	}

	function push() {
		if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "state", state: snapshot() }));
	}

	/** The same thing as right-click → "Go to song radio", then play it from its first track. */
	async function startRadio() {
		const uri = item()?.uri;
		if (!uri || !/^spotify:track:[0-9A-Za-z]{22}$/.test(uri)) throw new Error(`no song radio for ${uri ?? "nothing"}`);
		const res = await S.CosmosAsync.get(`https://spclient.wg.spotify.com/inspiredby-mix/v2/seed_to_playlist/${uri}?response-format=json`);
		const radio = res?.mediaItems?.[0]?.uri;
		if (!radio) throw new Error("Spotify returned no radio playlist");
		try {
			// skipTo index 0: start at the top of the radio even if shuffle is on.
			await S.Platform.PlayerAPI.play({ uri: radio }, {}, { skipTo: { index: 0 } });
		} catch (e) {
			console.warn("[streamdeck-bridge] play with skipTo failed, retrying plain", e);
			await S.Player.playUri(radio);
		}
		return radio;
	}

	async function run(/** @type {any} */ msg) {
		switch (msg.command) {
			case "playPause":
				S.Player.togglePlay();
				return;
			case "setVolume":
				S.Player.setVolume(Math.min(100, Math.max(0, Number(msg.volume))) / 100);
				return;
			case "radio":
				await startRadio();
				return;
			default:
				throw new Error(`unknown command ${msg.command}`);
		}
	}

	function connect() {
		let sock;
		try {
			sock = new WebSocket(`ws://127.0.0.1:${PORTS[portIdx]}`);
		} catch {
			setTimeout(connect, retryMs);
			return;
		}
		ws = sock;
		let opened = false;
		sock.onopen = () => {
			opened = true;
			tried = 0;
			retryMs = 1000;
			sock.send(JSON.stringify({ type: "hello", source: "spotify", version: VERSION }));
			push();
		};
		sock.onmessage = async (e) => {
			let msg;
			try {
				msg = JSON.parse(e.data);
			} catch {
				return;
			}
			if (msg?.type !== "command") return;
			try {
				await run(msg);
				sock.send(JSON.stringify({ type: "result", id: msg.id, ok: true }));
			} catch (err) {
				console.warn("[streamdeck-bridge]", msg.command, err);
				sock.send(JSON.stringify({ type: "result", id: msg.id, ok: false, error: String(/** @type {any} */ (err)?.message ?? err) }));
			}
			setTimeout(push, 150);
		};
		sock.onclose = () => {
			if (ws === sock) ws = null;
			if (opened) {
				// Lost the plugin (e.g. it restarted): try the same port again first.
				setTimeout(connect, retryMs);
				return;
			}
			// Nothing on this port: try the next one right away, and wait only after a full round.
			portIdx = (portIdx + 1) % PORTS.length;
			if (++tried < PORTS.length) return void setTimeout(connect, 0);
			tried = 0;
			setTimeout(connect, retryMs);
			retryMs = Math.min(retryMs * 2, 10000);
		};
		sock.onerror = () => {}; // onclose follows and schedules the retry
	}

	S.Player.addEventListener("songchange", () => setTimeout(push, 50));
	S.Player.addEventListener("onplaypause", () => setTimeout(push, 50));
	setInterval(push, 1000);
	connect();
})();
