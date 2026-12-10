// One WebSocket to the Stream Deck plugin per YouTube Music tab/window.
// The plugin listens on the first free one of these (same list as PORTS in src/server.ts).
const PORTS = [47911, 37911, 27911, 17911];
const VERSION = chrome.runtime.getManifest().version;

// After the extension is installed, updated or reloaded, the copies running in already-open
// YouTube Music windows are cut off. Inject fresh ones so no page reload is needed.
chrome.runtime.onInstalled.addListener(async () => {
	const tabs = await chrome.tabs.query({ url: "https://music.youtube.com/*" });
	for (const tab of tabs) {
		if (tab.id === undefined) continue;
		try {
			await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page.js"], world: "MAIN" });
			await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
		} catch (e) {
			console.warn("couldn't re-inject into tab", tab.id, e);
		}
	}
});

/**
 * Is the plugin listening? Checked with a quiet fetch first, because a refused WebSocket is always
 * logged as an extension error (and fills chrome://extensions) when Stream Deck isn't running.
 */
async function pluginUp(port) {
	try {
		await fetch(`http://127.0.0.1:${port}/`, { mode: "no-cors", cache: "no-store" });
		return true;
	} catch {
		return false;
	}
}

// Index into PORTS where the next search starts: the port that last worked, so reconnects try it first.
let startIdx = 0;

/** The first port, from startIdx on, where something is listening; or -1. */
async function findPlugin() {
	for (let k = 0; k < PORTS.length; k++) {
		const i = (startIdx + k) % PORTS.length;
		if (await pluginUp(PORTS[i])) return i;
	}
	return -1;
}

chrome.runtime.onConnect.addListener((port) => {
	if (port.name !== "ytmusic") return;
	let ws = null;
	let lastState = null;
	let retryMs = 1000;
	let closed = false;
	let retryTimer;

	function retry() {
		if (closed) return;
		retryTimer = setTimeout(open, retryMs);
		retryMs = Math.min(retryMs * 2, 10000);
	}

	async function open() {
		if (closed) return;
		const idx = await findPlugin();
		if (idx < 0) return retry();
		if (closed) return;
		const sock = new WebSocket(`ws://127.0.0.1:${PORTS[idx]}`);
		ws = sock;
		let opened = false;
		sock.onopen = () => {
			opened = true;
			startIdx = idx;
			retryMs = 1000;
			sock.send(JSON.stringify({ type: "hello", source: "ytmusic", version: VERSION }));
			if (lastState) sock.send(JSON.stringify({ type: "state", state: lastState }));
		};
		sock.onmessage = (e) => {
			try {
				const msg = JSON.parse(e.data);
				if (msg?.type === "command") port.postMessage(msg);
			} catch {}
		};
		sock.onclose = () => {
			if (ws === sock) ws = null;
			// Something answered on this port but wasn't the plugin: search from the next one.
			if (!opened) startIdx = (idx + 1) % PORTS.length;
			retry();
		};
		sock.onerror = () => {};
	}

	// WebSocket traffic keeps this service worker alive; make sure there's some even when paused.
	const keepAlive = setInterval(() => {
		if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
	}, 20000);

	port.onMessage.addListener((msg) => {
		if (msg?.type === "state") lastState = msg.state;
		if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
	});
	port.onDisconnect.addListener(() => {
		closed = true;
		clearTimeout(retryTimer);
		clearInterval(keepAlive);
		ws?.close();
	});
	open();
});
