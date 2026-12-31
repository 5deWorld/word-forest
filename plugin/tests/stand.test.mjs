/**
 * 林分视图模型（stand.js）的测试。
 *
 * 这里不追求「和原型 viewForest 逐字节相同」—— 插件的树来自词卡与记忆状态，
 * 生长档位是量化的（发芽/幼苗/小树/成材），本来就不该和原型的 DYN 轮换一样。
 * 要守住的是**结构与不变量**：确定性、排序、热区、分页、指标。
 *
 * 运行：node tests/stand.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

const {buildStand, solvePageSize, timeOfDayAt, SKY_THEMES, NIGHT_GROUND} = require(join(pluginDir, "src", "stand.js"));
const {sampleCards, emptyCard, cardToParams, FRUIT_FROM_STAGE, hasFruit} = require(join(pluginDir, "src", "cards.js"));
const core = require(join(pluginDir, "src", "core.js"));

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
/** 剔除每次运行都会变的字段（stats.ms 是生成耗时）。 */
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

const cards = sampleCards();
const base = {width: 720, autoPage: true, page: 1, aerial: true, aerialK: 1, lod: true, mycelium: true};

/* ---------- 词卡与参数映射 ---------- */
check("示例词卡与原型词表一一对应", () => {
    assert(cards.length === core.WORDS.length, "数量不一致：" + cards.length);
    cards.forEach((c, i) => {
        assert(c.word === core.WORDS[i].w, "第 " + i + " 张词形不一致");
    });
});

check("cardToParams：骨架 / 叶色 / 果实 / 枯萎", () => {
    const c = emptyCard("normality", "doc-1");
    c.pos = "n";
    c.affix = "-ity";
    c.refs = 7;
    c.pickedIdx = [0, 3];
    c.stage = "小树";
    c.leafTier = "normal";
    c.overdue = 0.4;
    const p = cardToParams(c);
    assert(p.skeleton === "n", "骨架应为 n，实际 " + p.skeleton);
    assert(p.affixFam === "nsuf", "词缀族应为 nsuf，实际 " + p.affixFam);
    assert(p.tone === core.affixTone("nsuf"), "叶色档位与词缀族不一致");
    assert(p.fruits === 0 && p.picked === 2, "小树阶段不挂果；已摘数量仍保留");
    assert(p.growth === 0.5, "小树 growth 应为 0.5，实际 " + p.growth);
    assert(p.leafAmount === 0.5, "normal 档 leafAmount 应为 0.5");
    assert(Math.abs(p.wither - 0.4) < 1e-9, "逾期比例应直接驱动枯萎");
    assert(p.seed === "doc-1", "种子应取文档 ID");
});

check("挂果门槛：长成「大树」之前不显示果子，大树及以后才结果", () => {
    assert(FRUIT_FROM_STAGE === "大树", "挂果门槛应是「大树」");
    const all = core.STAGES.map((s) => s.name);
    const before = all.slice(0, all.indexOf(FRUIT_FROM_STAGE));
    const since = all.slice(all.indexOf(FRUIT_FROM_STAGE));
    before.concat(since).forEach((stage) => {
        const c = emptyCard("normality", "doc-fruit-" + stage);
        c.stage = stage;
        c.leafTier = "full";
        c.refs = 5;
        const p = cardToParams(c);
        const t = core.generateTree(Object.assign({}, p, {lod: "detail", withSoil: true}));
        const fruitPrims = t.prims.filter((q) => q.k === "fruit");
        const wantFruit = since.includes(stage);
        assert(hasFruit(stage) === wantFruit, "hasFruit(" + stage + ") 不对");
        assert(p.fruits === (wantFruit ? 5 : 0), stage + " 的果实参数不对");
        assert(wantFruit ? fruitPrims.length > 0 : fruitPrims.length === 0, stage + " 的果子图元数量不对");
        assert(wantFruit ? t.fruits.length > 0 : t.fruits.length === 0, stage + " 的果实热区数量不对");
        assert(t.stats.shown === (wantFruit ? 5 : 0), stage + " 的显示果实统计不对");
    });
});

