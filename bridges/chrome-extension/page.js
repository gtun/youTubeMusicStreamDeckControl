// Runs in YouTube Music's own JavaScript world, so it can use the player API (#movie_player).
// Reports what's playing to content.js, and carries out commands from the Stream Deck.
(() => {
	// When the extension reloads it injects a fresh copy; retire the old one so commands run once.
	window.__ytmsdBridge?.stop?.();

	const REPEAT = { NONE: "off", ALL: "all", ONE: "one" };
	const player = () => document.getElementById("movie_player");
	const video = () => /** @type {HTMLVideoElement | null} */ (document.querySelector("video"));
	const post = (msg) => window.postMessage({ ...msg, __ytmsd: "up" }, location.origin);

	function videoId() {
		return player()?.getVideoData?.()?.video_id || new URLSearchParams(location.search).get("v") || "";
	}

	/** Smallest artwork that's still ≥ 96px, else the biggest there is. */
	function artUrl(md) {
		const art = [...(md?.artwork ?? [])].map((a) => ({ src: a.src, w: parseInt(a.sizes, 10) || 0 })).sort((a, b) => a.w - b.w);
		const pick = art.find((a) => a.w >= 96) ?? art[art.length - 1];
		return pick?.src?.startsWith("https://") ? pick.src : null;
	}

	function repeatMode() {
		const bar = document.querySelector("ytmusic-player-bar");
		// The app keeps it in its store; fall back to the repeat button's label (English UI).
		const fromStore = document.querySelector("ytmusic-app")?.store?.getState?.()?.queue?.repeatMode ?? bar?.repeatMode_ ?? bar?.repeatMode;
		if (REPEAT[fromStore]) return REPEAT[fromStore];
		const label = (bar?.querySelector(".repeat")?.getAttribute("title") || bar?.querySelector(".repeat")?.getAttribute("aria-label") || "").toLowerCase();
		if (label.includes("one")) return "one";
		if (label.includes("all")) return "all";
		if (label.includes("off")) return "off";
		return null;
	}

	function snapshot() {
		const p = player();
		const v = video();
		const md = navigator.mediaSession?.metadata;
		const data = p?.getVideoData?.() ?? {};
		const durS = p?.getDuration?.() || v?.duration || 0;
		const hasTrack = !!(md?.title || data.title);
		return {
			title: md?.title || data.title || "",
			artist: md?.artist || data.author || "",
			artUrl: artUrl(md),
			isPlaying: hasTrack && !!v && !v.paused && !v.ended,
			// The player API's clock is per song. The <video> element's isn't: YouTube Music plays song
			// after song through one continuous stream, so its currentTime keeps counting across tracks.
			positionMs: Math.round((p?.getCurrentTime?.() ?? v?.currentTime ?? 0) * 1000),
			durationMs: Number.isFinite(durS) ? Math.round(durS * 1000) : 0,
			shuffle: null, // YouTube Music's shuffle is a one-off queue shuffle, not an on/off mode
			repeat: repeatMode(),
			volume: p?.isMuted?.() ? 0 : (p?.getVolume?.() ?? (v ? Math.round(v.volume * 100) : null)),
		};
	}

	const push = () => post({ type: "state", state: snapshot() });

	const queueSignature = () =>
		[...document.querySelectorAll("ytmusic-player-queue-item")]
			.slice(0, 8)
			.map((el) => el.data?.videoId ?? "")
			.join(",");

	/**
	 * A full mouse press. YouTube Music's menu items react to Polymer "tap" gestures, which a bare
	 * element.click() doesn't always produce; then the browser follows the item's link instead,
	 * reloading the whole page.
	 */
	function press(el) {
		const r = el.getBoundingClientRect();
		const o = { bubbles: true, composed: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, view: window };
		el.dispatchEvent(new PointerEvent("pointerdown", { ...o, buttons: 1, pointerType: "mouse", isPrimary: true }));
		el.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
		el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0, pointerType: "mouse", isPrimary: true }));
		el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
		el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0, detail: 1 }));
	}

	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	async function waitFor(test, ms) {
		for (let t = 0; t < ms; t += 100) {
			if (test()) return true;
			await sleep(100);
		}
		return test();
	}

	/** Same as the song's ⋮ menu → "Start mix": a radio queue seeded by the current song. */
	async function startMix() {
		const id = videoId();
		if (!id) throw new Error("nothing playing");
		const list = "RDAMVM" + id;
		const onMix = () => new URLSearchParams(location.search).get("list") === list;
		// Click the real "Start mix" item in the player bar's ⋮ menu (found by its RDAMVM endpoint, not
		// its label, so any UI language works). No page reload; takes ~0.3 s.
		const menuButton = document.querySelector("ytmusic-player-bar ytmusic-menu-renderer button");
		if (menuButton) {
			menuButton.click();
			let item = null;
			await waitFor(() => {
				item = [...document.querySelectorAll("ytmusic-menu-popup-renderer ytmusic-menu-navigation-item-renderer")].find((el) =>
					el.data?.navigationEndpoint?.watchEndpoint?.playlistId?.startsWith("RDAMVM") && el.getBoundingClientRect().height > 0,
				);
				return !!item;
			}, 2000);
			if (item) {
				// When a mix is started from inside another mix, YouTube Music replaces the queue but
				// leaves the URL's list= (and the player's playlist id) alone, so watch the queue instead.
				const before = queueSignature();
				press(item.querySelector("yt-formatted-string") ?? item);
				await waitFor(() => onMix() || queueSignature() !== before, 3000);
				// Start the mix from the top: YouTube Music keeps the current song's position, Spotify doesn't.
				if (videoId() === id) player()?.seekTo?.(0, true);
				if (video()?.paused) player()?.playVideo?.();
				return;
			}
			document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); // close the menu
		}
		// Fallback: load the mix URL directly (reloads the page; this bridge reconnects afterwards).
		setTimeout(() => location.assign(`/watch?v=${encodeURIComponent(id)}&list=${encodeURIComponent(list)}`), 100);
	}

	async function run(msg) {
		const p = player();
		switch (msg.command) {
			case "playPause": {
				const v = video();
				if (!p || !v) throw new Error("player not ready");
				if (v.paused) p.playVideo();
				else p.pauseVideo();
				return;
			}
			case "setVolume": {
				if (!p) throw new Error("player not ready");
				const vol = Math.round(Math.min(100, Math.max(0, Number(msg.volume))));
				p.setVolume(vol);
				if (vol > 0 && p.isMuted?.()) p.unMute();
				// Keep YouTube Music's own volume slider in step.
				const slider = document.querySelector("ytmusic-player-bar #volume-slider");
				if (slider) slider.value = vol;
				return;
			}
			case "radio":
				await startMix();
				return;
			default:
				throw new Error(`unknown command ${msg.command}`);
		}
	}

	const onMessage = async (e) => {
		if (e.source !== window || e.data?.__ytmsd !== "down" || e.data.type !== "command") return;
		const msg = e.data;
		try {
			await run(msg);
			post({ type: "result", id: msg.id, ok: true });
		} catch (err) {
			post({ type: "result", id: msg.id, ok: false, error: String(err?.message ?? err) });
		}
		setTimeout(push, 150);
	};
	const onMedia = (e) => e.target instanceof HTMLMediaElement && setTimeout(push, 50);
	const MEDIA_EVENTS = ["play", "pause", "seeked", "volumechange", "loadedmetadata", "ended"];

	window.addEventListener("message", onMessage);
	// Push on changes, and every second so the plugin's clock stays honest.
	for (const ev of MEDIA_EVENTS) document.addEventListener(ev, onMedia, true);
	const timer = setInterval(push, 1000);
	push();

	window.__ytmsdBridge = {
		stop() {
			window.removeEventListener("message", onMessage);
			for (const ev of MEDIA_EVENTS) document.removeEventListener(ev, onMedia, true);
			clearInterval(timer);
		},
	};
})();
