/**
 * core.js 与原型的一致性测试。
 *
 * core.js 是从 prototype/tree-generator.html 切片生成的；这里要证明的是
 * 「生成出来的东西和原型一模一样」—— 同一批参数下逐字节相同。
 * 否则插件里的树会悄悄和原型长得不一样，而没人发现。
 *
 * 运行：node tests/core-parity.mjs
 */
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const protoPath = join(pluginDir, "..", "prototype", "tree-generator.html");
const require = createRequire(import.meta.url);

/* ---------- 载入原型（与 core.js 各自独立的一份实例） ---------- */
const loadPrototype = () => {
    const html = readFileSync(protoPath, "utf8");
    const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const mod = {exports: {}};
    new Function("module", "exports", code)(mod, mod.exports);
    return mod.exports;
};

const P = loadPrototype();
const C = require(join(pluginDir, "src", "core.js"));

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
const same = (a, b, what) => {
    const sa = JSON.stringify(stable(a));
    const sb = JSON.stringify(stable(b));
    if (sa !== sb) {
        throw new Error(what + " 不一致（长度 " + sa.length + " / " + sb.length + "）");
    }
};
/** 剔除每次运行都会变的字段：stats.ms 是生成耗时，不是形态数据。 */
const stable = (v) => {
    if (Array.isArray(v)) {
        return v.map(stable);
    }
    if (v && typeof v === "object") {
        const o = {};
        for (const k of Object.keys(v)) {
            if (k === "stats" && v[k] && typeof v[k] === "object") {
                const s = Object.assign({}, v[k]);
                delete s.ms;
                o[k] = stable(s);
            } else {
                o[k] = stable(v[k]);
            }
        }
        return o;
    }
    return v;
};

/* ---------- 1. 导出成员 ---------- */
check("导出成员：core 覆盖原型的全部导出", () => {
    const missing = Object.keys(P).filter((k) => !(k in C));
    if (missing.length) {
        throw new Error("core.js 缺少：" + missing.join(", "));
    }
});

check("导出成员：渲染器可用", () => {
    for (const k of ["buildSVG", "drawCanvas"]) {
        if (typeof C[k] !== "function") {
            throw new Error(k + " 不是函数");
        }
    }
});

/* ---------- 2. 常量 ---------- */
const CONSTS = [
    "SK", "LEAF", "TONES", "GROUND", "AFFIX_FAMILIES", "FRUIT_KINDS", "FRUIT_PRIMES",
    "FLOWER_KINDS", "TRUNK_FORMS", "TRUNK_ETYM", "BARK_KINDS", "TRUNK_FORM_KEYS",
    "BARK_KEYS", "GROVE_SK", "DYN", "ATMOS", "ARTICLES", "WORDS", "FRUIT_POOL", "FLOWER_POOL",
];
for (const k of CONSTS) {
    check("常量 " + k, () => same(P[k], C[k], k));
}

/* ---------- 3. 纯函数 ---------- */
check("wordParams（全部词卡）", () => {
    P.WORDS.forEach((w) => same(P.wordParams(w), C.wordParams(w), "wordParams(" + w.w + ")"));
});

check("normSeed / lettersOf / largestPrimeFactor / fruitKindOfLen", () => {
    ["Normality", "  be able to ", "", "a", "abnormal", "xyzzy123", "  A  B  "].forEach((s) => {
        same(P.normSeed(s), C.normSeed(s), "normSeed");
        same(P.lettersOf(s), C.lettersOf(s), "lettersOf");
    });
    for (let n = 1; n <= 60; n++) {
        same(P.largestPrimeFactor(n), C.largestPrimeFactor(n), "largestPrimeFactor(" + n + ")");
    }
    for (let n = 1; n <= 30; n++) {
        same(P.fruitKindOfLen(n), C.fruitKindOfLen(n), "fruitKindOfLen(" + n + ")");
    }
});

check("aerial / aerialPrims / lumOf / satOf", () => {
    ["#12382a", "#2a7236", "#63a23c", "#6b4a35"].forEach((c) => {
        [0, 0.25, 0.5, 1].forEach((d) => {
            same(P.aerial(c, d, {k: 1, lift: 1}), C.aerial(c, d, {k: 1, lift: 1}), "aerial");
            same(P.aerial(c, d), C.aerial(c, d), "aerial(默认)");
        });
        same(P.lumOf(c), C.lumOf(c), "lumOf");
        same(P.satOf(c), C.satOf(c), "satOf");
    });
    const prims = [{k: "clump", z: 4, f: "#2a7236", d: "M0 0L1 1Z"}, {k: "trunk", z: 2, f: "#6b4a35", d: "M0 0L1 1Z"}];
    same(P.aerialPrims(prims, 0.5, 1), C.aerialPrims(prims, 0.5, 1), "aerialPrims");
});

/* ---------- 4. 单树生成器 ---------- */
check("generateTree（全部词卡 × 多个生长/叶量/枯萎/果实组合）", () => {
    const variants = [
        {growth: 0.2, leafAmount: 0.3, wither: 0, fruits: 0, pickedIdx: []},
        {growth: 0.9, leafAmount: 0.9, wither: 0, fruits: 7, pickedIdx: []},
        {growth: 1, leafAmount: 1, wither: 0.6, fruits: 12, pickedIdx: [0, 3, 5]},
        {growth: 0.55, leafAmount: 0.5, wither: 1, fruits: 3, pickedIdx: [1]},
    ];
    P.WORDS.forEach((w) => {
        variants.forEach((v) => {
            const base = Object.assign(P.wordParams(w), v, {seed: w.w, word: w.w});
            const a = P.generateTree(Object.assign({}, base));
            const b = C.generateTree(Object.assign({}, base));
            same(a, b, "generateTree(" + w.w + ")");
        });
    });
});

