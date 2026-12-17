/**
 * 生成项目预览图（离屏渲染 + Chrome 无头截图）。
 *
 * 预览图不是另画的插画 —— 它直接调用插件自己的 core.js 渲染：
 *   · 林分全景：buildStand + buildSVG（和用户面板里看到的一模一样）
 *   · 成长阶段：generateTree 按 STAGES 的真实 growth/leafAmount 生成
 * 这样设计图和数据驱动的真实输出永远一致。
 *
 * 用法：
 *   node plugin/tools/make-preview.mjs [输出目录]
 * 默认输出到项目根目录。产物：preview.png（另留 preview.html 便于重截）。
 * 需要本机有 Chrome（Program Files 下自动探测，或设 CHROME_PATH）。
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, "..");
const ROOT = path.resolve(PLUGIN, "..");

/* ---------- 1. document 桩：把 buildSVG 的输出序列化成纯 SVG 字符串 ---------- */
const {ser} = require(path.join(HERE, "_svgstub.cjs"));
const core = require(path.join(PLUGIN, "src", "core.js"));
const {buildStand} = require(path.join(PLUGIN, "src", "stand.js"));
const {emptyCard} = require(path.join(PLUGIN, "src", "cards.js"));

/* ---------- 2. 造一片有成长层次的词林 ----------
   真实词库目前全是幼苗，预览里用预设词表的形态参数铺出成长差异，
   展示「长成后是什么样」。词序与面板一致（A→Z 由 buildStand 内部排）。 */
const stagePlan = [
    {stage: "成材", leafTier: "full", n: 6},
    {stage: "大树", leafTier: "dense", n: 7},
    {stage: "小树", leafTier: "normal", n: 8},
    {stage: "幼苗", leafTier: "sparse", n: 10},
    {stage: "发芽", leafTier: "zero", n: 13},
];
const cards = [];
let di = 0;
for (const plan of stagePlan) {
    for (let i = 0; i < plan.n; i++) {
        const w = core.WORDS[di % core.WORDS.length];
        const c = emptyCard(w.w || w.word || "w" + di, "preview-" + di);
        /* 把预设词的形态参数灌进词卡，dimsOf 的指纹只认这些字段 */
        const p = core.wordParams(w);
        Object.assign(c, {
            pos: p.skeleton, syl: p.syllables, root: p.root, etym: p.etym,
            affix: p.affix, phyl: p.phyl, graft: p.graft,
            fn: p.fruits || 0, fo: p.fruitKind || 0,
            stage: plan.stage, leafTier: plan.leafTier,
        });
        cards.push(c);
        di++;
    }
}

/* 林分全景：宽度撑满，高度固定 —— 就是面板里那片铺满的林子 */
const forest = buildStand(cards, {
    width: 1200, height: 430, autoPage: false, pageSize: cards.length, page: 1,
    aerial: true, lod: true, mycelium: true,
});
const forestSVG = ser(core.buildSVG(forest, {merge: true}));

/* ---------- 3. 成长阶段对比：同一棵树从发芽到成材 ---------- */
const stages = [
    {name: "发芽", growth: 0, leafAmount: 0},
    {name: "幼苗", growth: 0.22, leafAmount: 0.25},
    {name: "小树", growth: 0.5, leafAmount: 0.5},
    {name: "大树", growth: 0.75, leafAmount: 0.75},
    {name: "成材", growth: 1, leafAmount: 1},
    {name: "逾期", growth: 0.8, leafAmount: 0.75, wither: 0.45},
];
const GROW_W = 220, GROW_H = 240;
const stageCards = stages.map((st, i) => {
    const base = core.WORDS[i % core.WORDS.length];
    const p = Object.assign(core.wordParams(base), {
        growth: st.growth, leafAmount: st.leafAmount, wither: st.wither || 0,
        lod: "detail", withSoil: false, decor: false,
    });
    const t = core.generateTree(p);
    /* 让每棵树在格子里居中、按高度自适应缩放 */
    const bw = t.bounds.maxX - t.bounds.minX;
    const bh = -t.bounds.minY;
    const sc = Math.min(2.2, 150 / Math.max(1, bh), 150 / Math.max(1, bw));
    const x = GROW_W / 2 - (t.bounds.minX + bw / 2) * sc;
    const y = GROW_H - 34;
    const model = {
        w: GROW_W, h: GROW_H, ground: [], mycelium: [],
        trees: [Object.assign({}, t, {x, y, scale: sc, opacity: 1})],
    };
    return {
        name: st.name,
        word: base.w || base.word,
        svg: ser(core.buildSVG(model, {merge: true})),
    };
}).map((s) => `
      <div class="stage">
        <div class="stage-art">${s.svg}</div>
        <div class="stage-name">${s.name}</div>
        <div class="stage-word">${s.word}</div>
      </div>`).join("");