check("cardToParams：未知词性 / 未知词缀 / 越界值都有兜底", () => {
    const c = emptyCard("xyz", "");
    c.pos = "不存在的词性";
    c.affix = "-qqq";
    c.syl = 99;
    c.overdue = 5;
    c.stage = "没这个阶段";
    c.leafTier = "没这个档";
    const p = cardToParams(c);
    assert(p.skeleton === "n", "未知词性应退回 n");
    assert(p.affixFam === "none", "未知词缀应归入无词缀");
    assert(p.syllables === 4, "音节数应封顶 4，实际 " + p.syllables);
    assert(p.wither === 1, "逾期比例应夹到 1");
    assert(p.growth === 0 && p.leafAmount === 0, "未知阶段 / 档位应退回 0");
    assert(p.seed === "xyz", "没有文档 ID 时种子退回词形");
});

/* ---------- 模型结构 ---------- */
check("buildStand：模型结构完整", () => {
    const m = buildStand(cards, base);
    for (const k of ["w", "h", "trees", "labels", "hotspots", "ground", "mycelium", "layout", "paging", "metrics"]) {
        assert(k in m, "缺少字段 " + k);
    }
    assert(m.w === 720, "宽度应为 720");
    assert(m.trees.length === m.paging.shown, "树数应等于本页树数");
    assert(m.hotspots.length === m.trees.length, "热区数应等于树数");
});

check("buildStand：林分视图不生成单词文字标签", () => {
    const m = buildStand(cards, base);
    assert(Array.isArray(m.labels) && m.labels.length === 0, "labels 应为空（单词靠悬停/详情查看）");
});

/* ---------- 落影 ---------- */

check("阴影：发芽阶段收窄，幼苗及以上保持原尺寸", () => {
    const cases = [
        ["发芽", "zero", true],
        ["幼苗", "sparse", false],
        ["小树", "normal", false],
        ["大树", "dense", false],
        ["成材", "full", false],
    ];
    cases.forEach(([stage, leafTier, sprout]) => {
        const c = emptyCard("shadow-" + stage, "doc-shadow-" + stage);
        c.stage = stage;
        c.leafTier = leafTier;
        const m = buildStand([c], {
            width: 720, autoPage: false, pageSize: 1, page: 1,
            aerial: false, lod: false, mycelium: false,
        });
        const shadow = m.trees[0].prims.find((p) => p.k === "shadow");
        assert(shadow, stage + " 缺阴影");
        assert(shadow.sprout === sprout, stage + " 的发芽标记不对");
        const k = sprout ? 0.35 : 1;
        assert(Math.abs(shadow.rx - 22 * k) < 1e-9, stage + " 阴影半宽不对：" + shadow.rx);
        assert(Math.abs(shadow.ry - 4.5 * k) < 1e-9, stage + " 阴影半高不对：" + shadow.ry);
    });
});

check("阴影：大量发芽时落影互不重叠", () => {
    /* 回归：发芽只有种子 + 两片子叶，原先仍按成树的 22 × 4.5 画阴影，
       683 棵新卡挤在一页时阴影会互相叠成黑带。 */
    const many = [];
    for (let i = 0; i < 683; i++) {
        const c = emptyCard("sprout" + i, "doc-sprout-" + i);
        c.stage = "发芽";
        c.leafTier = "zero";
        many.push(c);
    }
    const m = buildStand(many, {
        width: 720, height: 700, autoPage: true, page: 1,
        aerial: false, lod: true, mycelium: false,
    });
    assert(m.trees.length === many.length, "测试应把 683 棵发芽全部排进一页，实际 " + m.trees.length);

    const shadows = m.trees.map((t) => {
        const s = t.prims.find((p) => p.k === "shadow");
        return {x: t.x, y: t.y + 2 * t.scale, rx: s.rx * t.scale, ry: s.ry * t.scale};
    });
    let overlaps = 0;
    for (let i = 0; i < shadows.length; i++) {
        for (let j = i + 1; j < shadows.length; j++) {
            const a = shadows[i];
            const b = shadows[j];
            /* 两个轴对齐椭圆是否相交：归一化中心距 < 1 即相交 */
            const q = ((a.x - b.x) / (a.rx + b.rx)) ** 2 + ((a.y - b.y) / (a.ry + b.ry)) ** 2;
            if (q < 1) {
                overlaps++;
            }
        }
    }
    assert(overlaps === 0, "发芽阴影仍有 " + overlaps + " 处重叠");

    const avgShadow = shadows.reduce((a, s) => a + 2 * s.rx, 0) / shadows.length;
    const avgCrown = m.trees.reduce((a, t) => a + (t.bounds.maxX - t.bounds.minX) * t.scale, 0) / m.trees.length;
    assert(avgShadow < avgCrown * 0.6,
        "发芽阴影应明显窄于植株包围盒：阴影 " + avgShadow.toFixed(1) + "px / 冠宽 " + avgCrown.toFixed(1) + "px");
});

