import streamDeck from "@elgato/streamdeck";
import { NowPlayingDial, server } from "./action.js";
import { PORTS } from "./server.js";

streamDeck.actions.registerAction(new NowPlayingDial());

// Listen on the first free port in PORTS. If none is free (e.g. right after Windows starts),
// keep retrying instead of giving up.
const RETRY_MS = 5000;
let failures = 0;
function startServer() {
	server
		.listenAny(PORTS)
		.then((port) => streamDeck.logger.info(`bridge server listening on 127.0.0.1:${port}${failures ? ` (after ${failures} failed attempts)` : ""}`))
		.catch((e) => {
			failures++;
			// Log the first failure and then about once a minute, so ports that stay taken don't flood the log.
			if (failures === 1 || failures % 12 === 0)
				streamDeck.logger.error(`bridge server couldn't use any port (attempt ${failures}, retrying every ${RETRY_MS / 1000}s): ${e?.message ?? e}`);
			setTimeout(startServer, RETRY_MS);
		});
}
startServer();

void streamDeck.connect();
