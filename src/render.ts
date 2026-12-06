// Builds the touch-strip feedback (see com.gtun.nowplaying.sdPlugin/layouts/nowplaying.json).
import type { PlayerState, Repeat, Source } from "./hub.js";

export const BAR_MAX = 1000;

const svgUri = (body: string, viewBox = "0 0 24 24") =>
	"data:image/svg+xml;base64," +
	Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`).toString("base64");

const BLANK = svgUri("");
const OFF = "#b3b3b3";
/** "On" color for shuffle/repeat: each app's own accent (Spotify green, YouTube Music red). */
const ON: Record<Source, string> = { spotify: "#1ed760", ytmusic: "#ff0033" };
/** Color for "Starting radio…" style messages (red would read as an error). */
const STATUS: Record<Source, string> = { spotify: "#1ed760", ytmusic: "#ffffff" };

// Lucide-style 24×24 glyphs, shrunk into the top 18px so an "on" dot fits underneath.
const glyph = (paths: string, color: string, dot: boolean) =>
	svgUri(
		`<g transform="translate(3 0) scale(0.75)" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${paths}</g>` +
			(dot ? `<circle cx="12" cy="21.6" r="1.7" fill="${color}"/>` : ""),
	);
const SHUFFLE = "<path d=\"M2 18h1.4c2 0 3.2-1 4.4-2.6l3.2-4.8C12.2 9 13.4 8 15.4 8H22\"/><path d=\"M2 6h1.4c2 0 3.2 1 4.4 2.6\"/><path d=\"M14.2 15.4C15.3 17 16.5 18 18.5 18H22\"/><path d=\"m18 4 4 4-4 4\"/><path d=\"m18 14 4 4-4 4\"/>";
const REPEAT = "<path d=\"m17 2 4 4-4 4\"/><path d=\"M3 11v-1a4 4 0 0 1 4-4h14\"/><path d=\"m7 22-4-4 4-4\"/><path d=\"M21 13v1a4 4 0 0 1-4 4H3\"/>";
const REPEAT_ONE = REPEAT + "<path d=\"M11 10h1v4\"/>";

export function shuffleIcon(source: Source, on: boolean | null): string {
	if (on === null) return BLANK;
	return glyph(SHUFFLE, on ? ON[source] : OFF, on);
}

export function repeatIcon(source: Source, mode: Repeat | null): string {
	if (mode === null) return BLANK;
	const on = mode !== "off";
	return glyph(mode === "one" ? REPEAT_ONE : REPEAT, on ? ON[source] : OFF, on);
}

export function playIcon(isPlaying: boolean): string {
	return isPlaying
		? svgUri(`<rect x="5.5" y="4" width="4.5" height="16" rx="1" fill="#fff"/><rect x="14" y="4" width="4.5" height="16" rx="1" fill="#fff"/>`)
		: svgUri(`<path d="M7 4.2v15.6a1 1 0 0 0 1.5.9l12-7.8a1 1 0 0 0 0-1.7l-12-7.8A1 1 0 0 0 7 4.2z" fill="#fff"/>`);
}

export function sourceBadge(source: Source): string {
	return source === "spotify"
		? svgUri(
				`<circle cx="12" cy="12" r="11" fill="#1ed760" stroke="#000" stroke-width="1.5"/>` +
					`<g fill="none" stroke="#000" stroke-linecap="round"><path d="M6 9.2c4-1.3 8.6-1 12.2 1" stroke-width="2.2"/><path d="M6.8 12.6c3.4-1 7-.7 10 .9" stroke-width="1.9"/><path d="M7.5 15.8c2.7-.7 5.4-.5 7.8.7" stroke-width="1.6"/></g>`,
			)
		: svgUri(
				`<circle cx="12" cy="12" r="11" fill="#ff0033" stroke="#000" stroke-width="1.5"/>` +
					`<circle cx="12" cy="12" r="6" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M10.2 9.2v5.6L14.8 12z" fill="#fff"/>`,
			);
}

export const PLACEHOLDER_ART = svgUri(
	`<rect width="48" height="48" rx="5" fill="#2a2a2a"/><path d="M19 32V15l15-3v17" fill="none" stroke="#777" stroke-width="2.6" stroke-linejoin="round"/>` +
		`<circle cx="15.5" cy="32" r="4" fill="#777"/><circle cx="30.5" cy="29" r="4" fill="#777"/>`,
	"0 0 48 48",
);

export function formatTime(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) ms = 0;
	const total = Math.floor(ms / 1000);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// ── Marquee ────────────────────────────────────────────────────────────────────────────────