check("buildStand：确定性（同输入必同输出）", () => {
    const a = stable(buildStand(cards, base));
    const b = stable(buildStand(cards, base));
    assert(JSON.stringify(a) === JSON.stringify(b), "两次生成结果不同");
});

check("buildStand：按 y 排序绘制（近的盖住远的）", () => {
    const m = buildStand(cards, base);
    assert(m.metrics.sorted === true, "指标 sorted 应为 true");
    for (let i = 1; i < m.trees.length; i++) {
        assert(m.trees[i - 1].y <= m.trees[i].y + 0.01, "第 " + i + " 棵树违反 y 递增");
    }
});

check("buildStand：热区与树冠包围盒一致", () => {
    const m = buildStand(cards, base);
    const byId = new Map(m.trees.map((t) => [t.id, t]));
    m.hotspots.forEach((h) => {
        const t = byId.get(h.id);
        assert(t, "热区 " + h.id + " 找不到对应的树");
        const b = t.bounds;
        const x = t.x + b.minX * t.scale;
        const y = t.y + b.minY * t.scale;
        const w = (b.maxX - b.minX) * t.scale;
        const hh = (b.maxY - b.minY) * t.scale;
        assert(Math.abs(h.x - x) < 1e-6 && Math.abs(h.y - y) < 1e-6, "热区位置与包围盒不符");
        assert(Math.abs(h.w - w) < 1e-6 && Math.abs(h.h - hh) < 1e-6, "热区尺寸与包围盒不符");
    });
});

check("buildStand：词按字母 A→Z 排", () => {
    const m = buildStand(cards, base);
    const words = m.trees.map((t) => t.info.word.toLowerCase()).sort();
    const first = m.paging.page === 1 ? m.trees.map((t) => t.info.word.toLowerCase()) : null;
    if (first) {
        const sortedAll = cards.map((c) => c.word.toLowerCase()).sort().slice(0, m.paging.shown);
        assert(JSON.stringify(first.slice().sort()) === JSON.stringify(sortedAll),
            "本页的词应是字母序最前面的那些");
    }
    assert(words.length === m.trees.length, "词数与树数不一致");
});

/* ---------- 分页 ---------- */
check("分页：per / pages / page / shown 自洽", () => {
    const m = buildStand(cards, base);
    const p = m.paging;
    assert(p.total === cards.length, "总数不对");
    assert(p.pages === Math.max(1, Math.ceil(p.total / p.per)), "页数与 per 不自洽");
    assert(p.page >= 1 && p.page <= p.pages, "页码越界");
    assert(p.shown === Math.min(p.per, p.total - (p.page - 1) * p.per), "本页树数不对");
});

check("分页：翻页拿到的是不同的树", () => {
    const p1 = buildStand(cards, Object.assign({}, base, {pageSize: 5, autoPage: false, page: 1}));
    const p2 = buildStand(cards, Object.assign({}, base, {pageSize: 5, autoPage: false, page: 2}));
    const w1 = p1.trees.map((t) => t.info.word).sort();
    const w2 = p2.trees.map((t) => t.info.word).sort();
    assert(p1.paging.pages === 3, "14 棵 / 每页 5 棵应为 3 页，实际 " + p1.paging.pages);
    assert(w1.length === 5 && w2.length === 5, "每页应 5 棵");
    assert(w1.some((w) => !w2.includes(w)), "两页的词不应完全相同");
});

