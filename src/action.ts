import streamDeck, {
	action,
	SingletonAction,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DialUpEvent,
	type DidReceiveSettingsEvent,
	type PropertyInspectorDidAppearEvent,
	type SendToPluginEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import { ArtCache } from "./art.js";
import { PlayerHub, type Player } from "./hub.js";
import { diff, feedback, type Feedback, type Overlay } from "./render.js";
import { BridgeServer } from "./server.js";

export type Settings = { volumeStep?: number; holdMs?: number };
const DEFAULTS = { volumeStep: 2, holdMs: 600 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const settingsOf = (s: Settings) => ({
	volumeStep: clamp(Number(s.volumeStep) || DEFAULTS.volumeStep, 1, 20),
	holdMs: clamp(Number(s.holdMs) || DEFAULTS.holdMs, 250, 3000),
});

export const hub = new PlayerHub();
export const server = new BridgeServer(hub, (m) => streamDeck.logger.info(m));

interface Instance {
	action: DialAction<Settings>;
	settings: Settings;
	last?: Feedback;
	holdTimer?: NodeJS.Timeout;
	/** The current press already did something (long press fired, or the dial was turned). */
	pressUsed?: boolean;
}

@action({ UUID: "com.gtun.nowplaying.dial" })
export class NowPlayingDial extends SingletonAction<Settings> {
	#instances = new Map<string, Instance>();
	#overlay?: { value: Overlay; until: number; playerId?: number };
	#tick?: NodeJS.Timeout;
	#art = new ArtCache(() => this.#drawAll());
	/** When the current song / artist text first appeared, so each marquee starts from the beginning. */
	#textSince = { song: { text: "", at: 0 }, artist: { text: "", at: 0 } };

	#textAge(key: "song" | "artist", text: string, now: number): number {
		const t = this.#textSince[key];
		if (t.text !== text) this.#textSince[key] = { text, at: now };
		return now - this.#textSince[key].at;
	}

	constructor() {
		super();
		let lastLog = "";
		hub.subscribe(() => {
			const p = hub.active();
			const line = p ? `${p.source} ${p.state.isPlaying ? "playing" : "paused"}: ${p.state.title} – ${p.state.artist}` : "nothing connected";
			if (line !== lastLog) streamDeck.logger.info(`shown: ${(lastLog = line)}`);
			this.#drawAll();
		});
	}

	override onWillAppear(ev: WillAppearEvent<Settings>) {
		if (!ev.action.isDial()) return;
		this.#instances.set(ev.action.id, { action: ev.action, settings: ev.payload.settings });
		// 250 ms: smooth enough for the title marquee; unchanged fields aren't resent.
		this.#tick ??= setInterval(() => this.#drawAll(), 250);
		this.#draw(this.#instances.get(ev.action.id)!);
	}

	override onWillDisappear(ev: WillDisappearEvent<Settings>) {
		const inst = this.#instances.get(ev.action.id);
		clearTimeout(inst?.holdTimer);
		this.#instances.delete(ev.action.id);
		if (!this.#instances.size && this.#tick) {
			clearInterval(this.#tick);
			this.#tick = undefined;
		}
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>) {
		const inst = this.#instances.get(ev.action.id);
		if (inst) inst.settings = ev.payload.settings;
	}

	override onPropertyInspectorDidAppear(_ev: PropertyInspectorDidAppearEvent<Settings>) {
		void this.#sendStatus();
	}

	override onSendToPlugin(ev: SendToPluginEvent<{ cmd?: string }, Settings>) {
		if (ev.payload?.cmd === "status") void this.#sendStatus();
	}

	async #sendStatus() {
		const players = hub.players.map((p) => ({ source: p.source, title: p.state.title, isPlaying: p.state.isPlaying }));
		await streamDeck.ui.sendToPropertyInspector({ cmd: "status", players, active: hub.active()?.source ?? null }).catch(() => {});
	}

	// Press: short = play/pause on release; held past holdMs = song radio / Start mix.
	override onDialDown(ev: DialDownEvent<Settings>) {
		const inst = this.#instances.get(ev.action.id);
		if (!inst) return;
		clearTimeout(inst.holdTimer);
		inst.pressUsed = false;
		inst.holdTimer = setTimeout(() => {
			inst.holdTimer = undefined;
			inst.pressUsed = true;
			void this.#radio(inst.action);
		}, settingsOf(inst.settings).holdMs);
	}

	override onDialUp(ev: DialUpEvent<Settings>) {
		const inst = this.#instances.get(ev.action.id);
		if (!inst) return;
		clearTimeout(inst.holdTimer);
		inst.holdTimer = undefined;
		if (!inst.pressUsed) void this.#playPause(inst.action);
		inst.pressUsed = false;
	}

	override onTouchTap(ev: TouchTapEvent<Settings>) {
		if (ev.payload.hold) void this.#radio(ev.action);
		else void this.#playPause(ev.action);
	}

	override onDialRotate(ev: DialRotateEvent<Settings>) {
		const inst = this.#instances.get(ev.action.id);
		if (!inst) return;
		// Turning while pressed means "just change the volume": no play/pause or radio on release.
		if (inst.holdTimer || ev.payload.pressed) {
			clearTimeout(inst.holdTimer);
			inst.holdTimer = undefined;
			inst.pressUsed = true;
		}
		const p = hub.active();
		if (!p) return void ev.action.showAlert();
		const o = this.#overlay;
		const base = o?.value.kind === "volume" && o.playerId === p.id && o.until > Date.now() ? o.value.volume : (p.state.volume ?? 50);
		const volume = clamp(base + ev.payload.ticks * settingsOf(inst.settings).volumeStep, 0, 100);
		this.#show({ kind: "volume", volume }, 1500, p.id);
		void server.send(p.id, { command: "setVolume", volume }).then((r) => {
			if (!r.ok) streamDeck.logger.warn(`volume failed: ${r.error}`);
		});
	}

	async #playPause(action: DialAction<Settings>) {
		const p = hub.active();
		if (!p) return void action.showAlert();
		const r = await server.send(p.id, { command: "playPause" });
		if (!r.ok) {
			streamDeck.logger.warn(`play/pause failed: ${r.error}`);
			void action.showAlert();
		}
	}

	async #radio(action: DialAction<Settings>) {
		const p = hub.active();
		if (!p) return void action.showAlert();
		const label = p.source === "spotify" ? "radio" : "mix";
		this.#show({ kind: "status", text: `Starting ${label}…` }, 15000, p.id);
		const r = await server.send(p.id, { command: "radio" }, 15000);
		if (r.ok) {
			this.#show({ kind: "status", text: `Started ${label}` }, 1500, p.id);
		} else {
			streamDeck.logger.warn(`${p.source} ${label} failed: ${r.error}`);
			this.#show({ kind: "status", text: `Couldn't start ${label}`, color: "#ff5a5a" }, 3000, p.id);
			void action.showAlert();
		}
	}

	#show(value: Overlay, ms: number, playerId?: number) {
		this.#overlay = { value, until: Date.now() + ms, playerId };
		this.#drawAll();
	}

	#drawAll() {
		for (const inst of this.#instances.values()) this.#draw(inst);
	}

	#draw(inst: Instance) {
		const p: Player | undefined = hub.active();
		const now = Date.now();
		let overlay: Overlay | undefined;
		const o = this.#overlay;
		if (o && o.until > now && (o.playerId === undefined || o.playerId === p?.id)) overlay = o.value;
		else this.#overlay = undefined;
		const fb = feedback({
			player: p && { source: p.source, state: p.state, positionMs: hub.position(p), art: this.#art.get(p.state.artUrl) },
			overlay,
			textAgeMs: p && { song: this.#textAge("song", p.state.title, now), artist: this.#textAge("artist", p.state.artist, now) },
		});
		const changed = diff(inst.last, fb);
		if (!Object.keys(changed).length) return;
		inst.last = fb;
		inst.action.setFeedback(changed).catch(() => (inst.last = undefined));
	}
}
