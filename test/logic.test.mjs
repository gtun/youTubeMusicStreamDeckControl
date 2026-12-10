import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import {
	ArtCache,
	BAR_MAX,
	BridgeServer,
	diff,
	feedback,
	formatTime,
	marquee,
	MARQUEE_PAUSE_MS,
	MARQUEE_STEP_MS,
	SONG_BOX,
	ARTIST_BOX,
	shuffleIcon,
	repeatIcon,
	textWidth,
	originAllowed,
	PlayerHub,
	sanitizeState,
} from "../dist/lib.mjs";

function clock(start = 1000) {
	let t = start;
	const now = () => t;
	now.advance = (ms) => (t += ms);
	return now;
}

test("active player: the one that most recently started playing", () => {
	const now = clock();
	const hub = new PlayerHub(now);
	const sp = hub.add("spotify");
	const yt = hub.add("ytmusic");
	hub.update(sp.id, { isPlaying: true, title: "A" });
	now.advance(1000);
	hub.update(yt.id, { isPlaying: true, title: "B" });
	assert.equal(hub.active().source, "ytmusic");
	// Spotify keeps sending "still playing" updates; that must not steal focus back.
	now.advance(1000);
	hub.update(sp.id, { isPlaying: true });
	assert.equal(hub.active().source, "ytmusic");
	// Spotify is paused and resumed: now it's the most recent start.
	hub.update(sp.id, { isPlaying: false });
	now.advance(1000);
	hub.update(sp.id, { isPlaying: true });
	assert.equal(hub.active().source, "spotify");
});

test("active player: playing beats paused; pausing keeps the paused one shown", () => {
	const now = clock();
	const hub = new PlayerHub(now);
	const sp = hub.add("spotify");
	const yt = hub.add("ytmusic");
	hub.update(sp.id, { isPlaying: true });
	now.advance(1000);
	hub.update(yt.id, { isPlaying: true });
	now.advance(1000);
	hub.update(yt.id, { isPlaying: false });
	assert.equal(hub.active().source, "spotify", "something still playing wins over the just-paused one");
	now.advance(1000);
	hub.update(sp.id, { isPlaying: false });
	now.advance(1000);
	assert.equal(hub.active().source, "spotify", "with both paused, show the one last seen playing");
	hub.remove(sp.id);
	assert.equal(hub.active().source, "ytmusic");
	hub.remove(yt.id);
	assert.equal(hub.active(), undefined);
});

test("active player: never-played players fall back to the newest connection", () => {
	const now = clock();
	const hub = new PlayerHub(now);
	hub.add("spotify");
	now.advance(10);
	hub.add("ytmusic");
	assert.equal(hub.active().source, "ytmusic");
});

test("position advances while playing and stops at the end", () => {
	const now = clock();
	const hub = new PlayerHub(now);
	const p = hub.add("spotify");
	hub.update(p.id, { isPlaying: true, positionMs: 10_000, durationMs: 12_000 });
	now.advance(1500);
	assert.equal(hub.position(p), 11_500);
	now.advance(5000);
	assert.equal(hub.position(p), 12_000);
	hub.update(p.id, { isPlaying: false, positionMs: 5000 });
	now.advance(5000);
	assert.equal(hub.position(p), 5000);
});

test("sanitizeState keeps good fields and drops junk", () => {
	assert.deepEqual(sanitizeState({ title: "T", volume: 150.4, repeat: "sometimes", artUrl: "http://x/y.jpg", shuffle: null, isPlaying: "yes" }), {
		title: "T",
		volume: 100,
		shuffle: null,
	});
	assert.deepEqual(sanitizeState({ repeat: "one", artUrl: "https://i.scdn.co/image/abc", positionMs: -5 }), {
		repeat: "one",
		artUrl: "https://i.scdn.co/image/abc",
		positionMs: 0,
	});
	assert.deepEqual(sanitizeState(null), {});
});

test("formatTime", () => {
	assert.equal(formatTime(0), "0:00");
	assert.equal(formatTime(244_900), "4:04");
	assert.equal(formatTime(328_000), "5:28");
	assert.equal(formatTime(3_725_000), "1:02:05");
	assert.equal(formatTime(NaN), "0:00");
});

const state = (o = {}) => ({
	title: "I for You",
	artist: "LUNA SEA",
	artUrl: null,
	isPlaying: true,
	positionMs: 244_000,
	durationMs: 328_000,
	shuffle: true,
	repeat: "off",
	volume: 40,
	...o,
});