check("分页：页码越界时夹到最后一页", () => {
    const m = buildStand(cards, Object.assign({}, base, {pageSize: 5, autoPage: false, page: 99}));
    assert(m.paging.page === 3, "应夹到第 3 页，实际 " + m.paging.page);
});

check("自动分页：画布越窄每页树越少", () => {
    const wide = solvePageSize(cards, 720, {});
    const narrow = solvePageSize(cards, 420, {});
    assert(narrow.per <= wide.per, "窄画布每页树数不应更多（" + narrow.per + " vs " + wide.per + "）");
    assert(wide.per >= 1 && narrow.per >= 1, "每页至少 1 棵");
});

check("自动分页：一片新种的幼苗不会退化成每页 1 棵", () => {
    /* 回归：683 张刚种下的卡全是「发芽 / 零叶」，冠宽天生小。
       拿成树的 46px 尺子量幼苗，二分会一路退到每页 1 棵 —— 几百页没法看。 */
    const many = [];
    for (let i = 0; i < 200; i++) {
        many.push(emptyCard("sprout" + i, "doc-" + i));
    }
    const r = solvePageSize(many, 560, {});
    assert(r.per >= 10, "每页应放得下多棵幼苗，实际 " + r.per);
    assert(r.relaxed === true, "幼苗页应触发放宽");
    assert(r.crown >= 24, "最坏一页的冠宽不应低于 24px 的底线，实际 " + r.crown);
});

check("自动分页：成树批不放宽（每页树数由严格阈值决定）", () => {
    const many = [];
    for (let i = 0; i < 60; i++) {
        const c = emptyCard("tree" + i, "doc-" + i);
        c.stage = "成材";
        c.leafTier = "full";
        many.push(c);
    }
    const r = solvePageSize(many, 720, {});
    assert(r.per >= 2, "成树批每页应放得下多棵，实际 " + r.per);
    /* 成树批里也有偏小的树，那些页会走放宽；但最坏一页仍须达到 46px 的可辨下限 */
    assert(r.crown >= 46, "成树批最坏页冠宽应达到 46px 的可辨下限，实际 " + r.crown);
});

check("自动分页：同一张卡改了字段，尺寸跟着重算（缓存带指纹）", () => {
    const c = emptyCard("grow", "doc-grow");
    const before = solvePageSize([c], 720, {});
    c.stage = "成材";
    c.leafTier = "full";
    const after = solvePageSize([c], 720, {});
    assert(after.natural > before.natural, "长成成树后自然冠宽应更大（" + before.natural + " → " + after.natural + "）");
});

/* ---------- 目标高度：整片林子铺满面板 ---------- */
check("目标高度：画布高度接近面板可用高度（不再只占顶上一条）", () => {
    const many = [];
    for (let i = 0; i < 300; i++) {
        many.push(emptyCard("h" + i, "doc-h" + i));
    }
    const flat = buildStand(many, {width: 720, autoPage: false, pageSize: 300, page: 1});
    const tall = buildStand(many, {width: 720, height: 600, autoPage: false, pageSize: 300, page: 1});
    assert(flat.h < 150, "无目标高度时应保持原来的自然高度，实际 " + flat.h);
    assert(tall.h >= 570 && tall.h <= 640, "给了 600px 目标高度后画布应铺满，实际 " + tall.h);
});

check("目标高度：靠增加行数铺满，树苗大小（缩放）不变", () => {
    const many = [];
    for (let i = 0; i < 300; i++) {
        many.push(emptyCard("g" + i, "doc-g" + i));
    }
    /* 两边都走自动分页：无高度时每页少、4 行；给了高度后每页多、行数多，
       但冠宽必须一样 —— 树苗大小不因为铺满面板而被放大。 */
    const flat = buildStand(many, {width: 720});
    const tall = buildStand(many, {width: 720, height: 600});
    assert(tall.metrics.rows > flat.metrics.rows * 3,
        "铺满高度应靠增加行数（" + flat.metrics.rows + " → " + tall.metrics.rows + "）");
    assert(Math.abs(tall.metrics.crown - flat.metrics.crown) < 4,
        "树苗冠宽不应被放大：flat=" + Math.round(flat.metrics.crown) + " tall=" + Math.round(tall.metrics.crown));
    assert(Math.abs(tall.layout.scale - flat.layout.scale) < 0.01, "全局缩放不应改变");
});

