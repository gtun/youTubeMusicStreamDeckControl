import streamDeck from "@elgato/streamdeck";
import { NowPlayingDial, server } from "./action.js";
import { DEFAULT_PORT } from "./server.js";

streamDeck.actions.registerAction(new NowPlayingDial());

server
	.listen(DEFAULT_PORT)
	.then((port) => streamDeck.logger.info(`bridge server listening on 127.0.0.1:${port}`))
	.catch((e) => streamDeck.logger.error(`bridge server failed to start on port ${DEFAULT_PORT}: ${e?.message ?? e}`));

void streamDeck.connect();