test("feedback: now playing, volume overlay, status overlay, nothing playing", () => {
	const fb = feedback({ player: { source: "spotify", state: state(), positionMs: 244_000, art: null } });
	assert.equal(fb.song, "I for You");
	assert.equal(fb.elapsed, "4:04");
	assert.equal(fb.duration, "5:28");
	assert.equal(fb.bar, Math.round((244 / 328) * BAR_MAX));

	const vol = feedback({ player: { source: "spotify", state: state(), positionMs: 0, art: null }, overlay: { kind: "volume", volume: 42 } });
	assert.equal(vol.elapsed, "Vol");
	assert.equal(vol.duration, "42%");
	assert.equal(vol.bar, 420);

	const st = feedback({ player: { source: "ytmusic", state: state(), positionMs: 0, art: null }, overlay: { kind: "status", text: "Starting mix…" } });
	assert.equal(st.artist.value, "Starting mix…");

	const none = feedback({});
	assert.equal(none.song, "Nothing playing");
	assert.equal(none.bar, 0);
});

test("diff sends only changed keys", () => {
	const a = feedback({ player: { source: "spotify", state: state(), positionMs: 1000, art: null } });
	const b = feedback({ player: { source: "spotify", state: state(), positionMs: 2000, art: null } });
	assert.deepEqual(Object.keys(diff(a, b)).sort(), ["bar", "elapsed"]);
	assert.deepEqual(diff(b, b), {});
});

/** Minimal strict XML check: Stream Deck silently drops invalid SVG (e.g. a duplicate attribute). */
function checkXml(xml) {
	const stack = [];
	const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
	let m;
	while ((m = re.exec(xml))) {
		const [, close, name, attrs, selfClose, text, stray] = m;
		if (stray) throw new Error(`malformed tag near: ${xml.slice(m.index, m.index + 40)}`);
		if (text !== undefined) continue;
		if (close) {
			const open = stack.pop();
			if (open !== name) throw new Error(`</${name}> closes <${open}>`);
			continue;
		}
		const names = [...attrs.matchAll(/([\w:-]+)=/g)].map((a) => a[1]);
		const dup = names.find((n, i) => names.indexOf(n) !== i);
		if (dup) throw new Error(`duplicate attribute "${dup}" on <${name}>`);
		if (!selfClose) stack.push(name);
	}
	if (stack.length) throw new Error(`unclosed <${stack.join("> <")}>`);
}

test("every SVG image is strict XML", () => {
	const seen = new Set();
	for (const source of ["spotify", "ytmusic"])
		for (const shuffle of [true, false, null])
			for (const repeat of ["off", "all", "one", null])
				for (const isPlaying of [true, false]) {
					const fb = feedback({ player: { source, state: state({ shuffle, repeat, isPlaying }), positionMs: 0, art: null } });
					for (const v of Object.values(fb)) if (typeof v === "string" && v.startsWith("data:image/svg+xml;base64,")) seen.add(v);
				}
	for (const v of Object.values(feedback({}))) if (typeof v === "string" && v.startsWith("data:image/svg+xml")) seen.add(v);
	assert.ok(seen.size >= 10);
	for (const uri of seen) checkXml(Buffer.from(uri.split(",")[1], "base64").toString());
});

test("layout keys match the feedback keys and stay inside 200×100", () => {
	const layout = JSON.parse(fs.readFileSync("com.gtun.nowplaying.sdPlugin/layouts/nowplaying.json", "utf8"));
	const keys = layout.items.map((i) => i.key).sort();
	assert.deepEqual(keys, Object.keys(feedback({})).sort());
	for (const { key, rect } of layout.items) {
		const [x, y, w, h] = rect;
		assert.ok(x >= 0 && y >= 0 && x + w <= 200 && y + h <= 100, `${key} out of bounds`);
	}
	// Items sharing a zOrder must not overlap.
	for (const a of layout.items)
		for (const b of layout.items) {
			if (a === b || (a.zOrder ?? 0) !== (b.zOrder ?? 0)) continue;
			const [ax, ay, aw, ah] = a.rect;
			const [bx, by, bw, bh] = b.rect;
			assert.ok(ax + aw <= bx || bx + bw <= ax || ay + ah <= by || by + bh <= ay, `${a.key} overlaps ${b.key}`);
		}
});

test("origin check: extension and Spotify allowed, other sites refused", () => {
	assert.ok(originAllowed(undefined));
	assert.ok(originAllowed("chrome-extension://abcdefghijklmnopabcdefghijklmnop"));
	assert.ok(originAllowed("https://xpui.app.spotify.com"));
	assert.ok(!originAllowed("https://evil.example"));
	assert.ok(!originAllowed("https://spotify.com.evil.example"));
	assert.ok(!originAllowed("null"));
});

test("art cache: loads allowed hosts as data URIs, refuses others", async () => {
	let loads = 0;
	const fakeFetch = async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
	const cache = new ArtCache(() => loads++, fakeFetch);
	assert.equal(cache.get("https://i.scdn.co/image/abc"), null);
	assert.equal(cache.get("https://evil.example/a.jpg"), null);
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(cache.get("https://i.scdn.co/image/abc"), "data:image/jpeg;base64,AQID");
	assert.equal(cache.get("https://evil.example/a.jpg"), null);
	assert.equal(loads, 2);
});

