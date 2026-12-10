// Local WebSocket server the two bridges connect to. Bound to 127.0.0.1 only.
// Browsers always send an Origin header, so web pages other than the two bridges are refused;
// local programs (no Origin) are allowed, as they could control the apps directly anyway.
import { WebSocketServer, type WebSocket } from "ws";
import { PlayerHub, sanitizeState, type BridgeMessage, type Command, type Source } from "./hub.js";

/**
 * Ports to try, in order. Several, far apart, because with WSL's mirrored networking Windows can't
 * use a ~4096-port block that WSL picks when it starts, and that block can land on any one of them.
 * The bridges and scripts/cli.mjs try the same list; keep them in sync.
 */
export const PORTS = [47911, 37911, 27911, 17911];
export const DEFAULT_PORT = PORTS[0];

/** Origins allowed to connect: the Chrome extension, and Spotify's desktop UI (xpui.app.spotify.com, where Spicetify runs). */
export function originAllowed(origin: string | undefined): boolean {
	if (!origin) return true;
	return /^chrome-extension:\/\/[a-p]{32}$/.test(origin) || /^https:\/\/([a-z0-9-]+\.)*spotify\.com$/.test(origin);
}

type DebugMessage = { type: "debug"; op: "status" | "command"; cmd?: Command; playerId?: number };

interface Pending {
	resolve: (r: { ok: boolean; error?: string }) => void;
	timer: NodeJS.Timeout;
}

interface Conn {
	ws: WebSocket;
	playerId?: number;
	pending: Map<number, Pending>;
}

export class BridgeServer {
	#wss?: WebSocketServer;
	#conns = new Map<number, Conn>(); // by player id
	#nextCmd = 1;
	#lastRaw = new Map<number, unknown>(); // last raw state per player, for the debug CLI

	constructor(
		readonly hub: PlayerHub,
		private readonly log: (msg: string) => void = () => {},
	) {}

	listen(port = DEFAULT_PORT): Promise<number> {
		return new Promise((resolve, reject) => {
			const wss = new WebSocketServer({ host: "127.0.0.1", port, maxPayload: 64 * 1024 });
			this.#wss = wss;
			const failed = (e: Error) => {
				// Free this attempt so listen() can be called again, on this port or another.
				if (this.#wss === wss) this.#wss = undefined;
				wss.close();
				reject(e);
			};
			wss.once("error", failed);
			wss.on("listening", () => {
				wss.off("error", failed);
				wss.on("error", (e) => this.log(`server error: ${e.message}`));
				const addr = wss.address();
				resolve(typeof addr === "object" && addr ? addr.port : port);
			});
			wss.on("connection", (ws, req) => {
				const origin = req.headers.origin;
				if (!originAllowed(origin)) {
					this.log(`refused connection from origin ${origin}`);
					ws.close(1008, "origin not allowed");
					return;
				}
				this.#accept(ws, !origin);
			});
		});
	}

	/** Listen on the first port in `ports` that's free. Rejects with every port's error if none is. */
	async listenAny(ports: readonly number[] = PORTS): Promise<number> {
		const errors: string[] = [];
		for (const port of ports) {
			try {
				return await this.listen(port);
			} catch (e) {
				errors.push(`${port}: ${(e as Error)?.message ?? e}`);
			}
		}
		throw new Error(errors.join("; "));
	}

	close(): Promise<void> {
		return new Promise((resolve) => {
			for (const c of this.#conns.values()) c.ws.terminate();
			if (this.#wss) this.#wss.close(() => resolve());
			else resolve();
		});
	}

	#accept(ws: WebSocket, local: boolean) {
		const conn: Conn = { ws, pending: new Map() };
		// Heartbeat: drop bridges that vanish without closing (e.g. a frozen tab).
		let alive = true;
		ws.on("pong", () => (alive = true));
		const ping = setInterval(() => {
			if (!alive) return ws.terminate();
			alive = false;
			ws.ping();
		}, 15000);

		ws.on("message", (data) => {
			let msg: BridgeMessage;
			try {
				msg = JSON.parse(data.toString());
			} catch {
				return;
			}
			const dbg = msg as unknown as DebugMessage;
			if (dbg?.type === "debug") {
				// Developer tool (scripts/cli.mjs): local programs only, never web pages.
				if (local) void this.#debug(ws, dbg);
				return;
			}
			if (msg?.type === "hello" && conn.playerId === undefined) {
				const source: Source | undefined = msg.source === "spotify" || msg.source === "ytmusic" ? msg.source : undefined;
				if (!source) return ws.close(1008, "unknown source");
				const p = this.hub.add(source);
				conn.playerId = p.id;
				this.#conns.set(p.id, conn);
				this.log(`${source} bridge connected (player ${p.id}, version ${msg.version ?? "?"})`);
			} else if (msg?.type === "state" && conn.playerId !== undefined) {
				this.hub.update(conn.playerId, sanitizeState(msg.state));
				this.#lastRaw.set(conn.playerId, msg.state);
			} else if (msg?.type === "result") {
				const pend = conn.pending.get(msg.id);
				if (pend) {
					clearTimeout(pend.timer);
					conn.pending.delete(msg.id);
					pend.resolve({ ok: !!msg.ok, error: typeof msg.error === "string" ? msg.error : undefined });
				}
			}
		});

		ws.on("close", () => {
			clearInterval(ping);
			for (const p of conn.pending.values()) {
				clearTimeout(p.timer);
				p.resolve({ ok: false, error: "bridge disconnected" });
			}
			if (conn.playerId !== undefined) {
				const source = this.hub.get(conn.playerId)?.source;
				this.#conns.delete(conn.playerId);
				this.#lastRaw.delete(conn.playerId);
				this.hub.remove(conn.playerId);
				this.log(`${source} bridge disconnected (player ${conn.playerId})`);
			}
		});
	}

	async #debug(ws: WebSocket, msg: DebugMessage) {
		const players = () =>
			this.hub.players.map((p) => ({ id: p.id, source: p.source, active: this.hub.active()?.id === p.id, ...p.state, positionMs: Math.round(this.hub.position(p)), rawPositionMs: p.state.positionMs, ageMs: Date.now() - p.receivedAt, raw: this.#lastRaw.get(p.id) }));
		let reply: unknown;
		if (msg.op === "status") reply = { players: players() };
		else if (msg.op === "command" && msg.cmd) {
			const target = msg.playerId ?? this.hub.active()?.id;
			reply = target === undefined ? { ok: false, error: "no player" } : await this.send(target, msg.cmd, 15000);
		} else reply = { error: "unknown op" };
		ws.send(JSON.stringify({ type: "debug", reply }));
	}

	/** Sends a command to a player's bridge and waits for its result. */
	send(playerId: number, cmd: Command, timeoutMs = 8000): Promise<{ ok: boolean; error?: string }> {
		const conn = this.#conns.get(playerId);
		if (!conn || conn.ws.readyState !== conn.ws.OPEN) return Promise.resolve({ ok: false, error: "not connected" });
		const id = this.#nextCmd++;
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				conn.pending.delete(id);
				resolve({ ok: false, error: "timed out" });
			}, timeoutMs);
			conn.pending.set(id, { resolve, timer });
			conn.ws.send(JSON.stringify({ type: "command", id, ...cmd }));
		});
	}
}
