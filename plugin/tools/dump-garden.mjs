#!/usr/bin/env node
/**
 * 开发工具：对着**正在运行的思源**跑一遍真实的解析流程，把统计与异常打出来。
 *
 * 走的是和插件完全相同的那条路 —— src/api.js + src/parser.js 的 scanGarden()，
 * 只是把 require("siyuan") 换成一个直连本机内核的 fetch 桩。所以它验证的不只是
 * 解析逻辑，SQL 取数、分页、引用统计也一起验了。
 *
 * 用法：
 *   node tools/dump-garden.mjs                       # 默认扫「领域」笔记本的 /英语/单词
 *   node tools/dump-garden.mjs <notebookId> <path>   # 指定园目录
 *   node tools/dump-garden.mjs --json                # 额外把词卡写到 garden-dump.json
 *
 * 需要思源开着，且本机 127.0.0.1:6806 可访问（免 token）。
 */
import Module from "node:module";
import {writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

const BASE = process.env.SIYUAN_API || "http://127.0.0.1:6806";

/* 把 require("siyuan") 换成直连内核的桩，其余模块照常加载 */
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === "siyuan") {
        return {
            fetchSyncPost: async (url, data) => {
                const res = await fetch(BASE + url, {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify(data || {}),
                });
                return res.json();
            },
        };
    }
    return origLoad.apply(this, arguments);
};

const parser = require(join(pluginDir, "src", "parser.js"));

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const wantJson = process.argv.includes("--json");
const notebook = args[0] || "20260203172324-fz7sd60";   // 领域
const path = args[1] || "/20260205141503-75nw2ad/20251231145129-qwrg8je.sy"; // /英语/单词

const t0 = Date.now();
let result;
try {
    result = await parser.scanGarden(notebook, path);
} catch (e) {
    console.error("扫描失败：" + e.message);
    process.exit(1);
}
const ms = Date.now() - t0;

const {cards, stats, diags} = result;
const list = Object.values(cards);

console.log("=== 词林解析报告 ===");
console.log("园目录：" + notebook + " " + path);
console.log("耗时：" + ms + " ms");
console.log("");
console.log("文档 " + stats.docs + " → 词卡 " + stats.cards
    + "（单词 " + stats.words + " / 短语 " + stats.phrases + " / 专名 " + stats.properNouns + "）");
console.log("跳过：" + JSON.stringify(stats.skipped));
console.log("无标签 " + stats.noTag + " · 词性靠默认 " + stats.noPos + " · 3 字母及以下 " + stats.shortCards);
console.log("引用：被引用的卡 " + stats.withRefs + " 张，共 " + stats.totalRefs + " 次");
console.log("连边：" + stats.links.total + " 条 " + JSON.stringify(stats.links.byKind)
    + "，撞不上的关系词 " + stats.links.unresolved + " 个");
console.log("格式漂移：未知小节 " + stats.unknownSections + " 个（涉及 " + stats.cardsWithExtra + " 张卡）"
    + " · 靠包含匹配 " + stats.looseHits + " 张 · 靠内容特征救回 " + stats.rescuedHits + " 张");
console.log("字段缺失：" + Object.entries(stats.fieldMissing).filter(([, n]) => n).map(([k, n]) => k + " " + n).join(" · "));

if (stats.duplicates.length) {
    console.log("");
    console.log("疑似重复（只留第一张）：");
    for (const d of stats.duplicates) {
        console.log("  " + d.title + "  " + d.id + "  与 " + d.sameAs + " 重复");
    }
}

const withExtra = list.filter((c) => c.extra && c.extra.length);
if (withExtra.length) {
    const titles = new Map();
    for (const c of withExtra) {
        for (const e of c.extra) {
            titles.set(e.title, (titles.get(e.title) || 0) + 1);
        }
    }
    console.log("");
    console.log("没认出来的小节（已原样收进 card.extra）：");
    for (const [t, n] of [...titles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) {
        console.log("  " + n + " × " + t);
    }
}

const defaults = list.filter((c) => diags[c.id].posSrc === "default");
if (defaults.length) {
    console.log("");
    console.log("词性只能退回默认的卡（前 20）：");
    for (const c of defaults.slice(0, 20)) {
        console.log("  " + c.word + "  " + c.id);
    }
}

const loose = list.filter((c) => Object.values(diags[c.id].fieldHow).includes("loose"));
if (loose.length) {
    console.log("");
    console.log("靠包含匹配认出栏位的卡（前 20）：");
    for (const c of loose.slice(0, 20)) {
        console.log("  " + c.word + "  " + JSON.stringify(diags[c.id].fieldHow));
    }
}

const unresolved = new Map();
for (const c of list) {
    for (const u of diags[c.id].unresolved) {
        const k = u.word.toLowerCase();
        unresolved.set(k, (unresolved.get(k) || 0) + 1);
    }
}
console.log("");
console.log("撞不上标题的关系词（共 " + unresolved.size + " 个不同的，前 30）：");
console.log("  " + [...unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)
    .map(([w, n]) => w + (n > 1 ? "×" + n : "")).join(" · "));

if (wantJson) {
    const out = join(pluginDir, "garden-dump.json");
    writeFileSync(out, JSON.stringify({stats, cards}, null, 1), "utf8");
    console.log("");
    console.log("已写出 " + out);
}