check("目标高度：铺满后仍不出界、不裁切，指标达标", () => {
    const many = [];
    for (let i = 0; i < 300; i++) {
        many.push(emptyCard("q" + i, "doc-q" + i));
    }
    const m = buildStand(many, {width: 720, height: 500, autoPage: false, pageSize: 300, page: 1});
    assert(m.metrics.out === 0, "不应有树出界");
    assert(m.metrics.cut === 0, "不应有树被裁切");
    assert(m.metrics.minVis >= 0.34, "后排露出率不应低于下限，实际 " + m.metrics.minVis);
});

check("目标高度：自动分页一页放得下整批树，行数随高度增长", () => {
    const many = [];
    for (let i = 0; i < 300; i++) {
        many.push(emptyCard("a" + i, "doc-a" + i));
    }
    const short = buildStand(many, {width: 720, height: 300});
    const tall = buildStand(many, {width: 720, height: 700});
    assert(short.paging.per <= tall.paging.per, "面板越高，每页应放得下越多树");
    assert(tall.paging.per >= many.length, "700px 高的面板应一页放下 300 棵树，实际 " + tall.paging.per);
    assert(tall.metrics.rows > short.metrics.rows, "更高的面板行数应更多");
});

/* ---------- 园区尺寸固定 ---------- */
check("园区尺寸固定：画布高度严格等于目标，不随内容浮动", () => {
    const many = [];
    for (let i = 0; i < 300; i++) {
        many.push(emptyCard("fix" + i, "doc-fix" + i));
    }
    for (const H of [300, 500, 700, 800]) {
        const m = buildStand(many, {width: 720, height: H, autoPage: false, pageSize: 300, page: 1});
        assert(m.h === H, "画布高度应严格等于目标 " + H + "，实际 " + m.h);
        assert(m.metrics.out === 0 && m.metrics.cut === 0, "钉死高度后不应出界/裁切（H=" + H + "）");
        assert(m.metrics.minVis >= 0.33, "钉死高度后后排仍应露出（H=" + H + "，vis=" + m.metrics.minVis + "）");
    }
});

check("园区尺寸固定：内容多少不改画布，只改树的排布", () => {
    const mk = (n) => {
        const arr = [];
        for (let i = 0; i < n; i++) arr.push(emptyCard("n" + i, "doc-n" + i));
        return buildStand(arr, {width: 720, height: 700, autoPage: false, pageSize: 700, page: 1});
    };
    const few = mk(20), many = mk(300);
    assert(few.h === 700 && many.h === 700, "20 棵与 300 棵的画布高度都应固定为 700");
    assert(many.metrics.rows > few.metrics.rows, "树多的应排更多行（排布随内容变）");
    assert(Math.abs(many.metrics.crown - few.metrics.crown) < 4, "树苗大小不应因内容多少而变");
});

/* ---------- 指标 ---------- */
check("指标：不出界、不裁切、可辨", () => {
    const m = buildStand(cards, base);
    const mm = m.metrics;
    assert(mm.out === 0, "有树出界：" + mm.out);
    assert(mm.cut === 0, "有树冠被裁切：" + mm.cut);
    assert(mm.legible === true, "平均冠宽 " + Math.round(mm.crown) + "px 不可辨（应 ≥ 46）");
    assert(mm.rows >= 1, "排数应 ≥ 1");
});

check("指标：手动塞满一页会被判不可辨（说明指标真的在测）", () => {
    const many = [];
    for (let i = 0; i < 200; i++) {
        const c = emptyCard("word" + i, "doc-" + i);
        c.stage = "成材";
        c.leafTier = "full";
        many.push(c);
    }
    const m = buildStand(many, {width: 720, autoPage: false, pageSize: 0, page: 1, aerial: true, lod: true, mycelium: false});
    assert(m.metrics.legible === false, "200 棵塞一页应判不可辨，实际冠宽 " + Math.round(m.metrics.crown));
});

