// Tracks every connected player bridge (Spotify via Spicetify, YouTube Music via the Chrome extension)
// and decides which one the dial shows: whichever most recently started playing. Pure logic, no I/O.

export type Source = "spotify" | "ytmusic";
export type Repeat = "off" | "all" | "one";

/** What a bridge reports. Times are in milliseconds. `null` means the app has no such setting. */
export interface PlayerState {
	title: string;
	artist: string;
	artUrl: string | null;
	isPlaying: boolean;
	positionMs: number;
	durationMs: number;
	shuffle: boolean | null;
	repeat: Repeat | null;
	/** 0–100 */
	volume: number | null;
}

/** Messages a bridge sends to the plugin. */
export type BridgeMessage =
	| { type: "hello"; source: Source; version?: string }
	| { type: "state"; state: Partial<PlayerState> }
	| { type: "result"; id: number; ok: boolean; error?: string };

/** Commands the plugin sends to a bridge. */
export type Command = { command: "playPause" } | { command: "setVolume"; volume: number } | { command: "radio" };

export const EMPTY_STATE: PlayerState = {
	title: "",
	artist: "",
	artUrl: null,
	isPlaying: false,
	positionMs: 0,
	durationMs: 0,
	shuffle: null,
	repeat: null,
	volume: null,
};

export interface Player {
	id: number;
	source: Source;
	state: PlayerState;
	/** When the last state arrived; used to advance the position between updates. */
	receivedAt: number;
	connectedAt: number;
	/** When it last went from paused to playing. */
	startedAt: number;
	/** The last time it was seen playing (0 = never). */
	lastPlayingAt: number;
}

const REPEATS: readonly Repeat[] = ["off", "all", "one"];
const num = (v: unknown, min: number, max: number): number | undefined =>
	typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;
const str = (v: unknown, max = 300): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);

/** Validates and cleans a state update from a bridge (bridges are trusted-ish, but keep junk out). */
export function sanitizeState(raw: unknown): Partial<PlayerState> {
	if (!raw || typeof raw !== "object") return {};
	const r = raw as Record<string, unknown>;
	const out: Partial<PlayerState> = {};
	const title = str(r.title);
	if (title !== undefined) out.title = title;
	const artist = str(r.artist);
	if (artist !== undefined) out.artist = artist;
	if (r.artUrl === null) out.artUrl = null;
	else if (typeof r.artUrl === "string" && /^https:\/\//.test(r.artUrl)) out.artUrl = r.artUrl.slice(0, 2000);
	if (typeof r.isPlaying === "boolean") out.isPlaying = r.isPlaying;
	const pos = num(r.positionMs, 0, 1e9);
	if (pos !== undefined) out.positionMs = pos;
	const dur = num(r.durationMs, 0, 1e9);
	if (dur !== undefined) out.durationMs = dur;
	if (typeof r.shuffle === "boolean" || r.shuffle === null) out.shuffle = r.shuffle;
	if (r.repeat === null || REPEATS.includes(r.repeat as Repeat)) out.repeat = r.repeat as Repeat | null;
	if (r.volume === null) out.volume = null;
	else {
		const vol = num(r.volume, 0, 100);
		if (vol !== undefined) out.volume = Math.round(vol);
	}
	return out;
}

export class PlayerHub {
	#players = new Map<number, Player>();
	#nextId = 1;
	#listeners = new Set<() => void>();

	constructor(private readonly now: () => number = Date.now) {}

	add(source: Source): Player {
		const t = this.now();
		const p: Player = { id: this.#nextId++, source, state: { ...EMPTY_STATE }, receivedAt: t, connectedAt: t, startedAt: 0, lastPlayingAt: 0 };
		this.#players.set(p.id, p);
		this.#emit();
		return p;
	}

	remove(id: number) {
		if (this.#players.delete(id)) this.#emit();
	}

	update(id: number, patch: Partial<PlayerState>) {
		const p = this.#players.get(id);
		if (!p) return;
		const t = this.now();
		const wasPlaying = p.state.isPlaying;
		p.state = { ...p.state, ...patch };
		p.receivedAt = t;
		if (p.state.isPlaying && !wasPlaying) p.startedAt = t;
		// Playing right up to now if it's playing, or if this update is the one that paused it.
		if (p.state.isPlaying || wasPlaying) p.lastPlayingAt = t;
		this.#emit();
	}

	get(id: number) {
		return this.#players.get(id);
	}

	get players(): Player[] {
		return [...this.#players.values()];
	}

	/**
	 * The player to show: anything playing beats anything paused; among playing ones, the one that
	 * started most recently; among paused ones, the one last seen playing (so pausing keeps it shown).
	 */
	active(): Player | undefined {
		let best: Player | undefined;
		const rank = (p: Player): [number, number, number] =>
			p.state.isPlaying ? [2, p.startedAt, p.id] : p.lastPlayingAt ? [1, p.lastPlayingAt, p.id] : [0, p.connectedAt, p.id];
		for (const p of this.#players.values()) {
			if (!best) best = p;
			else {
				const [a, b] = [rank(p), rank(best)];
				if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) best = p;
			}
		}
		return best;
	}

	/** Current playback position, advanced by the time since the last update while playing. */
	position(p: Player): number {
		const { positionMs, durationMs, isPlaying } = p.state;
		const pos = isPlaying ? positionMs + (this.now() - p.receivedAt) : positionMs;
		return durationMs > 0 ? Math.min(pos, durationMs) : pos;
	}

	subscribe(fn: () => void): () => void {
		this.#listeners.add(fn);
		return () => this.#listeners.delete(fn);
	}

	#emit() {
		for (const fn of this.#listeners) fn();
	}
}