/* ---------- 4. 组装画廊式 HTML ---------- */
const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>词林 · 预览</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #fbfaf7; color: #2b2b2b;
    font-family: -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { width: 1200px; margin: 0 auto; padding: 40px 0 48px; }
  .hero { text-align: center; margin-bottom: 28px; }
  .logo { font-size: 42px; font-weight: 800; letter-spacing: 2px; color: #2f6b3a; }
  .slogan { margin-top: 10px; font-size: 17px; color: #6b6b6b; }
  .card { background: #fff; border: 1px solid #e8e6df; border-radius: 14px;
    overflow: hidden; box-shadow: 0 6px 22px rgba(0,0,0,0.05); margin-bottom: 28px; }
  .card-h { padding: 14px 20px; border-bottom: 1px solid #efede6;
    display: flex; align-items: baseline; gap: 12px; }
  .card-h b { font-size: 16px; }
  .card-h span { font-size: 13px; color: #999; }
  .forest svg { display: block; width: 100%; height: auto; }
  .stages { display: grid; grid-template-columns: repeat(6, 1fr); }
  .stage { text-align: center; padding: 10px 6px 16px; border-right: 1px solid #f0efe9; }
  .stage:last-child { border-right: 0; }
  .stage-art svg { display: block; width: 100%; height: auto; }
  .stage-name { margin-top: 4px; font-weight: 700; font-size: 15px; color: #2f6b3a; }
  .stage-word { margin-top: 2px; font-size: 12px; color: #999; }
  .foot { text-align: center; font-size: 12px; color: #aaa; margin-top: 8px; }
</style></head><body>
<div class="wrap">
  <div class="hero">
    <div class="logo">词 林</div>
    <div class="slogan">在思源里种一片词林：每个单词是一棵树，复习是浇水，逾期会落叶枯萎。</div>
  </div>

  <div class="card">
    <div class="card-h"><b>林分视图</b><span>一屏铺满整块面板 · 单词按 A→Z 排布 · 悬停看词，点击进详情</span></div>
    <div class="forest">${forestSVG}</div>
  </div>

  <div class="card">
    <div class="card-h"><b>成长阶段</b><span>浇水与施肥推进阶段 · 五阶段与五档叶量一一对应，逾期落叶</span></div>
    <div class="stages">${stageCards}</div>
  </div>

  <div class="foot">数据与树形均由 word-forest 插件的渲染内核生成 · GitHub: 5deWorld/word-forest</div>
</div>
</body></html>`;

/* ---------- 5. 落地 HTML + Chrome 无头截图 ---------- */
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : ROOT;
fs.mkdirSync(outDir, {recursive: true});
const htmlPath = path.join(PLUGIN, "preview.html");
const pngPath = path.join(outDir, "preview.png");
fs.writeFileSync(htmlPath, html, "utf8");

const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const chrome = candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!chrome) {
    console.error("未找到 Chrome/Edge，预览 HTML 已生成：" + htmlPath);
    process.exit(2);
}
execFileSync(chrome, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--screenshot=" + pngPath,
    "--window-size=1200,1080",
    "--force-device-scale-factor=1",
    "file:///" + htmlPath.replace(/\\/g, "/"),
], {stdio: "ignore"});

const kb = fs.statSync(pngPath).size / 1024;
console.log("已生成预览图：" + pngPath + "（" + kb.toFixed(1) + " KB）");