/* ---------- 边界 ---------- */
check("空词表：不抛错，模型为空", () => {
    const m = buildStand([], base);
    assert(m.trees.length === 0 && m.hotspots.length === 0, "空词表不应有树");
    assert(m.paging.total === 0, "总数应为 0");
});

check("枯萎：逾期比例 ≥ 1 的树阶段为「枯萎」", () => {
    const c = emptyCard("withered", "doc-w");
    c.stage = "小树";
    c.leafTier = "normal";
    c.overdue = 1;
    const m = buildStand([c], {width: 720, autoPage: false, pageSize: 1, page: 1, aerial: false, lod: true, mycelium: false});
    assert(m.trees[0].info.stage === "枯萎", "阶段应为枯萎，实际 " + m.trees[0].info.stage);
});

check("词卡改动只影响那棵树（种子固定）", () => {
    const a = emptyCard("alpha", "doc-a");
    const b = emptyCard("beta", "doc-b");
    a.stage = b.stage = "小树";
    a.leafTier = b.leafTier = "normal";
    const before = stable(buildStand([a, b], {width: 720, autoPage: false, pageSize: 2, page: 1, aerial: false, lod: true, mycelium: false}));
    b.affix = "-ity";           // 只改 beta 的叶色族
    const after = stable(buildStand([a, b], {width: 720, autoPage: false, pageSize: 2, page: 1, aerial: false, lod: true, mycelium: false}));
    const treeOf = (m, id) => m.trees.find((t) => t.info.cardId === id);
    assert(JSON.stringify(treeOf(before, "doc-a")) === JSON.stringify(treeOf(after, "doc-a")),
        "未改动的树不应变化");
    assert(JSON.stringify(treeOf(before, "doc-b")) !== JSON.stringify(treeOf(after, "doc-b")),
        "改动的树应该变化");
});

/* ---------- 天空带（顶部留白改成的背景） ---------- */

check("天空带：带内不放树，林子整体下移，提示永远落在天空里", () => {
    const m = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72}));
    assert(m.skyH === 72, "skyH 应为 72，实际 " + m.skyH);
    assert(m.h === 600, "画布总高应保持 600，实际 " + m.h);
    assert(m.sky.length > 0, "应生成天空图元");
    const tops = m.trees.map((t) => t.y + t.bounds.minY * t.scale);
    const minTop = Math.min(...tops);
    assert(minTop >= 72, "树冠最高点不应进入天空带，实际 y=" + minTop.toFixed(1));
    const hotTop = Math.min(...m.hotspots.map((h) => h.y));
    assert(hotTop >= 72, "热区不应进入天空带，实际 y=" + hotTop.toFixed(1));
});

check("天空带：图元只有 sky / sun / cloud / hill 四类，且都带 d 与 fill", () => {
    const m = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72}));
    const kinds = new Set(m.sky.map((p) => p.k));
    [...kinds].forEach((k) => assert(["sky", "sun", "moon", "star", "cloud", "hill"].includes(k), "未知图元类型 " + k));
    assert(kinds.has("sky") && kinds.has("hill"), "至少要有天空与远山");
    m.sky.forEach((p) => {
        assert(typeof p.d === "string" && p.d.length > 0, p.k + " 缺 path 数据");
        assert(typeof p.f === "string" && /^#[0-9a-f]{6}$/i.test(p.f), p.k + " 的 fill 应为纯色 hex，实际 " + p.f);
    });
});

check("天空带：同一份输入两次生成完全一致（种子固定，重绘不跳）", () => {
    const a = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72}));
    const b = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72}));
    assert(JSON.stringify(a.sky) === JSON.stringify(b.sky), "天空图元应完全一致");
});

check("天空带：不传 sky 时完全向后兼容（无天空、画布高度不变）", () => {
    const m = buildStand(cards, Object.assign({}, base, {height: 600}));
    assert(m.skyH === 0, "skyH 应为 0");
    assert(Array.isArray(m.sky) && m.sky.length === 0, "不应生成天空图元");
    const noH = buildStand(cards, base);
    assert(noH.sky.length === 0, "不传 height 也不应有天空");
});

