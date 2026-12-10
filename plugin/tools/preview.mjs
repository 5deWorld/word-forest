#!/usr/bin/env node
/**
 * 开发预览页：把 src/ 的模块拼成一页 HTML，在浏览器里看面板长什么样。
 *
 * 不依赖思源 —— require("siyuan") 用一个假的 API 顶替，所以面板里「选目录」这类
 * 真要调内核接口的功能在预览页里点不动；看渲染、看交互、看配色足够。
 *
 * 用法：node tools/preview.mjs   → 生成 preview.html（已 gitignore，不进仓库）
 */
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {wrapModules} from "./registry.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src");

const {code} = wrapModules({srcDir, entry: "panel.js", exposeRequire: true});
const css = readFileSync(join(srcDir, "style.css"), "utf8");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>词林 · 面板预览（开发用）</title>
<style>
${css}
/* ---- 预览页自己的壳：模拟侧栏面板的宽度，并给一份浅色主题变量 ---- */
:root {
    --b3-theme-surface: #fff;
    --b3-theme-surface-light: #f3f4f6;
    --b3-theme-background: #fbfbfa;
    --b3-theme-on-surface: #1f2328;
    --b3-theme-on-surface-light: #6b7280;
    --b3-border-color: #e3e4e6;
    --b3-theme-primary: #3572f0;
    --b3-theme-on-primary: #fff;
    --b3-theme-primary-light: #5b8ff5;
    --b3-theme-primary-lightest: #e8f0fe;
    --b3-theme-success: #3f9b52;
    --b3-theme-secondary: #8a8f98;
    --b3-theme-on-secondary: #fff;
    --b3-theme-error: #d1242f;
    --b3-font-size: 13px;
}
body { margin: 0; background: #f6f7f8; }
#host {
    width: 380px;
    min-height: 100vh;
    box-sizing: border-box;
    background: var(--b3-theme-surface);
    border-right: 1px solid #ddd;
}
</style>
</head>
<body>
<div id="host"></div>
<script>
/* 假的思源插件 API：预览页只需要面板能画出来 */
window.require = function (id) {
    if (id === "siyuan") {
        return {
            Plugin: function () {},
            Dialog: function () {
                this.element = {querySelector: function () { return null; }};
                this.destroy = function () {};
            },
            showMessage: function (m) { console.log("[showMessage]", m); },
            openTab: function (o) { console.log("[openTab]", JSON.stringify(o)); },
            fetchSyncPost: async function () { return {code: 0, data: {}}; },
        };
    }
    throw new Error("预览页不支持的模块：" + id);
};
</script>
<script>
${code}
</script>
<script>
(function () {
    var panel = window.__require("./panel.js");
    var store = {
        data: {
            cards: {},
            garden: null,
            settings: {autoPage: true, pageSize: 0, aerial: true, aerialK: 1, lod: true, mycelium: true},
        },
        load: async function () {},
        save: async function () {},
    };
    var p = panel.createPanel({store: store, app: {}});
    p.mount(document.getElementById("host"));
    window.__panel = p;
    /* #detail：模拟点第一棵树，验证详情视图（无头截图用） */
    if (location.hash === "#detail") {
        var first = document.querySelector(".wf-hot");
        if (first) {
            first.click();
        }
    }
})();
</script>
</body>
</html>
`;

writeFileSync(join(root, "preview.html"), html, "utf8");
console.log("[preview] 已生成 preview.html（" + html.split("\n").length + " 行）");
