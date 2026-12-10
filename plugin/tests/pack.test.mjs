/**
 * 打包（tools/pack.mjs）的测试。
 *
 * 思源的交付物是 package.zip：集市与「手动安装插件」都只认它。zip 写错了不会立刻报错，
 * 而是插件装不上或集市拒收，所以这里**真的把包读回来**逐项校验：
 * 结构签名、CRC、条目清单、字节一致。
 *
 * 运行：node tests/pack.test.mjs
 */
import {readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";
import {createZip, readZip, crc32, collectFiles, packDir, FIXED_TIME} from "../tools/pack.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");

let pass = 0;
const fails = [];
const check = (name, fn) => {
    try {
        fn();
        pass++;
    } catch (e) {
        fails.push(name + " —— " + e.message);
    }
};
const assert = (cond, msg) => {
    if (!cond) {
        throw new Error(msg);
    }
};
const eq = (a, b, msg) => assert(a === b, msg + "（实际 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）");

/* ---------- CRC32 ---------- */
check("CRC32：空输入为 0", () => {
    eq(crc32(Buffer.alloc(0)), 0, "空缓冲的 CRC");
});

check("CRC32：与标准测试向量一致（\"123456789\" → 0xCBF43926）", () => {
    eq(crc32(Buffer.from("123456789", "utf8")), 0xCBF43926, "标准向量");
});

/* ---------- 往返 ---------- */
check("往返：条目名与内容原样读回", () => {
    const entries = [
        {name: "plugin.json", data: Buffer.from("{\"name\":\"word-forest\"}", "utf8")},
        {name: "index.js", data: Buffer.from("console.log(1)\n".repeat(500), "utf8")},
    ];
    const back = readZip(createZip(entries));
    eq(back.length, 2, "条目数");
    eq(back[0].name, "plugin.json", "第 1 项名字");
    assert(back[1].data.equals(entries[1].data), "index.js 内容应逐字节一致");
});

check("往返：中文与二进制内容都原样读回", () => {
    const bin = Buffer.from([0, 1, 2, 253, 254, 255]);
    const entries = [
        {name: "README.md", data: Buffer.from("词林 —— 在思源里种一片词林\n", "utf8")},
        {name: "icon.png", data: bin},
    ];
    const back = readZip(createZip(entries));
    assert(back[0].data.equals(entries[0].data), "中文内容应一致");
    assert(back[1].data.equals(bin), "二进制内容应一致");
});

check("往返：空文件也能打包读回", () => {
    const back = readZip(createZip([{name: "empty.txt", data: Buffer.alloc(0)}]));
    eq(back.length, 1, "条目数");
    eq(back[0].data.length, 0, "空文件长度");
});

check("可复现：固定时间戳下同样的输入产出逐字节相同的 zip", () => {
    const entries = [{name: "a.txt", data: Buffer.from("hello", "utf8")}];
    assert(createZip(entries, FIXED_TIME).equals(createZip(entries, FIXED_TIME)),
        "两次打包应完全相同");
});

check("读回：损坏的包会抛错而不是静默通过", () => {
    const zip = createZip([{name: "a.txt", data: Buffer.from("hello world", "utf8")}], FIXED_TIME);
    const broken = Buffer.from(zip);
    broken[broken.length - 30] ^= 0xFF;   // 破坏中央目录里的 CRC 附近字节
    let threw = false;
    try {
        readZip(broken);
    } catch (e) {
        threw = true;
    }
    assert(threw, "被破坏的 zip 应抛错");
});

/* ---------- 目录打包 ---------- */
check("目录打包：包含官方要求的必备文件", () => {
    const {names} = collectFiles(pluginDir);
    ["plugin.json", "index.js", "index.css"].forEach((n) => {
        assert(names.includes(n), "包里应含 " + n);
    });
});

check("目录打包：readme 字段声明的文件都在包里", () => {
    const manifest = JSON.parse(readFileSync(join(pluginDir, "plugin.json"), "utf8"));
    const {names} = collectFiles(pluginDir);
    for (const f of Object.values(manifest.readme || {})) {
        assert(names.includes(f), "readme 声明的 " + f + " 应在包里");
    }
});

check("目录打包：条目平铺在根目录，没有多余层级", () => {
    const back = readZip(packDir(pluginDir));
    for (const e of back) {
        assert(!e.name.includes("\\"), "条目名不应含反斜杠：" + e.name);
        assert(!e.name.startsWith("/") && !e.name.includes(".."), "条目名不应越界：" + e.name);
        assert(!e.name.startsWith("word-forest/"), "不应套一层插件名目录：" + e.name);
    }
});

check("目录打包：包内文件与磁盘逐字节一致", () => {
    const back = readZip(packDir(pluginDir));
    for (const e of back) {
        const onDisk = readFileSync(join(pluginDir, e.name));
        assert(e.data.equals(onDisk), e.name + " 包内与磁盘不一致");
    }
});

check("目录打包：包内 plugin.json 是合法 JSON 且 name 与目录约定一致", () => {
    const back = readZip(packDir(pluginDir));
    const manifest = JSON.parse(back.find((e) => e.name === "plugin.json").data.toString("utf8"));
    eq(manifest.name, "word-forest", "插件名");
    assert(/^\d+\.\d+\.\d+$/.test(manifest.version), "版本号应符合 semver：" + manifest.version);
});

check("目录打包：缺文件时报错，而不是打出残包", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-pack-"));
    try {
        writeFileSync(join(dir, "plugin.json"), JSON.stringify({
            name: "x", version: "0.0.1", readme: {default: "README.md"},
        }), "utf8");
        let threw = false;
        try {
            collectFiles(dir);
        } catch (e) {
            threw = /缺文件/.test(e.message);
        }
        assert(threw, "缺少 index.js / index.css / README.md 时应报「缺文件」");
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
});

/* ---------- 产物 ---------- */
check("产物：磁盘上的 package.zip 与当前 src/ 重新打包的结果一致", () => {
    const zipPath = join(pluginDir, "package.zip");
    assert(existsSync(zipPath), "package.zip 不存在 —— 先跑 node build.mjs");
    assert(readFileSync(zipPath).equals(packDir(pluginDir)), "package.zip 不是最新 —— 重新跑 node build.mjs");
});

check("产物：package.zip 里的 index.js 就是磁盘上那份构建产物", () => {
    const back = readZip(readFileSync(join(pluginDir, "package.zip")));
    const js = back.find((e) => e.name === "index.js");
    assert(js, "包里应含 index.js");
    assert(js.data.equals(readFileSync(join(pluginDir, "index.js"))), "包内 index.js 与磁盘不一致");
});

/* ---------- 汇总 ---------- */
console.log("打包（package.zip）：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