check("天空带：未知主题回退到白天", () => {
    const day = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72, timeOfDay: "day"}));
    const unknown = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72, timeOfDay: "dusk"}));
    assert(JSON.stringify(day.sky) === JSON.stringify(unknown.sky), "未知主题应回退到 day");
});

check("昼夜判定：19:00 到次日 07:00 为夜间，其余为白天", () => {
    const at = (h, m) => new Date(2026, 11, 31, h, m || 0);
    assert(timeOfDayAt(at(18, 59)) === "day", "18:59 应是白天");
    assert(timeOfDayAt(at(19, 0)) === "night", "19:00 起进入夜间");
    assert(timeOfDayAt(at(23, 30)) === "night", "23:30 夜间");
    assert(timeOfDayAt(at(0, 10)) === "night", "午夜夜间");
    assert(timeOfDayAt(at(6, 59)) === "night", "06:59 仍是夜间");
    assert(timeOfDayAt(at(7, 0)) === "day", "07:00 回到白天");
});

check("夜间主题：月亮与星星在天空带内、位置确定，且不画太阳", () => {
    const m = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72, timeOfDay: "night"}));
    assert(m.timeOfDay === "night", "模型应记录 night，实际 " + m.timeOfDay);
    const kinds = m.sky.map((p) => p.k);
    assert(kinds.includes("moon"), "应有月亮图元");
    assert(kinds.includes("star"), "应有星星图元");
    assert(!kinds.includes("sun"), "夜间不应画太阳");
    const stars = m.sky.filter((p) => p.k === "star");
    assert(stars.length >= 30, "星星数量应足够，实际 " + stars.length);
    stars.forEach((st) => {
        assert(st.o >= 0 && st.o <= 1, "星星透明度应在 0~1");
    });
    const again = buildStand(cards, Object.assign({}, base, {height: 600, sky: 72, timeOfDay: "night"}));
    assert(JSON.stringify(m.sky) === JSON.stringify(again.sky), "夜间天空两次生成必须完全一致");
});

check("夜间主题：背景与地面换夜色、树冠变暗但坐标/分页与白天一致，且无 NaN 颜色", () => {
    const common = Object.assign({}, base, {height: 600, sky: 72, autoPage: true});
    const day = buildStand(cards, Object.assign({}, common, {timeOfDay: "day"}));
    const night = buildStand(cards, Object.assign({}, common, {timeOfDay: "night"}));
    assert(night.ground[0].f !== day.ground[0].f, "夜间地面颜色应不同于白天");
    assert(night.ground[0].f === NIGHT_GROUND.top, "夜间地面应使用夜色土色");
    assert(night.sky[0].f !== day.sky[0].f, "夜空色带应与白天天空不同");
    assert(night.h === day.h, "切换昼夜不应改变画布高度");
    assert(night.paging.per === day.paging.per, "切换昼夜不应改变每页树数");
    assert(night.trees.length === day.trees.length, "切换昼夜不应改变本页树数");

    const lum = (hex) => {
        const n = parseInt(hex.slice(1), 16);
        return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    };
    let daySum = 0, nightSum = 0, n = 0;
    day.trees.forEach((t, i) => {
        const nt = night.trees[i];
        nt.prims.forEach((p) => {
            assert(typeof p.f !== "string" || !/NaN/i.test(p.f), "颜色不能出现 NaN：" + p.f);
        });
        t.prims.forEach((p, j) => {
            const q = nt.prims[j];
            if (p.f && p.f[0] === "#" && q.f && q.f[0] === "#") {
                daySum += lum(p.f); nightSum += lum(q.f); n++;
            }
        });
    });
    assert(n > 100 && nightSum / n < daySum / n * 0.85, "夜间树图元整体应明显变暗（" + (daySum/n).toFixed(1) + " → " + (nightSum/n).toFixed(1) + "）");
});

/* ---------- 汇总 ---------- */
console.log("林分视图：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
