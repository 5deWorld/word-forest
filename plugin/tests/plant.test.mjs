/**
 * 「种下」（plant.js）的测试。
 *
 * 要守住的三条：
 *   · 预览不落盘 —— mergeCards 不改入参，面板在用户确认前不碰 store；
 *   · 重扫不丢记忆 —— 阶段 / 叶量 / 逾期 / 已摘果保留，形态参数用新解析的覆盖；
 *   · 园里删掉的卡随之移除，不留幽灵树。
 *
 * 预览分组（previewGroups）用真实夹具跑出来的 stats 验证一遍，
 * 免得解析器那边字段一改、预览页悄悄显示成 0。
 *
 * 运行：node tests/plant.test.mjs
 */
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

const PL = require(join(pluginDir, "src", "plant.js"));
const P = require(join(pluginDir, "src", "parser.js"));
const {emptyCard} = require(join(pluginDir, "src", "cards.js"));
const fx = JSON.parse(readFileSync(join(here, "fixtures", "garden-sample.json"), "utf8"));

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
const eq = (actual, expected, what) => {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) {
        throw new Error((what || "值不符") + "：实际 " + a + "，期望 " + b);
    }
};

/* ---------- 合成词卡 ---------- */

const ID_A = "20260101000001-aaaaaaa";
const ID_B = "20260101000002-bbbbbbb";
const ID_C = "20260101000003-ccccccc";

/** 一张「扫描出来的卡」：只有形态，没有记忆状态。 */
const scanned = (id, word, over) => Object.assign(emptyCard(word, id), {
    pos: "n", syl: 2, refs: 3, fam: "f1",
    text: {ipa: "/ˈwɜːd/", sense: ["n. 词"]},
}, over || {});

/** 一张「已经种下、复习过」的卡。 */
const planted = (id, word, over) => Object.assign(emptyCard(word, id), {
    pos: "n", syl: 2, refs: 3, fam: "f1",
    stage: "大树", leafTier: "dense", overdue: 0.4, pickedIdx: [0, 2],
    text: {ipa: "/ˈwɜːd/", sense: ["n. 词"]},
}, over || {});

/* ---------- mergeCards ---------- */

check("新卡：记忆状态用默认值，不编造复习记录", () => {
    const r = PL.mergeCards({}, {[ID_A]: scanned(ID_A, "analyze")});
    eq(r.added, [ID_A], "新增列表");
    eq(r.updated, [], "更新列表");
    eq(r.kept, [], "保留列表");
    eq(r.removed, [], "移除列表");
    const c = r.cards[ID_A];
    eq(c.stage, "发芽", "阶段");
    eq(c.leafTier, "zero", "叶量");
    eq(c.overdue, 0, "逾期");
    eq(c.pickedIdx, [], "已摘果");
    eq(c.pos, "n", "形态来自扫描");
});

check("重扫：形态覆盖，记忆保留", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze")};
    const fresh = scanned(ID_A, "analyze", {pos: "v", syl: 3, refs: 9});
    const r = PL.mergeCards(prev, {[ID_A]: fresh});
    const c = r.cards[ID_A];
    eq(c.pos, "v", "词性用新的");
    eq(c.syl, 3, "音节用新的");
    eq(c.refs, 9, "引用用新的");
    eq(c.stage, "大树", "阶段保留");
    eq(c.leafTier, "dense", "叶量保留");
    eq(c.overdue, 0.4, "逾期保留");
    eq(c.pickedIdx, [0, 2], "已摘果保留");
    eq(r.updated, [ID_A], "形态变了 → 记为更新");
    eq(r.kept, [], "不应记为未变");
});

check("重扫：形态没变 → 记为未变", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze")};
    const r = PL.mergeCards(prev, {[ID_A]: scanned(ID_A, "analyze")});
    eq(r.kept, [ID_A], "保留列表");
    eq(r.updated, [], "更新列表应为空");
    eq(r.cards[ID_A].stage, "大树", "记忆仍在");
});

check("园里删掉的卡随之移除，不留幽灵树", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze"), [ID_B]: planted(ID_B, "analysis")};
    const r = PL.mergeCards(prev, {[ID_A]: scanned(ID_A, "analyze")});
    eq(r.removed, [ID_B], "移除列表");
    eq(Object.keys(r.cards), [ID_A], "结果里只剩 A");
});

