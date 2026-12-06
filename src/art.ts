// Downloads album art and turns it into data: URIs for the touch strip, with a small cache.

const ALLOWED_HOSTS = [/\.scdn\.co$/, /\.spotifycdn\.com$/, /\.googleusercontent\.com$/, /\.ytimg\.com$/, /\.ggpht\.com$/];
const MAX_BYTES = 2 * 1024 * 1024;

export class ArtCache {
	#done = new Map<string, string | null>();
	#loading = new Set<string>();

	constructor(
		private readonly onLoad: () => void,
		private readonly fetchImpl: typeof fetch = fetch,
		private readonly limit = 30,
	) {}

	/** The image as a data: URI if loaded, `null` while loading or if it can't be loaded. */
	get(url: string | null): string | null {
		if (!url) return null;
		if (this.#done.has(url)) return this.#done.get(url)!;
		if (!this.#loading.has(url)) void this.#load(url);
		return null;
	}

	async #load(url: string) {
		this.#loading.add(url);
		let result: string | null = null;
		try {
			const host = new URL(url).hostname;
			if (!ALLOWED_HOSTS.some((re) => re.test(host))) throw new Error(`art host not allowed: ${host}`);
			const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(8000) });
			const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
			if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Error(`bad art response ${res.status} ${type}`);
			const buf = Buffer.from(await res.arrayBuffer());
			if (buf.length > MAX_BYTES) throw new Error("art too large");
			result = `data:${type};base64,${buf.toString("base64")}`;
		} catch {
			result = null;
		}
		this.#loading.delete(url);
		this.#done.set(url, result);
		while (this.#done.size > this.limit) this.#done.delete(this.#done.keys().next().value!);
		this.onLoad();
	}
}
