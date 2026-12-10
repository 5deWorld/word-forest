#!/usr/bin/env node
/**
 * 从原型 prototype/tree-generator.html 生成 plugin/src/core.js。
 *
 * 为什么要"生成"而不是手抄：
 *   · 原型是单文件、零依赖的试验场，会继续改；手抄一遍就永远对不上。
 *   · 这里按标记切片、原样搬运，原型改完重新跑一遍即可同步，不会抄错。
 *
 * 切的是脚本里「与界面无关」的那一段：
 *   0 工具 / 1 素材库 / 2 色板 / 2b 空气透视 / 3 骨架 / 3b 树干 / 4 叶片摆位 /
 *   5 单树生成器 / 5b 森林生成器 / 6 渲染器 / 7 词卡预设 / 8 视图模型 /
 *   8b 森林视图 / 8c 仓库视图（到 viewStore 结束为止）
 * 不切的是原型自己的界面（第 9 节 UI）以及 pickFruit / doWater / doFert ——
 * 那三个函数直接读写原型的 state / syncUI / render，插件会有自己的状态层。
 *
 * 用法：node tools/extract-core.mjs [--check]
 *   --check  只比对，不写文件（CI / 提交前自检用）
 */
import {readFileSync, writeFileSync, existsSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const protoPath = join(pluginDir, "..", "prototype", "tree-generator.html");
const outPath = join(pluginDir, "src", "core.js");

const html = readFileSync(protoPath, "utf8");
const lines = html.split(/\r?\n/);

const fail = (msg) => {
    console.error("[extract-core] " + msg);
    process.exit(1);
};

/* ---------- 定位脚本 ---------- */
const scriptStart = lines.findIndex((l) => l.trim() === "<script>");
const scriptEnd = lines.findIndex((l) => l.trim() === "</script>");
if (scriptStart < 0 || scriptEnd < 0 || scriptEnd <= scriptStart) {
    fail("在原型里找不到 <script> ... </script>");
}
const script = lines.slice(scriptStart + 1, scriptEnd);

/* ---------- 起点：'use strict' ---------- */
const start = script.findIndex((l) => l.trim() === "'use strict';");
if (start < 0) {
    fail("找不到脚本起点的 'use strict';");
}

/* ---------- 终点：viewStore 函数的收尾右花括号 ---------- */
const viewStoreAt = script.findIndex((l) => l.startsWith("function viewStore(S){"));
if (viewStoreAt < 0) {
    fail("找不到 function viewStore(S){ —— 仓库视图的边界变了，请人工确认切点");
}
let end = -1;
for (let i = viewStoreAt + 1; i < script.length; i++) {
    if (script[i] === "}") {
        end = i;
        break;
    }
}
if (end < 0) {
    fail("viewStore 没有以顶格 } 结束，请人工确认切点");
}

/* ---------- 导出清单：沿用原型脚本末尾那一行 module.exports ---------- */
const exportLine = script.find((l) => l.startsWith("if(typeof module!=='undefined')module.exports="));
if (!exportLine) {
    fail("找不到原型末尾的 module.exports 清单");
}
const exportsExpr = exportLine.replace(/^if\(typeof module!=='undefined'\)module\.exports=/, "").replace(/;\s*$/, "");

/* ---------- 原型导出清单之外、插件还需要的成员 ----------
   原型的导出清单只照顾它自己的界面；插件要自己拼视图模型（用户的词不是原型的预设 WORDS），
   所以还需要渲染器和一批纯工具函数。 */
const EXTRA_EXPORTS = [
    "buildSVG", "drawCanvas",                  // 渲染器（原型只在 render() 里用，没导出）
    "dstr", "ellipse", "circle", "xf",         // 路径构造
    "mix", "hex2rgb", "clamp", "lerp", "r2",   // 颜色 / 数值
    "hashStr", "mulberry32",                   // 确定性随机
    "stageName",                               // 生长阶段名
    "STAGES", "LEAF_STEPS",                    // 生长阶段 / 叶量档位的取值表
];
for (const name of EXTRA_EXPORTS) {
    const re = new RegExp("^(function|const) " + name + "[=(]");
    if (!script.some((l) => re.test(l))) {
        fail("原型里找不到 " + name + " —— 它改名或被删了，请更新 EXTRA_EXPORTS");
    }
}

/* ---------- 组装 ---------- */
const body = script.slice(start, end + 1).join("\n");
const header = [
    "/**",
    " * core.js —— 由 tools/extract-core.mjs 从 prototype/tree-generator.html 自动生成。",
    " *",
    " * 请不要手改这个文件：改原型，然后重新跑 `node tools/extract-core.mjs`。",
    " *",
    " * 内容 = 原型脚本里与界面无关的部分（工具 / 素材 / 色板 / 骨架 / 树干 / 叶片摆位 /",
    " * 两套生成器 / 渲染器 / 词卡预设 / 视图模型 / 两个布局求解器 / 森林视图 / 仓库视图）。",
    " * 生成器只输出「图元列表」，与渲染后端无关；渲染器（buildSVG / drawCanvas）另算。",
    " */",
    "",
].join("\n");

/* 在原型的导出清单末尾补上 EXTRA_EXPORTS（清单形如 {a,b,c}） */
if (!/\}\s*$/.test(exportsExpr)) {
    fail("原型末尾的 module.exports 清单不是以 } 结尾，格式变了");
}
const mergedExports = exportsExpr.replace(/\}\s*$/, "," + EXTRA_EXPORTS.join(",") + "}");

const out = header + body + "\n\nmodule.exports = " + mergedExports + ";\n";

if (process.argv.includes("--check")) {
    if (!existsSync(outPath)) {
        fail("src/core.js 还不存在");
    }
    const cur = readFileSync(outPath, "utf8");
    if (cur !== out) {
        fail("src/core.js 与原型不一致 —— 请重新运行 node tools/extract-core.mjs");
    }
    console.log("[extract-core] 一致（" + out.split("\n").length + " 行）");
    process.exit(0);
}

writeFileSync(outPath, out, "utf8");
console.log(
    "[extract-core] 已生成 src/core.js：" +
    (end - start + 1) + " 行源码（原型脚本第 " + (scriptStart + 1 + start + 1) +
    "–" + (scriptStart + 1 + end + 1) + " 行）",
);