check("keepRemoved：文档删掉的树连同记忆状态原样保留", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze"), [ID_B]: planted(ID_B, "analysis")};
    const r = PL.mergeCards(prev, {[ID_A]: scanned(ID_A, "analyze")}, {keepRemoved: true});
    eq(r.removed, [ID_B], "仍要报告文档已删");
    eq(Object.keys(r.cards).sort(), [ID_A, ID_B].sort(), "树不能消失");
    eq(r.cards[ID_B].stage, prev[ID_B].stage, "复习阶段原样保留");
    eq(r.cards[ID_B].pickedIdx, prev[ID_B].pickedIdx, "已摘果原样保留");
});

check("合并：新增 / 更新 / 保留 / 移除 各归各位", () => {
    const prev = {
        [ID_A]: planted(ID_A, "analyze"),
        [ID_B]: planted(ID_B, "analysis"),
    };
    const r = PL.mergeCards(prev, {
        [ID_A]: scanned(ID_A, "analyze"),
        [ID_B]: scanned(ID_B, "analysis", {refs: 12}),
        [ID_C]: scanned(ID_C, "analyst"),
    });
    eq(r.added, [ID_C], "新增");
    eq(r.updated, [ID_B], "更新");
    eq(r.kept, [ID_A], "保留");
    eq(r.removed, [], "移除");
});

check("mergeCards 不改入参（预览不落盘的底线）", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze")};
    const fresh = {[ID_A]: scanned(ID_A, "analyze", {pos: "v"})};
    const beforePrev = JSON.stringify(prev);
    const beforeFresh = JSON.stringify(fresh);
    PL.mergeCards(prev, fresh);
    eq(JSON.stringify(prev), beforePrev, "prev 被改了");
    eq(JSON.stringify(fresh), beforeFresh, "scanned 被改了");
});

check("保留的 pickedIdx 是副本，不与旧卡共享数组", () => {
    const prev = {[ID_A]: planted(ID_A, "analyze")};
    const r = PL.mergeCards(prev, {[ID_A]: scanned(ID_A, "analyze")});
    r.cards[ID_A].pickedIdx.push(5);
    eq(prev[ID_A].pickedIdx, [0, 2], "旧卡不该被连带修改");
});

check("扫描结果缺字段时用 emptyCard 补齐，不留 undefined", () => {
    const r = PL.mergeCards({}, {[ID_A]: {id: ID_A, word: "analyze", pos: "v"}});
    const c = r.cards[ID_A];
    eq(c.syl, 1, "音节补默认");
    eq(c.pickedIdx, [], "已摘果补默认");
    eq(c.text, undefined, "没有的字段不硬造");
});

check("空输入不炸", () => {
    const r = PL.mergeCards(null, null);
    eq(r.cards, {}, "空结果");
    eq(r.added, [], "新增");
    eq(r.removed, [], "移除");
});

/* ---------- previewGroups ---------- */

check("预览分组：空 stats 也能出结构", () => {
    const g = PL.previewGroups({});
    assert(g.length >= 2, "至少要有「词卡」和「关系」两组");
    eq(g[0].key, "cards", "第一组是词卡");
    eq(g[0].rows.find((r) => r[0] === "词卡")[1], 0, "空 stats 词卡数为 0");
});

check("预览分组：没有漂移就不出漂移组", () => {
    const g = PL.previewGroups({cards: 10, unknownSections: 0, looseHits: 0, rescuedHits: 0, noPos: 0, noTag: 0, cardsWithExtra: 0});
    assert(!g.some((x) => x.key === "drift"), "不该有漂移组");
});

