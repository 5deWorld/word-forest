#!/usr/bin/env node
/**
 * 零依赖拼接：把 src/ 下的多个 CommonJS 模块包进一个模块注册表，
 * 输出思源要求的单个 index.js（外加 index.css）。
 *
 * 为什么要这么做：
 *   思源前端插件只加载 index.js 这一个文件（内核 kernel/model/plugin.go 只读
 *   pluginDir/index.js 与 index.css），并且插件代码是被
 *   `(function(require, module, exports){ ... })` 包起来 eval 的 ——
 *   其中的 require 只认 "siyuan"（返回插件 API），其余走 Electron 的 window.require，
 *   **插件目录内的相对 require 不可用**。
 *   所以多文件开发必须自己拼。这里不引入任何打包器/依赖，只做一件事：包一层注册表
 *   （实现见 tools/registry.mjs，与开发预览页共用）。
 *
 * 用法：node build.mjs [--check]
 *   --check  只比对，不写文件（index.js / index.css / package.zip 都要与 src/ 一致）
 */
import {readFileSync, writeFileSync, existsSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {wrapModules} from "./tools/registry.mjs";
import {packDir} from "./tools/pack.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const srcDir = join(root, "src");
const CSS_ENTRY = "style.css";

const fail = (msg) => {
    console.error("[build] " + msg);
    process.exit(1);
};

const banner = `/**
 * word-forest —— 思源插件「词林」的构建产物。
 *
 * 由 build.mjs 从 src/ 拼接生成，请不要手改；
 * 改 src/ 下的源码，然后运行 \`node build.mjs\`。
 *
 * 结构：每个 src/*.js 被包成一个模块，登记进 __mods；
 * require("./x.js") 走注册表，require("siyuan") 走思源注入的 require。
 */`;

const {code: js, files} = wrapModules({srcDir, entry: "main.js", banner, exportEntry: true});

/* ---------- index.css ---------- */
const cssPath = join(srcDir, CSS_ENTRY);
const css = existsSync(cssPath) ? readFileSync(cssPath, "utf8") : "";

const outJs = join(root, "index.js");
const outCss = join(root, "index.css");
const outZip = join(root, "package.zip");

/* package.zip：思源的交付物。集市与「手动安装插件」都只认这个包。
   注意它必须基于**已经写好的** index.js / index.css 打包 —— 先打后写会打进旧产物。 */
if (process.argv.includes("--check")) {
    let ok = true;
    if (!existsSync(outJs) || readFileSync(outJs, "utf8") !== js) {
        console.error("[build] index.js 与 src/ 不一致 —— 请重新运行 node build.mjs");
        ok = false;
    }
    if (!existsSync(outCss) || readFileSync(outCss, "utf8") !== css) {
        console.error("[build] index.css 与 src/style.css 不一致 —— 请重新运行 node build.mjs");
        ok = false;
    }
    if (!ok) {
        process.exit(1);
    }
    if (!existsSync(outZip) || !readFileSync(outZip).equals(packDir(root))) {
        console.error("[build] package.zip 不是最新 —— 请重新运行 node build.mjs");
        process.exit(1);
    }
    console.log("[build] 一致（" + files.length + " 个模块）");
    process.exit(0);
}

writeFileSync(outJs, js, "utf8");
writeFileSync(outCss, css, "utf8");
const zip = packDir(root);
writeFileSync(outZip, zip);
console.log("[build] 已生成 index.js（" + files.length + " 个模块，" + js.split("\n").length + " 行）");
console.log("[build] 已生成 index.css（" + css.split("\n").length + " 行）");
console.log("[build] 已生成 package.zip（" + (zip.length / 1024).toFixed(1) + " KB）");
