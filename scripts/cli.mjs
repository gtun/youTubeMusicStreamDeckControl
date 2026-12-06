// Developer tool: talk to the running plugin like the dial would.
//   node scripts/cli.mjs status
//   node scripts/cli.mjs playPause | radio | volume <0-100>   [--player <id>]
const [op = "status", arg] = process.argv.slice(2);
const pi = process.argv.indexOf("--player");
const playerId = pi > 0 ? Number(process.argv[pi + 1]) : undefined;
const msg =
	op === "status" ? { type: "debug", op: "status" }
	: op === "volume" ? { type: "debug", op: "command", playerId, cmd: { command: "setVolume", volume: Number(arg) } }
	: { type: "debug", op: "command", playerId, cmd: { command: op } };
const ws = new WebSocket(`ws://127.0.0.1:${process.env.PORT || 47911}`);
ws.onopen = () => ws.send(JSON.stringify(msg));
ws.onmessage = (e) => {
	console.log(JSON.stringify(JSON.parse(e.data).reply, null, 2));
	process.exit(0);
};
ws.onerror = () => {
	console.error("Can't reach the plugin on port 47911. Is Stream Deck running?");
	process.exit(1);
};
