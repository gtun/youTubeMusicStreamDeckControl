// Diagnostic, not part of the extension. Paste into the DevTools console of YouTube Music to log what
// happens to its local media elements and navigator.mediaSession around a track skip while casting.
//   ytmLog.mark("card gone")   add a note at this moment
//   ytmLog.save()              download the log as a text file
//   ytmLog.stop()              stop logging and undo the hooks
(() => {
	window.ytmLog?.stop();
	const lines = [];
	const undo = [];
	const seen = new Map(); // media element -> { id, last }
	const READY = ["NOTHING", "METADATA", "CURRENT", "FUTURE", "ENOUGH"];
	const NETWORK = ["EMPTY", "IDLE", "LOADING", "NO_SOURCE"];

	function log(what, detail = "") {
		const line = `${new Date().toISOString().slice(11, 23)}  ${what}${detail ? "  " + detail : ""}`;
		lines.push(line);
		console.log("[ytmLog]", line);
	}

	const shortSrc = (s) => (s ? s.split("?")[0].slice(0, 80) : "(none)");
	const stateOf = (el) =>
		[
			`src=${shortSrc(el.currentSrc)}`,
			`attr=${el.hasAttribute("src") ? "yes" : "no"}`,
			`ready=${READY[el.readyState]}`,
			`net=${NETWORK[el.networkState]}`,
			el.paused ? "paused" : "playing",
			`muted=${el.muted}`,
			`vol=${el.volume.toFixed(2)}`,
			`dur=${Number.isFinite(el.duration) ? el.duration.toFixed(0) : el.duration}`,
			`inPage=${el.isConnected}`,
			el.error ? `error=${el.error.code}` : "",
		].filter(Boolean).join(" ");

	const EVENTS = ["loadstart", "loadedmetadata", "canplay", "play", "playing", "pause", "waiting", "stalled", "suspend", "abort", "emptied", "ended", "error"];

	function track(el) {
		if (seen.has(el)) return seen.get(el);
		const info = { id: `${el.tagName.toLowerCase()}#${seen.size + 1}`, last: "" };
		seen.set(el, info);
		const on = (e) => log(`${info.id} event ${e.type}`, stateOf(el));
		for (const ev of EVENTS) el.addEventListener(ev, on);
		undo.push(() => EVENTS.forEach((ev) => el.removeEventListener(ev, on)));
		info.last = stateOf(el);
		log(`${info.id} found`, info.last);
		return info;
	}

	function hookMethod(proto, name, before) {
		const original = proto[name];
		proto[name] = function (...args) {
			if (this instanceof proto.constructor) before(this, args);
			return original.apply(this, args);
		};
		undo.push(() => (proto[name] = original));
	}

	function hookSetter(proto, name, before) {
		const d = Object.getOwnPropertyDescriptor(proto, name);
		if (!d?.set) return;
		Object.defineProperty(proto, name, { ...d, set(v) { before(this, v); d.set.call(this, v); } });
		undo.push(() => Object.defineProperty(proto, name, d));
	}

	const M = HTMLMediaElement.prototype;
	for (const name of ["play", "pause", "load"]) hookMethod(M, name, (el) => log(`${track(el).id} call ${name}()`));
	hookSetter(M, "src", (el, v) => log(`${track(el).id} set src`, shortSrc(String(v))));
	hookSetter(M, "srcObject", (el, v) => log(`${track(el).id} set srcObject`, String(v)));

	const S = MediaSession.prototype;
	hookSetter(S, "metadata", (_, v) => log("mediaSession set metadata", v ? `"${v.title}" / "${v.artist}"` : "null"));
	hookSetter(S, "playbackState", (_, v) => log("mediaSession set playbackState", v));
	hookMethod(S, "setActionHandler", (_, args) => {
		const [action, fn] = args;
		log("mediaSession setActionHandler", `${action} ${fn ? "on" : "OFF"}`);
		// Also log when a media key or the Win+A card uses it.
		if (fn) args[1] = (d) => (log(`>>> media key/card: ${action}`), fn(d));
	});

	// "by script" = pressed by the extension; "by mouse" = a real click.
	const onClick = (e) => {
		if (e.composedPath().some((n) => n.id === "play-pause-button")) log("play/pause button clicked", e.isTrusted ? "by mouse" : "by script");
	};
	window.addEventListener("click", onClick, true);
	undo.push(() => window.removeEventListener("click", onClick, true));

	// Polling catches what events and hooks miss: swapped elements, a removed src, cast changes.
	let lastPage = "";
	function poll() {
		document.querySelectorAll("video, audio").forEach(track);
		for (const [el, info] of seen) {
			const now = stateOf(el);
			if (now !== info.last) log(`${info.id} state`, now);
			info.last = now;
		}
		const bar = document.querySelector("ytmusic-player-bar");
		const session = navigator.mediaSession;
		const page = [
			`cast=${bar?.castConnectionState}`,
			`barPlaying=${bar?.playing}`,
			`session="${session.metadata?.title ?? "(no metadata)"}"`,
			`playbackState=${session.playbackState}`,
			`tab=${document.visibilityState}`,
		].join(" ");
		if (page !== lastPage) log("page", page);
		lastPage = page;
	}

	const timer = setInterval(poll, 250);
	window.ytmLog = {
		lines,
		mark: (note = "") => log(`===== MARK ${note} =====`),
		save() {
			const a = document.createElement("a");
			a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/plain" }));
			a.download = "ytm-media-session-log.txt";
			a.click();
		},
		stop() {
			clearInterval(timer);
			undo.reverse().forEach((f) => f());
			delete window.ytmLog;
		},
	};
	log("start", `extension bridge in page: ${window.__ytmsdBridge ? "YES" : "no"}; ${navigator.userAgent}`);
	poll();
})();
