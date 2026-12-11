/**
 * 复习调度与出题的测试（方案 §5 / §10）。
 *
 * 要守住的是 §5.3 的两条防刷规矩，以及「S 驱动阶段与叶量」这条映射：
 *   · 同日重复复习不改变调度状态；
 *   · 提前复习不缩短间隔；
 *   · 只有到期且今天没浇过的复习才让树变化；
 *   · 答错 S 回落（掉叶），不扣别的；
 *   · 出题可复现，干扰项取自用户自己的词。
 *
 * 运行：node tests/srs.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);
const srs = require(join(pluginDir, "src", "srs.js"));
const {emptyCard} = require(join(pluginDir, "src", "cards.js"));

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
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) {
        throw new Error((what || "值不符") + "：实际 " + a + "，期望 " + b);
    }
};

const T0 = "2026-12-10";
const card = (word, id) => emptyCard(word, id || ("2026010100000" + (word.length % 10) + "-aaaaaaa"));
const withSrs = (c, patch) => Object.assign({}, c, {srs: Object.assign(srs.newSrs(), patch)});
const withText = (c, text) => Object.assign({}, c, {text});

/* ---------- 复习记录与日期 ---------- */

check("空记录：字段齐全，取值都是「没复习过」", () => {
    eq(srs.newSrs(), {s: 0, reps: 0, lapses: 0, last: "", due: ""});
    eq(srs.srsOf(undefined), srs.newSrs(), "没有卡时不该抛错");
    eq(srs.srsOf({word: "x"}), srs.newSrs(), "老数据没有 srs 字段时按空记录算");
});

check("日期：跨月、跨年、格式不对", () => {
    eq(srs.daysBetween("2026-12-10", "2026-12-11"), 1, "隔一天");
    eq(srs.daysBetween("2026-12-31", "2027-01-01"), 1, "跨年");
    eq(srs.daysBetween("2026-12-10", "2026-12-10"), 0, "同一天");
    eq(srs.daysBetween("2026-12-10", "2026-12-01"), -9, "更早为负");
    eq(srs.daysBetween("乱写", "2026-12-10"), 0, "格式不对按 0 算");
    eq(srs.addDays("2026-12-30", 3), "2027-01-02", "加三天跨年");
    eq(srs.addDays("2026-12-10", 0), "2026-12-10", "加零天");
    assert(/^\d{4}-\d{2}-\d{2}$/.test(srs.todayStr(new Date(2026, 11, 10))), "todayStr 应是 YYYY-MM-DD");
});

/* ---------- 能不能浇 ---------- */

check("状态：没复习过 / 到期 / 今天已浇 / 还没到期", () => {
    eq(srs.dueState(card("new"), T0), "new", "从没复习过");
    eq(srs.dueState(withSrs(card("due"), {reps: 1, s: 3, last: "2026-12-07", due: "2026-12-10"}), T0), "due", "到期");
    eq(srs.dueState(withSrs(card("today"), {reps: 1, s: 3, last: T0, due: "2026-12-13"}), T0), "today", "今天已浇");
    eq(srs.dueState(withSrs(card("early"), {reps: 1, s: 7, last: "2026-12-09", due: "2026-12-16"}), T0), "early", "还没到期");
    assert(srs.isEffective(card("new"), T0), "新卡应可浇");
    assert(!srs.isEffective(withSrs(card("today"), {last: T0}), T0), "今天已浇不应再算有效");
});

/* ---------- 结算 ---------- */

check("首次答对：S=1，发芽 → 幼苗，零叶 → 稀疏", () => {
    const c = card("analyze");
    const out = srs.applyReview(c, srs.RATE.GOOD, T0);
    assert(out.effective, "首次复习应有效");
    eq(out.srs, {s: 1, reps: 1, lapses: 0, last: T0, due: "2026-12-11"}, "记录");
    eq(out.card.stage, "幼苗", "阶段");
    eq(out.card.leafTier, "sparse", "叶量");
    eq(out.effects.direction, "up", "应算长了一点");
});

