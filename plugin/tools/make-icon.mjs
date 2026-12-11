/**
 * 生成词林插件图标（一棵小树苗）。
 * 纯色块扁平矢量，配色取自 src/core.js 的固定色板（设计 §9.6：插画用固定色板）。
 * 输出：plugin/icon.svg（矢量源） + plugin/icon.png（打包用） + <root>/icon.png（README / 集市用）。
 * 运行：node plugin/tools/make-icon.mjs
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, "..");
const ROOT = path.resolve(PLUGIN, "..");

/* ---- 色板（与 core.js 一致） ---- */
const C = {
    bg: "#cfe2ea",       // 天空淡蓝（同 ATMOS.haze，§9.6 空气色）
    shadow: "#a9c3cf",   // 淡蓝底上的落地投影
    soilTop: "#b08c66", soilSide: "#8c6a48", soilShade: "#8a6a4a",
    trunk: "#6b4a35", trunkDark: "#4f3526",
    leafDark: "#3f8a4b", leafMid: "#5db25e", leafBright: "#8fd982",
    grass: "#86b05a", stone: "#b8b2a6",
};

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${C.bg}"/>

  <ellipse cx="256" cy="446" rx="168" ry="26" fill="${C.shadow}"/>

  <path d="M101 418 A155 34 0 0 0 411 418 L411 446 A155 34 0 0 1 101 446 Z" fill="${C.soilSide}"/>
  <ellipse cx="256" cy="418" rx="155" ry="34" fill="${C.soilTop}"/>
  <ellipse cx="256" cy="420" rx="92" ry="16" fill="${C.soilShade}"/>

  <path d="M150 420 q10 -26 20 0 M364 418 q9 -24 18 0" fill="none" stroke="${C.grass}" stroke-width="7" stroke-linecap="round"/>
  <ellipse cx="188" cy="424" rx="9" ry="4" fill="${C.stone}"/>
  <ellipse cx="330" cy="427" rx="6" ry="3" fill="${C.stone}"/>

  <path d="M249 420 C249 378 251 332 253 298 L259 298 C257 332 259 378 263 420 Z" fill="${C.trunk}"/>
  <path d="M256 420 L263 420 C259 378 257 332 259 298 L256 298 Z" fill="${C.trunkDark}"/>

  <path d="M254 302 C205 298 166 273 148 230 C196 240 238 266 254 302 Z" fill="${C.leafDark}"/>
  <path d="M258 302 C307 298 346 273 364 230 C316 240 274 266 258 302 Z" fill="${C.leafMid}"/>
  <path d="M258 300 C300 294 328 274 344 246 C312 254 280 272 258 300 Z" fill="${C.leafBright}"/>

  <path d="M256 300 C234 266 234 222 256 188 C278 222 278 266 256 300 Z" fill="${C.leafBright}"/>
  <path d="M256 296 C244 268 244 234 256 208 C268 234 268 268 256 296 Z" fill="${C.leafMid}"/>
</svg>
`;

const svgPath = path.join(PLUGIN, "icon.svg");
const pluginPng = path.join(PLUGIN, "icon.png");   // 打进 package.zip，思源从插件目录读
const rootPng = path.join(ROOT, "icon.png");       // README 顶部展示 + SiYuan 集市从仓库根读
const pngPath = pluginPng;
fs.writeFileSync(svgPath, svg, "utf8");

const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:${C.bg}}svg{display:block}</style></head><body>${svg}</body></html>`;
const htmlPath = path.join(PLUGIN, "icon.html");
fs.writeFileSync(htmlPath, html, "utf8");

const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const chrome = candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!chrome) {
    console.error("未找到 Chrome/Edge，SVG 已生成：" + svgPath);
    process.exit(2);
}
execFileSync(chrome, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--screenshot=" + pngPath,
    "--window-size=512,512",
    "--force-device-scale-factor=1",
    "file:///" + htmlPath.replace(/\\/g, "/"),
], {stdio: "ignore"});
fs.unlinkSync(htmlPath);

fs.copyFileSync(pluginPng, rootPng);
const kb = fs.statSync(pluginPng).size / 1024;
console.log("已生成矢量源：" + svgPath);
console.log("已生成插件图标：" + pluginPng + "（" + kb.toFixed(1) + " KB，512×512）");
console.log("已同步到仓库根：" + rootPng);
