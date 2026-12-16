#!/usr/bin/env node
/**
 * 跑全部测试。零依赖，直接用 node。
 *
 *   node tests/run.mjs
 *
 * 顺序有讲究：先确认 core.js 与原型一致，再测解析器（词卡 → 形态参数的上游），
 * 然后测「种下」与面板流程（解析结果 → 插件状态），最后测林分视图、拼接产物与打包。
 */
import {spawnSync} from "node:child_process";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const files = [
    "core-parity.mjs",
    "parser.test.mjs",
    "plant.test.mjs",
    "watch.test.mjs",
    "srs.test.mjs",
    "growth.test.mjs",
    "flashcard.test.mjs",
    "pin.test.mjs",
    "sync.test.mjs",
    "panel.test.mjs",
    "stand.test.mjs",
    "bundle.test.mjs",
    "pack.test.mjs",
];

let failed = 0;
for (const f of files) {
    const r = spawnSync(process.execPath, [join(here, f)], {stdio: "inherit"});
    if (r.status !== 0) {
        failed++;
    }
}

console.log("");
if (failed) {
    console.error("有 " + failed + " 个测试文件失败");
    process.exit(1);
}
console.log("全部测试通过（" + files.length + " 个文件）");