check("S 边际递减：1 → 3 → 7 → 16（记得）", () => {
    const seq = [];
    let c = card("grow");
    let day = T0;
    for (let i = 0; i < 4; i++) {
        const out = srs.applyReview(c, srs.RATE.GOOD, day);
        seq.push(out.srs.s);
        c = out.card;
        day = srs.addDays(day, out.srs.s);   /* 到期那天再复习 */
    }
    eq(seq, [1, 3, 7, 16], "S 序列");
});

check("模糊：S 涨得慢（1 → 2）", () => {
    const first = srs.applyReview(card("hazy"), srs.RATE.GOOD, T0).card;
    const out = srs.applyReview(first, srs.RATE.HAZY, "2026-12-11");
    eq(out.srs.s, 2, "S");
    eq(out.srs.reps, 2, "模糊也算一次成功复习");
});

check("答错：S 回落、掉叶、明天再来，不扣别的", () => {
    const c = withSrs(card("lapse"), {s: 7, reps: 3, last: "2026-12-01", due: "2026-12-08"});
    c.stage = "小树";
    c.leafTier = "dense";
    const out = srs.applyReview(c, srs.RATE.LOST, T0);
    assert(out.effective, "到期复习应有效");
    eq(out.srs.s, 4, "S 应回落（7 → 4）");
    eq(out.srs.lapses, 1, "记一次答错");
    eq(out.srs.reps, 3, "成功次数不变");
    eq(out.srs.due, "2026-12-11", "明天再来");
    eq(out.card.stage, "幼苗", "阶段应退回");
    eq(out.card.leafTier, "normal", "叶量应掉档");
    eq(out.effects.direction, "down", "答错应算掉叶");
});

check("答错从没成功过的卡：仍是发芽，不凭空长", () => {
    const out = srs.applyReview(card("fresh"), srs.RATE.LOST, T0);
    eq(out.srs.s, 0, "S 仍为 0");
    eq(out.card.stage, "发芽", "阶段");
    eq(out.card.leafTier, "zero", "叶量");
    eq(out.srs.due, "2026-12-11", "明天再来");
});

check("防刷：同日重复复习不改变调度状态", () => {
    const first = srs.applyReview(card("same"), srs.RATE.GOOD, T0).card;
    const again = srs.applyReview(first, srs.RATE.GOOD, T0);
    eq(again.effective, false, "不应有效");
    eq(again.reason, "today", "原因");
    eq(again.effects, null, "没有效果");
    eq(again.card, first, "卡应原样返回（同一份）");
});

check("防刷：提前复习不缩短间隔", () => {
    const c = withSrs(card("early"), {s: 7, reps: 3, last: "2026-12-09", due: "2026-12-16"});
    const out = srs.applyReview(c, srs.RATE.GOOD, T0);
    eq(out.effective, false, "不应有效");
    eq(out.reason, "early", "原因");
    eq(out.card, c, "卡应原样返回");
});

check("到期那天再复习：有效", () => {
    const c = withSrs(card("due"), {s: 3, reps: 2, last: "2026-12-07", due: T0});
    const out = srs.applyReview(c, srs.RATE.GOOD, T0);
    assert(out.effective, "到期应有效");
    eq(out.srs.s, 7, "S 3 → 7");
    eq(out.card.stage, "小树", "学会 → 小树");
});

check("浇水缓解枯萎 0.25，不会减成负数", () => {
    const c = withSrs(card("wither"), {s: 1, reps: 1, last: "2026-12-01", due: "2026-12-02"});
    c.overdue = 1.4;
    const a = srs.applyReview(c, srs.RATE.GOOD, T0);
    eq(a.card.overdue, 1.15, "1.4 → 1.15");
    c.overdue = 0.1;
    const b = srs.applyReview(c, srs.RATE.GOOD, T0);
    eq(b.card.overdue, 0, "0.1 → 0（不出现负数）");
});

check("纯函数：不改传进来的卡", () => {
    const c = card("pure");
    const before = JSON.stringify(c);
    srs.applyReview(c, srs.RATE.GOOD, T0);
    eq(JSON.stringify(c), before, "原卡不应被改");
});

/* ---------- S → 阶段 / 叶量 ---------- */