check("预览分组：真实夹具的 stats 各组数字对得上", () => {
    const r = P.extractGarden(fx.docs, fx.blocks, fx.refs);
    const g = PL.previewGroups(r.stats);
    const cards = g.find((x) => x.key === "cards");
    eq(cards.rows.find((x) => x[0] === "文档")[1], r.stats.docs, "文档数");
    eq(cards.rows.find((x) => x[0] === "词卡")[1], r.stats.cards, "词卡数");
    const links = g.find((x) => x.key === "links");
    eq(links.rows.find((x) => x[0] === "连边")[1], r.stats.links.total, "连边数");
    eq(links.rows.find((x) => x[0] === "引用总次数")[1], r.stats.totalRefs, "引用总数");
    assert(g.some((x) => x.key === "skipped"), "真实数据有跳过项，应有跳过组");
    assert(g.some((x) => x.key === "drift"), "真实数据有漂移，应有漂移组");
    /* 每一组都得是「标题 + 行数组」，面板照着画，画不出来就是这里坏了 */
    g.forEach((x) => {
        assert(typeof x.title === "string" && x.title, "组标题缺失：" + x.key);
        assert(Array.isArray(x.rows) && x.rows.length, "组内没有行：" + x.key);
        x.rows.forEach((row) => assert(row.length === 2, "行必须是 [名, 值]：" + x.key));
    });
});

/* ---------- pendingStats ---------- */

check("待种下统计：只数传入的新卡，口径与解析器一致", () => {
    const cards = {
        a: Object.assign(emptyCard("analyze", "a"), {pos: "v."}),
        b: Object.assign(emptyCard("analysis", "b"), {pos: "n"}),
        c: Object.assign(emptyCard("figure out", "c"), {pos: "phr"}),
        d: Object.assign(emptyCard("Shandong Normal University", "d"), {pos: "pn"}),
    };
    const s = PL.pendingStats(cards, ["a", "c"]);
    eq(s.docs, 2, "文档 = 新卡数");
    eq(s.cards, 2, "词卡 = 新卡数");
    eq(s.words, 1, "analyze 算单词，figure out 带空格不算");
    eq(s.phrases, 1, "短语 1");
    eq(s.properNouns, 0, "专名不在新卡里就不计入");
});

check("待种下统计：空新卡列表全为 0，忽略找不到的 ID", () => {
    const cards = {a: emptyCard("a", "a")};
    const s = PL.pendingStats(cards, []);
    eq(s.cards, 0, "空列表");
    eq(s.words, 0, "空列表单词数");
    const s2 = PL.pendingStats(cards, ["a", "missing"]);
    eq(s2.cards, 1, "找不到的 ID 该忽略");
});

/* ---------- sampleOf ---------- */

check("抽样：按字母序均匀取，释义过长截断", () => {
    const cards = {};
    ["delta", "alpha", "charlie", "bravo", "echo"].forEach((w) => {
        cards["id-" + w] = Object.assign(emptyCard(w, "id-" + w), {
            text: {ipa: "/x/", sense: ["n. " + "很长的释义".repeat(20)]},
        });
    });
    const s = PL.sampleOf(cards, 3);
    eq(s.length, 3, "取 3 张");
    s.forEach((x) => {
        assert(x.word && x.id, "抽样项缺字段");
        assert(x.sense.endsWith("…"), "过长释义应截断");
        assert(x.sense.length <= 60, "截断后长度应 ≤ 60，实际 " + x.sense.length);
    });
    /* 词数少于要取的数量时，给多少取多少 */
    eq(PL.sampleOf(cards, 99).length, 5, "超出总数");
    eq(PL.sampleOf({}, 5), [], "空词表");
    eq(PL.sampleOf(cards, 0), [], "取 0 张");
});

check("抽样：释义是数组时拼成一行", () => {
    const cards = {a: Object.assign(emptyCard("a", "a"), {text: {sense: ["n. 甲", "v. 乙"]}})};
    eq(PL.sampleOf(cards, 1)[0].sense, "n. 甲；v. 乙", "多行释义");
});

/* ---------- isFresh / freshCount ---------- */

check("默认记忆状态算「还没复习过」", () => {
    assert(PL.isFresh(emptyCard("x", "x")), "空卡应是 fresh");
    assert(!PL.isFresh(planted(ID_A, "analyze")), "复习过的卡不是 fresh");
    assert(!PL.isFresh(Object.assign(emptyCard("y", "y"), {stage: "幼苗"})), "长过叶的卡不是 fresh");
    assert(!PL.isFresh(Object.assign(emptyCard("z", "z"), {pickedIdx: [0]})), "摘过果的卡不是 fresh");
    eq(PL.freshCount({a: emptyCard("a", "a"), b: planted(ID_B, "b")}), 1, "fresh 计数");
    eq(PL.freshCount({}), 0, "空词表");
});

/* ------------------------------------------------------------------ */

console.log("种下（plant.js）：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
