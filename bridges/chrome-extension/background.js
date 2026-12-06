// One WebSocket to the Stream Deck plugin per YouTube Music tab/window.
const WS_URL = "ws://127.0.0.1:47911";
const PROBE_URL = "http://127.0.0.1:47911/";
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
async function pluginUp() {
	try {
		await fetch(PROBE_URL, { mode: "no-cors", cache: "no-store" });
		return true;
	} catch {
		return false;
	}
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
		if (!(await pluginUp())) return retry();
		if (closed) return;
		const sock = new WebSocket(WS_URL);
		ws = sock;
		sock.onopen = () => {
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
