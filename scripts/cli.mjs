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
// Same list as PORTS in src/server.ts; the plugin listens on the first free one. PORT=<n> forces one.
const PORTS = process.env.PORT ? [Number(process.env.PORT)] : [47911, 37911, 27911, 17911];

function tryPort(i) {
	if (i >= PORTS.length) {
		console.error(`Can't reach the plugin on port ${PORTS.join(", ")}. Is Stream Deck running?`);
		process.exit(1);
	}
	const ws = new WebSocket(`ws://127.0.0.1:${PORTS[i]}`);
	let opened = false;
	ws.onopen = () => {
		opened = true;
		ws.send(JSON.stringify(msg));
	};
	ws.onmessage = (e) => {
		console.log(JSON.stringify(JSON.parse(e.data).reply, null, 2));
		process.exit(0);
	};
	ws.onclose = () => {
		if (!opened) return tryPort(i + 1);
		console.error(`Plugin on port ${PORTS[i]} closed the connection without replying.`);
		process.exit(1);
	};
}
tryPort(0);