test("bridge server: hello, state, command round trip, disconnect", async () => {
	const hub = new PlayerHub();
	const server = new BridgeServer(hub);
	const port = await server.listen(0);
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const got = [];
	ws.onmessage = (e) => {
		const msg = JSON.parse(e.data);
		got.push(msg);
		ws.send(JSON.stringify({ type: "result", id: msg.id, ok: msg.command !== "radio", error: msg.command === "radio" ? "nope" : undefined }));
	};
	await new Promise((r) => (ws.onopen = r));
	ws.send(JSON.stringify({ type: "hello", source: "ytmusic", version: "t" }));
	ws.send(JSON.stringify({ type: "state", state: { title: "Song", isPlaying: true, volume: 30 } }));
	await new Promise((r) => setTimeout(r, 100));
	const p = hub.active();
	assert.equal(p.source, "ytmusic");
	assert.equal(p.state.title, "Song");
	assert.deepEqual(await server.send(p.id, { command: "setVolume", volume: 35 }), { ok: true, error: undefined });
	assert.deepEqual(await server.send(p.id, { command: "radio" }), { ok: false, error: "nope" });
	assert.deepEqual(got.map((m) => m.command), ["setVolume", "radio"]);
	assert.equal(got[0].volume, 35);
	ws.close();
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(hub.active(), undefined);
	assert.deepEqual(await server.send(p.id, { command: "playPause" }), { ok: false, error: "not connected" });
	await server.close();
});

test("marquee: short text stays put; long text pauses, scrolls one character at a time, and wraps", () => {
	assert.equal(marquee("I for You", SONG_BOX, 99_999), "I for You");
	const long = "Kick Back (TV Size Version) - Chainsaw Man Opening";
	assert.ok(textWidth(long, SONG_BOX.size, SONG_BOX.bold) > SONG_BOX.width);
	assert.ok(marquee(long, SONG_BOX, 0).startsWith("Kick Back"));
	assert.ok(marquee(long, SONG_BOX, MARQUEE_PAUSE_MS - 1).startsWith("Kick Back"), "holds still during the pause");
	assert.ok(marquee(long, SONG_BOX, MARQUEE_PAUSE_MS).startsWith("ick Back"));
	assert.ok(marquee(long, SONG_BOX, MARQUEE_PAUSE_MS + MARQUEE_STEP_MS).startsWith("ck Back"));
	// After a full pass it's back at the start, with the gap in between.
	const n = Array.from(long + "     ").length;
	const cycle = MARQUEE_PAUSE_MS + n * MARQUEE_STEP_MS;
	assert.ok(marquee(long, SONG_BOX, cycle + 10).startsWith("Kick Back"));
	assert.ok(marquee(long, SONG_BOX, MARQUEE_PAUSE_MS + (n - 6) * MARQUEE_STEP_MS).includes("     Kick"), "wraps around with a gap");
});

test("marquee: Japanese titles count as wide, and surrogate pairs aren't split", () => {
	// 9 CJK characters at 16px bold is ~155px, wider than the 136px box.
	assert.notEqual(marquee("残響散歌残響散歌残", SONG_BOX, MARQUEE_PAUSE_MS + 5 * MARQUEE_STEP_MS), "残響散歌残響散歌残");
	assert.equal(marquee("総天然色", SONG_BOX, 10_000), "総天然色");
	const emoji = "🎵".repeat(12);
	for (let t = 0; t < 10_000; t += MARQUEE_STEP_MS) assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(marquee(emoji, ARTIST_BOX, t)));
});

test("shuffle/repeat use each app's accent color when on, gray when off", () => {
	const svg = (uri) => Buffer.from(uri.split(",")[1], "base64").toString();
	assert.match(svg(shuffleIcon("spotify", true)), /#1ed760/);
	assert.match(svg(shuffleIcon("ytmusic", true)), /#ff0033/);
	assert.match(svg(repeatIcon("ytmusic", "all")), /#ff0033/);
	assert.match(svg(repeatIcon("ytmusic", "off")), /#b3b3b3/);
	assert.match(svg(shuffleIcon("ytmusic", false)), /#b3b3b3/);
});

test("bridge server: listenAny skips a taken port and can retry after failing", async () => {
	const holder = new BridgeServer(new PlayerHub());
	const taken = await holder.listen(0);
	const server = new BridgeServer(new PlayerHub());
	await assert.rejects(server.listenAny([taken]), /EADDRINUSE/);
	const port = await server.listenAny([taken, 0]);
	assert.notEqual(port, taken);
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
	ws.close();
	await server.close();
	await holder.close();
});
