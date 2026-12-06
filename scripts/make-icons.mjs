// Renders the PNG icons referenced by manifest.json. SVG is rendered with headless Chrome/Edge
// (ImageMagick's own SVG renderer drops strokes), then downscaled with ImageMagick.
// Run: npm run icons   (set CHROME=/path/to/chrome if it isn't found; works from WSL with Windows Chrome)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";

const out = "com.gtun.nowplaying.sdPlugin/imgs";

const chrome =
	process.env.CHROME ||
	[
		"/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
		"/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
		"/usr/bin/google-chrome",
		"/usr/bin/chromium",
	].find((p) => fs.existsSync(p));
if (!chrome) throw new Error("Chrome/Edge not found; set CHROME=/path/to/chrome");
const viaWsl = chrome.startsWith("/mnt/");
const winPath = (p) => (viaWsl ? execFileSync("wslpath", ["-w", p]).toString().trim() : p);

// Chrome on Windows can't read the WSL filesystem reliably, so work in a Windows temp dir there.
const tmpRoot = viaWsl ? execFileSync("wslpath", [execFileSync("cmd.exe", ["/c", "echo %TEMP%"], { cwd: "/mnt/c" }).toString().trim()]).toString().trim() : os.tmpdir();
const tmp = fs.mkdtempSync(path.join(tmpRoot, "sdicons-"));

let n = 0;
function png(svg, file, size) {
	const render = size > 144 ? 512 : 144;
	const sized = svg.replace("<svg ", `<svg width="${render}" height="${render}" `);
	const html = path.join(tmp, `i${n}.html`);
	const shot = path.join(tmp, `i${n++}.png`);
	fs.writeFileSync(html, `<html><body style="margin:0;background:transparent">${sized}</body></html>`);
	execFileSync(chrome, [
		"--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
		`--window-size=${render},${render}`, `--screenshot=${winPath(shot)}`, viaWsl ? `file:///${winPath(html).replace(/\\/g, "/")}` : url.pathToFileURL(html).href,
	], { stdio: "ignore", cwd: viaWsl ? "/mnt/c" : undefined });
	fs.mkdirSync(path.dirname(file), { recursive: true });
	execFileSync("magick", [shot, "-filter", "Lanczos", "-resize", `${size}x${size}`, file]);
}

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${body}</svg>`;
// A music note with radio waves: "now playing" + "song radio".
const glyph = (note, waves) =>
	svg(
		`<path d="M17 33V12l16-3.5v20" fill="none" stroke="${note}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>` +
			`<ellipse cx="12.5" cy="33.5" rx="5" ry="4" fill="${note}"/><ellipse cx="28.5" cy="29" rx="5" ry="4" fill="${note}"/>` +
			`<g fill="none" stroke="${waves}" stroke-width="2.6" stroke-linecap="round"><path d="M38 35a6 6 0 0 0 0-8"/><path d="M41.5 38.5a11 11 0 0 0 0-15"/></g>`,
	);
const onDark = (inner, size = 144, pad = 30) =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${size / 6}" fill="#1d1d1f"/>${inner.replace("<svg ", `<svg x="${pad}" y="${pad}" width="${size - 2 * pad}" height="${size - 2 * pad}" `)}</svg>`;

const mono = glyph("#fff", "#fff");
const color = glyph("#ffffff", "#1ed760");
const dir = `${out}/actions/dial`;
png(mono, `${dir}/icon.png`, 20);
png(mono, `${dir}/icon@2x.png`, 40);
png(color, `${dir}/dial.png`, 72);
png(color, `${dir}/dial@2x.png`, 144);
png(onDark(color), `${dir}/key.png`, 72);
png(onDark(color), `${dir}/key@2x.png`, 144);
png(mono, `${out}/plugin/category-icon.png`, 28);
png(mono, `${out}/plugin/category-icon@2x.png`, 56);
png(onDark(color, 144, 22), `${out}/plugin/marketplace.png`, 256);
png(onDark(color, 144, 22), `${out}/plugin/marketplace@2x.png`, 512);
const ytm = glyph("#ffffff", "#ff4e45");
for (const s of [16, 48, 128]) png(onDark(ytm, 144, 18), `bridges/chrome-extension/icon${s}.png`, s);
fs.rmSync(tmp, { recursive: true });
console.log("icons written");