check("generateTree（lod / withSoil / decor 开关）", () => {
    const w = P.WORDS[0];
    [{lod: "detail"}, {lod: "garden"}, {withSoil: false}, {decor: false}].forEach((o) => {
        const p = Object.assign(P.wordParams(w), {seed: w.w, word: w.w, growth: 0.8, leafAmount: 0.8}, o);
        same(P.generateTree(Object.assign({}, p)), C.generateTree(Object.assign({}, p)), "generateTree " + JSON.stringify(o));
    });
});

/* ---------- 5. 森林生成器 ---------- */
check("generateGroveTree（多组 hl / tv / trunk）", () => {
    [1, 0.66, 0.45, 0.31, 0.1, 0].forEach((hl) => {
        [0, 1].forEach((tv) => {
            [true, false].forEach((trunk) => {
                const p = {
                    skeleton: "n", seed: "grove-" + hl + "-" + tv, growth: 0.9, leafAmount: 0.9,
                    light: 0.6, hl, tv, trunk, crownFloor: 0.88,
                };
                same(P.generateGroveTree(Object.assign({}, p)), C.generateGroveTree(Object.assign({}, p)),
                    "generateGroveTree(hl=" + hl + ",tv=" + tv + ",trunk=" + trunk + ")");
            });
        });
    });
});

/* ---------- 6. 视图模型 ---------- */
const viewState = (w, view, extra) => Object.assign(P.wordParams(w), {
    view, seed: w.w, word: w.w, growth: 0.9, leafAmount: 0.9, fruits: 5, pickedIdx: [], picked: 0,
    forestN: 20, forestW: 560, forestK: 1, pageSize: 0, autoPage: true, page: 1,
    aerial: true, aerialK: 1, mist: true, lod: true, decor: true, mycelium: true,
}, extra || {});

check("viewDetail / viewLadder / viewAssets / viewStore", () => {
    const w = P.WORDS[0];
    same(P.viewDetail(viewState(w, "detail")), C.viewDetail(viewState(w, "detail")), "viewDetail");
    same(P.viewLadder(viewState(w, "ladder")), C.viewLadder(viewState(w, "ladder")), "viewLadder");
    same(P.viewAssets(), C.viewAssets(), "viewAssets");
    same(P.viewStore(viewState(w, "store")), C.viewStore(viewState(w, "store")), "viewStore");
});

check("viewForest（多树量 × 分页开关）", () => {
    [6, 20, 48].forEach((n) => {
        [{autoPage: true, pageSize: 0}, {autoPage: false, pageSize: 8}].forEach((o) => {
            const S = viewState(P.WORDS[0], "forest", Object.assign({forestN: n}, o));
            same(P.viewForest(Object.assign({}, S)), C.viewForest(Object.assign({}, S)), "viewForest n=" + n);
        });
    });
});

check("viewGrove（多树量）", () => {
    [6, 20, 48, 90, 160].forEach((n) => {
        const S = viewState(P.WORDS[0], "grove", {forestN: n});
        same(P.viewGrove(Object.assign({}, S)), C.viewGrove(Object.assign({}, S)), "viewGrove n=" + n);
    });
});

/* ---------- 7. 布局与指标 ---------- */
check("autoPageSize / layoutForest", () => {
    [6, 20, 48].forEach((n) => {
        const words = P.WORDS.slice(0, Math.min(n, P.WORDS.length));
        [420, 560].forEach((W) => {
            same(P.autoPageSize(words, W, {}), C.autoPageSize(words, W, {}), "autoPageSize");
        });
    });
    const items = P.WORDS.slice(0, 12).map((w, i) => {
        const p = Object.assign(P.wordParams(w), {growth: 0.8, leafAmount: 0.8, lod: "detail", withSoil: false, decor: false});
        const t = P.generateTree(p);
        const b = t.bounds;
        return {p, w, t, zone: "all", cw: b.maxX - b.minX, ch: -b.minY, vigor: 0.8, idx: i,
            bminX: b.minX, bmaxX: b.maxX, bminY: b.minY, bmaxY: b.maxY};
    });
    same(P.layoutForest(items, 560, {}), C.layoutForest(items, 560, {}), "layoutForest");
    same(P.layoutForest(items, 560, {order: "alpha"}), C.layoutForest(items, 560, {order: "alpha"}), "layoutForest(alpha)");
});

check("forestMetrics / groveMetrics", () => {
    const f = C.viewForest(viewState(P.WORDS[0], "forest", {forestN: 20}));
    same(P.forestMetrics(f), C.forestMetrics(f), "forestMetrics");
    const g = C.viewGrove(viewState(P.WORDS[0], "grove", {forestN: 36}));
    same(P.groveMetrics(g), C.groveMetrics(g), "groveMetrics");
});

check("mergePrims（含渐变图元不合并）", () => {
    const t = C.generateGroveTree({skeleton: "n", seed: "merge", growth: 0.9, leafAmount: 0.9, light: 0.6, hl: 0.5, tv: 1, trunk: true, crownFloor: 0.88});
    same(P.mergePrims(t.prims), C.mergePrims(t.prims), "mergePrims");
});

/* ---------- 汇总 ---------- */
console.log("core 一致性：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