// Stream Deck text items can't scroll, so long titles are shifted one character at a time.

export interface TextBox {
	width: number;
	size: number;
	bold: boolean;
}
/** Must match the "song" and "artist" items in layouts/nowplaying.json. */
export const SONG_BOX: TextBox = { width: 136, size: 16, bold: true };
export const ARTIST_BOX: TextBox = { width: 136, size: 14, bold: false };
export const MARQUEE_PAUSE_MS = 2000;
export const MARQUEE_STEP_MS = 330;
const MARQUEE_GAP = "     ";

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;

/** Rough rendered width in px, deliberately on the high side so borderline names scroll instead of being cut. */
export function textWidth(text: string, size: number, bold: boolean): number {
	let em = 0;
	for (const ch of text) {
		if (WIDE.test(ch)) em += 1.0;
		else if (/[MWmw@%]/.test(ch)) em += 0.86;
		else if (/[A-Z]/.test(ch)) em += 0.68;
		else if (/[ijlI.,:;'!|]/.test(ch)) em += 0.3;
		else if (ch === " ") em += 0.3;
		else if (/[ftr()\[\]\-]/.test(ch)) em += 0.4;
		else em += 0.58;
	}
	return em * size * (bold ? 1.08 : 1);
}

/**
 * The part of `text` to show `elapsedMs` after it first appeared: all of it if it fits; otherwise a
 * window that holds still for a moment, then scrolls left and wraps around.
 */
export function marquee(text: string, box: TextBox, elapsedMs: number): string {
	if (textWidth(text, box.size, box.bold) <= box.width - 2) return text;
	const chars = Array.from(text + MARQUEE_GAP);
	const n = chars.length;
	const t = Math.max(0, elapsedMs) % (MARQUEE_PAUSE_MS + n * MARQUEE_STEP_MS);
	const offset = t < MARQUEE_PAUSE_MS ? 0 : Math.floor((t - MARQUEE_PAUSE_MS) / MARQUEE_STEP_MS) + 1;
	return chars.concat(chars).slice(offset % n, (offset % n) + n).join("");
}

export type Overlay = { kind: "volume"; volume: number } | { kind: "status"; text: string; color?: string };

export interface View {
	player?: { source: Source; state: PlayerState; positionMs: number; art: string | null };
	overlay?: Overlay;
	/** How long the current song / artist text has been showing, for the marquee. */
	textAgeMs?: { song: number; artist: number };
}

export type Feedback = Record<string, string | number | { value: string; color?: string }>;

export function feedback(view: View): Feedback {
	const p = view.player;
	const o = view.overlay;
	if (!p) {
		return {
			art: PLACEHOLDER_ART,
			badge: BLANK,
			song: "Nothing playing",
			artist: o?.kind === "status" ? { value: o.text, color: o.color ?? OFF } : { value: "Spotify · YT Music", color: OFF },
			elapsed: "",
			shuffle: BLANK,
			play: BLANK,
			repeat: BLANK,
			duration: "",
			bar: 0,
		};
	}
	const { state, source } = p;
	const fb: Feedback = {
		art: p.art ?? PLACEHOLDER_ART,
		badge: sourceBadge(source),
		song: marquee(state.title || (state.artist ? "" : "—"), SONG_BOX, view.textAgeMs?.song ?? 0),
		artist: { value: marquee(state.artist, ARTIST_BOX, view.textAgeMs?.artist ?? 0), color: "#ffffff" },
		elapsed: formatTime(p.positionMs),
		shuffle: shuffleIcon(source, state.shuffle),
		play: playIcon(state.isPlaying),
		repeat: repeatIcon(source, state.repeat),
		duration: state.durationMs > 0 ? formatTime(state.durationMs) : "",
		bar: state.durationMs > 0 ? Math.round((Math.min(p.positionMs, state.durationMs) / state.durationMs) * BAR_MAX) : 0,
	};
	if (o?.kind === "volume") {
		fb.elapsed = "Vol";
		fb.duration = `${Math.round(o.volume)}%`;
		fb.bar = Math.round((o.volume / 100) * BAR_MAX);
	} else if (o?.kind === "status") {
		fb.artist = { value: o.text, color: o.color ?? STATUS[source] };
	}
	return fb;
}

/** Only the keys whose value changed since `prev`, so the 1-second redraw doesn't resend images. */
export function diff(prev: Feedback | undefined, next: Feedback): Feedback {
	if (!prev) return next;
	const out: Feedback = {};
	for (const [k, v] of Object.entries(next)) {
		if (JSON.stringify(prev[k]) !== JSON.stringify(v)) out[k] = v;
	}
	return out;
}