check("阶段与叶量由 S 推导", () => {
    eq([srs.stageOf({reps: 0, s: 0}), srs.leafTierOf({reps: 0, s: 0})], ["发芽", "zero"], "没成功过");
    eq([srs.stageOf({reps: 1, s: 1}), srs.leafTierOf({reps: 1, s: 1})], ["幼苗", "sparse"], "S=1");
    eq([srs.stageOf({reps: 2, s: 3}), srs.leafTierOf({reps: 2, s: 3})], ["幼苗", "normal"], "S=3");
    eq([srs.stageOf({reps: 3, s: 7}), srs.leafTierOf({reps: 3, s: 7})], ["小树", "dense"], "S=7 学会");
    eq([srs.stageOf({reps: 5, s: 30}), srs.leafTierOf({reps: 5, s: 30})], ["成材", "full"], "S=30 掌握");
});

/* ---------- 出题 ---------- */

const Q = (word, sense, extra) => Object.assign(withText(card(word), {sense: [sense]}), extra || {});

check("出题：没有释义栏就出不了题（不编题）", () => {
    const out = srs.buildQuiz(card("nosense"), {}, T0);
    eq(out.ok, false, "应失败");
    eq(out.reason, "noSense", "原因");
});

check("出题：新卡考认识，四选一，只有一个正确答案", () => {
    const c = Q("analyze", "v. 分析");
    const pool = {
        [c.id]: c,
        "20260101000002-bbbbbbb": Q("analysis", "n. 分析报告"),
        "20260101000003-ccccccc": Q("analyst", "n. 分析者"),
        "20260101000004-ddddddd": Q("figure out", "弄明白"),
    };
    const out = srs.buildQuiz(c, pool, T0);
    assert(out.ok, "应能出题");
    eq(out.type, "认识", "题型");
    eq(out.options.length, 4, "四个选项");
    eq(out.options.filter((o) => o.correct).length, 1, "只有一个正确");
    assert(out.options.some((o) => o.correct && o.text === "v. 分析"), "正确项应是本卡释义");
    const texts = out.options.map((o) => o.text);
    eq(new Set(texts).size, 4, "选项文本不能重复");
});

check("出题：干扰项优先取用户自己的近义词 / 反义词", () => {
    const c = Q("analyze", "v. 分析", {links: [{to: "20260101000009-zzzzzzz", kind: "syn"}]});
    const pool = {
        [c.id]: c,
        "20260101000002-bbbbbbb": Q("analysis", "n. 分析报告"),
        "20260101000003-ccccccc": Q("analyst", "n. 分析者"),
        "20260101000004-ddddddd": Q("figure out", "弄明白"),
        "20260101000009-zzzzzzz": Q("examine", "v. 检查"),
    };
    const out = srs.buildQuiz(c, pool, T0);
    const froms = out.options.filter((o) => !o.correct).map((o) => o.from);
    assert(froms.indexOf("20260101000009-zzzzzzz") >= 0, "近义词应进干扰项：" + froms.join(","));
});

check("出题：同一天同一张卡题目稳定（可复现）", () => {
    const c = Q("analyze", "v. 分析");
    const pool = {
        [c.id]: c,
        "20260101000002-bbbbbbb": Q("analysis", "n. 分析报告"),
        "20260101000003-ccccccc": Q("analyst", "n. 分析者"),
        "20260101000004-ddddddd": Q("figure out", "弄明白"),
    };
    const a = srs.buildQuiz(c, pool, T0);
    const b = srs.buildQuiz(c, pool, T0);
    eq(a.options, b.options, "两次出题应完全一致");
});

check("出题：园里只有这一张卡 → 没有干扰项，不硬凑", () => {
    const c = Q("lonely", "adj. 孤单的");
    const out = srs.buildQuiz(c, {[c.id]: c}, T0);
    eq(out.ok, false, "应失败");
    eq(out.reason, "noDistractor", "原因");
});

