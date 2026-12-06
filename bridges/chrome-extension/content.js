// Relays between page.js (YouTube Music's own JavaScript world) and background.js (the WebSocket).
// Messages: page → here: {__ytmsd: "up", ...}; here → page: {__ytmsd: "down", ...}.
(() => {
	let port = null;
	let dead = false;

	function connect() {
		if (dead) return;
		try {
			port = chrome.runtime.connect({ name: "ytmusic" });
		} catch {
			dead = true; // the extension was reloaded or removed; this tab needs a refresh
			return;
		}
		port.onMessage.addListener((msg) => window.postMessage({ ...msg, __ytmsd: "down" }, location.origin));
		port.onDisconnect.addListener(() => {
			port = null;
			setTimeout(connect, 1000); // the service worker restarted
		});
	}

	window.addEventListener("message", (e) => {
		if (e.source !== window || e.data?.__ytmsd !== "up") return;
		const { __ytmsd, ...msg } = e.data;
		try {
			port?.postMessage(msg);
		} catch {
			port = null;
		}
	});

	connect();
})();
