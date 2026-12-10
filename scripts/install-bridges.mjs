// Installs the two app bridges on Windows (run from WSL or Windows): npm run install-bridges
//  - Chrome extension → %LOCALAPPDATA%\NowPlayingRadio\chrome-extension (load it once via chrome://extensions)
//  - Spicetify extension → Spicetify's Extensions folder, enabled and applied (if Spicetify is installed)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const isWsl = process.platform === "linux" && fs.existsSync("/mnt/c/Windows");
if (process.platform !== "win32" && !isWsl) throw new Error("This helper is for Windows / WSL.");
const winCwd = isWsl ? "/mnt/c" : undefined;
const ps = (cmd) => execFileSync(isWsl ? "powershell.exe" : "powershell", ["-NoProfile", "-Command", cmd], { cwd: winCwd }).toString().trim();
const toLocal = (p) => (isWsl ? execFileSync("wslpath", [p]).toString().trim() : p);

// 1. Chrome extension
const extWin = path.win32.join(ps("$env:LOCALAPPDATA"), "NowPlayingRadio", "chrome-extension");
const extDir = toLocal(extWin);
fs.rmSync(extDir, { recursive: true, force: true });
fs.cpSync("bridges/chrome-extension", extDir, { recursive: true });
console.log(`Chrome extension copied to ${extWin}`);
console.log("  First time: chrome://extensions → Developer mode on → Load unpacked → pick that folder.");
console.log("  After updates: click the reload arrow on the extension's card, then reload YouTube Music.\n");

// 2. Spicetify extension
// A shell started from WSL can have a stale PATH, so also try Spicetify's default install folder.
const spicetify =
	ps("(Get-Command spicetify -ErrorAction SilentlyContinue).Source") ||
	ps('$p = "$env:LOCALAPPDATA\\spicetify\\spicetify.exe"; if (Test-Path $p) { $p }');
if (!spicetify) {
	console.log("Spicetify isn't installed, so the Spotify bridge was skipped. See README → Spotify setup.");
	process.exit(0);
}
const userData = ps(`& '${spicetify}' path userdata`).split(/\r?\n/).pop().trim();
const extFolder = path.win32.join(userData, "Extensions");
fs.mkdirSync(toLocal(extFolder), { recursive: true });
const target = path.join(toLocal(extFolder), "streamdeck-bridge.js");
const src = fs.readFileSync("bridges/spicetify/streamdeck-bridge.js", "utf8");
const changed = !fs.existsSync(target) || fs.readFileSync(target, "utf8") !== src;
if (changed) fs.writeFileSync(target, src);
const enabled = /streamdeck-bridge\.js/.test(ps(`& '${spicetify}' config extensions`));
if (!enabled) console.log(ps(`& '${spicetify}' config extensions streamdeck-bridge.js`));
// "spicetify apply" restarts Spotify, so only do it when something changed.
if (changed || !enabled) {
	try {
		console.log(ps(`& '${spicetify}' apply`));
	} catch (e) {
		// Remove the copy so the next run sees a change and applies again, instead of "already up to date".
		fs.rmSync(target, { force: true });
		const out = `${e.stdout ?? ""}${e.stderr ?? ""}`.replace(/\x1b\[[0-9;]*m/g, "").trim();
		console.error(out || String(e));
		console.error(
			"\nspicetify apply failed. If Spotify updated itself, run `spicetify backup apply` in PowerShell, then run this again.",
		);
		process.exit(1);
	}
	console.log("Spotify bridge updated; Spotify restarted.");
} else console.log("Spotify bridge already up to date; Spotify left alone.");