check("出题：S ≥ 7 改考回忆（看释义想词，翻面自评）", () => {
    const c = Q("recall", "v. 回想");
    c.srs = Object.assign(srs.newSrs(), {s: 7, reps: 3, last: "2026-12-01", due: "2026-12-08"});
    eq(srs.pickType(c), "回忆", "题型");
    const out = srs.buildQuiz(c, {[c.id]: c}, T0);
    assert(out.ok, "回忆题只需要本卡释义");
    eq(out.type, "回忆", "题型");
    eq(out.prompt, "v. 回想", "题干是释义");
    eq(out.word, "recall", "答案（面板在翻面前不显示）");
});

check("出题：选项文本过长会截断", () => {
    const long = "v. " + "很长".repeat(60);
    const c = Q("long", long);
    const pool = {
        [c.id]: c,
        "20260101000002-bbbbbbb": Q("a", "n. 甲"),
        "20260101000003-ccccccc": Q("b", "n. 乙"),
        "20260101000004-ddddddd": Q("c", "n. 丙"),
    };
    const out = srs.buildQuiz(c, pool, T0);
    assert(out.options.every((o) => o.text.length <= 90), "选项不应超过 90 字");
});

/* ---------- 施肥：填空出题 ---------- */

check("填空：答案唯一，提示能拼回原词", () => {
    const words = ["appetizing", "banana", "level", "figure out", "ex", "apt"];
    words.forEach((w) => {
        const q = srs.buildFillQuiz(card(w), {}, T0);
        assert(q.ok, w + " 应该能出题：" + (q.reason || ""));
        eq(q.type, srs.TYPE_FILL, "题型应为填空");
        eq(q.prompt.length, w.length, "提示长度应与原词一致（空格 / 连字符保留）");
        /* 把提示里的下划线换成答案，必须还原原词 */
        let first = q.prompt.indexOf("_");
        let last = q.prompt.lastIndexOf("_");
        const rebuilt = q.prompt.slice(0, first) + q.answer + q.prompt.slice(last + 1);
        eq(rebuilt, w, w + " 的挖空位置应能还原原词");
        /* 挖掉的片段在整词里只能出现一次 */
        const lower = w.toLowerCase();
        let count = 0, at = lower.indexOf(q.answer.toLowerCase());
        while (at >= 0) {
            count++;
            at = lower.indexOf(q.answer.toLowerCase(), at + 1);
        }
        eq(count, 1, w + " 的答案应唯一，实际出现 " + count + " 次");
    });
});

check("填空：判定忽略大小写与空白", () => {
    const q = srs.buildFillQuiz(card("appetizing"), {}, T0);
    assert(srs.checkFill(q, q.answer), "原样答案应判对");
    assert(srs.checkFill(q, q.answer.toUpperCase()), "大小写不应影响判定");
    assert(srs.checkFill(q, " " + q.answer + " "), "首尾空白不应影响判定");
    assert(!srs.checkFill(q, "wrong"), "错答案应判错");
    assert(!srs.checkFill(q, ""), "空答案应判错");
    assert(!srs.checkFill({ok: false}, "x"), "无效题目不应判对");
});

check("填空：同一天同一张卡的题稳定", () => {
    const c = card("delectable");
    const a = srs.buildFillQuiz(c, {}, T0);
    const b = srs.buildFillQuiz(c, {}, T0);
    eq({prompt: a.prompt, answer: a.answer}, {prompt: b.prompt, answer: b.answer}, "同日同题应一致");
});

check("填空：没有词形时明确出不了题", () => {
    const q = srs.buildFillQuiz(card(""), {}, T0);
    eq(q, {ok: false, reason: "noWord"}, "空词形应给 noWord");
});

check("填空：只挖到一半以内，至少留一半字母当提示", () => {
    ["appetizing", "flavorful", "delectable", "yummy", "tasty"].forEach((w) => {
        const q = srs.buildFillQuiz(card(w), {}, T0);
        assert(q.blanks <= Math.ceil(w.length / 2), w + " 挖空不应超过一半：" + q.blanks);
        assert(q.prompt.replace(/_/g, "").length >= Math.floor(w.length / 2),
            w + " 提示字母不应少于一半");
    });
});

/* ------------------------------------------------------------------ */

console.log("复习调度与出题：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
