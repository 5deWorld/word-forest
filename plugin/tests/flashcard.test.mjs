/**
 * 闪卡投影（flashcard.js）的测试。
 *
 * 重点守住用户定的那条规矩：**again 是努力，不是惩罚**。
 * 以及由此派生出的单调 S、停枯、动作判定与冷路径吸收。
 *
 * 运行：node tests/flashcard.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const F = require(join(here, "..", "src", "flashcard.js"));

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

const DAY = F.DAY_MS;
const LR = "2026-12-01T00:00:00.000Z";
const LRMS = Date.parse(LR);

/** 造一份快照：距上次复习 intervalDays 天后到期。 */
const snap = (intervalDays, over) => Object.assign({
    blockID: "20261201000001-aaaaaaa",
    cardID: "card1",
    reps: 1,
    lapses: 0,
    state: 2,
    due: new Date(LRMS + intervalDays * DAY).toISOString(),
    lastReview: LR,
    dueMs: LRMS + intervalDays * DAY,
    lastReviewMs: LRMS,
}, over || {});

check("没制卡 / 没复习过 → 发芽零叶，枯萎为 0", () => {
    const fc = F.project(null, null, LRMS);
    eq([fc.s, fc.stage, fc.leafTier], [0, "发芽", "zero"], "空投影");
    eq(F.overdueOf(fc, LRMS + 365 * DAY), 0, "新卡不枯");
});

check("成功复习按间隔抬 S：10 天 → 大树 / dense", () => {
    const fc = F.project(snap(10), null, LRMS);
    eq(fc.s, 10, "S");
    eq(fc.stage, "大树", "阶段");
    eq(fc.leafTier, "dense", "叶量");
});

check("again 把 due 压到分钟级：S / 阶段 / 叶量全部保持，且立即停枯", () => {
    const grown = F.project(snap(10), null, LRMS);
    const now = LRMS + 12 * DAY;
    /* 模拟 FSRS 的 again：lastReview 刷新到当下，due 只有 1 分钟之后 */
    const again = snap(1 / 1440, {
        lastReview: new Date(now).toISOString(),
        lastReviewMs: now,
        due: new Date(now + 60000).toISOString(),
        dueMs: now + 60000,
        lapses: 1,
    });
    const fc = F.project(again, grown, now + 5 * 60000);
    eq(fc.s, 10, "S 不倒扣");
    eq(fc.stage, "大树", "阶段不回退");
    eq(fc.leafTier, "dense", "叶量不掉档");
    eq(fc.lapses, 1, "lapses 只记录，不参与树状态");
    eq(F.overdueOf(fc, now + 5 * 60000), 0, "复习后停枯");
});

check("分钟级间隔不会把 S 刷成 1 天（既不奖也不罚）", () => {
    const fc = F.project(snap(1 / 1440), null, LRMS);
    eq([fc.s, fc.stage, fc.leafTier], [0, "发芽", "zero"], "新卡 again 后仍是发芽");
});

check("枯萎只由「多久没来」决定：lastReview + S 之后开始枯", () => {
    const fc = F.project(snap(10), null, LRMS);
    eq(F.overdueOf(fc, LRMS + 10 * DAY), 0, "到期点不枯");
    eq(F.overdueOf(fc, LRMS + 15 * DAY), 0.5, "逾期半个 S");
    eq(F.overdueOf(fc, LRMS + 20 * DAY), 1, "逾期一个 S 全枯");
});

check("冷路径没有事件：快照里的新间隔被 max 正常吸收", () => {
    const old = F.project(snap(10), null, LRMS);
    const fresh = F.project(snap(40), old, LRMS);
    eq(fresh.s, 40, "S 抬到新间隔");
    eq(fresh.stage, "成材", "阶段升档");
    eq(fresh.leafTier, "full", "叶量满冠");
});

check("S 单调：间隔缩短也不会把树改小", () => {
    const old = F.project(snap(40), null, LRMS);
    const fc = F.project(snap(2), old, LRMS);
    eq(fc.s, 40, "S 保留历史峰值");
    eq(fc.stage, "成材", "阶段不动");
});

check("评分映射：1=again 2=hard 3=good 4=easy，翻面/跳过无动作", () => {
    eq([1, 2, 3, 4, "-1", "-2", "-3", 9].map(F.ratingOf),
        ["again", "hard", "good", "easy", null, null, null, null], "评分映射");
});

check("动作判定：again 无动作；hard 升档施肥，未升档浇水；good/easy 浇水", () => {
    const low = {stage: "幼苗", leafTier: "sparse"};
    const high = {stage: "大树", leafTier: "dense"};
    eq(F.actionOf("again", high, low), null, "again 不播动画");
    eq(F.actionOf("hard", low, high), "fert", "hard 升档施肥");
    eq(F.actionOf("hard", low, low), "water", "hard 未升档按浇水");
    eq(F.actionOf("good", low, high), "water", "good 浇水");
    eq(F.actionOf("easy", low, low), "water", "easy 浇水");
});

check("snapshotMap 按 id 对号入座，忽略没制卡的块", () => {
    const blocks = [
        {id: "b1", riffCardID: "c1", riffCard: {due: LR, reps: 2, lapses: 0, state: 2, lastReview: LR}},
        {id: "b2", riffCardID: "", riffCard: null},
    ];
    const m = F.snapshotMap({blocks});
    eq(Object.keys(m), ["b1"], "只收已制卡的块");
    eq(m.b1.cardID, "c1", "卡 ID");
});

check("applyToCard 让 fc 与 stage / leafTier / overdue 同步，且不改入参", () => {
    const card = {id: "b1", stage: "发芽", leafTier: "zero", overdue: 0};
    const fc = F.project(snap(10), null, LRMS);
    const next = F.applyToCard(card, fc, LRMS + 15 * DAY);
    eq([next.stage, next.leafTier, next.overdue], ["大树", "dense", 0.5], "同步后的树状态");
    eq([card.stage, card.leafTier, card.overdue], ["发芽", "zero", 0], "入参未被改动");
});

check("内核零时间 lastReview（从没复习过）不会被当成超长间隔", () => {
    eq(F.parseTime("0001-01-01T00:00:00Z"), 0, "零时间当 0");
    eq(F.parseTime(LR), LRMS, "正常时间照常解析");
    const never = snap(10, {lastReview: "0001-01-01T00:00:00Z", lastReviewMs: 0});
    const fc = F.project(never, null, LRMS);
    eq([fc.s, fc.stage, fc.leafTier], [0, "发芽", "zero"], "没复习过就不成长");
});

check("eventRatingOf 兼容两代思源的评分事件", () => {
    eq(F.eventRatingOf({type: "3", card: {blockID: "b1"}}), "good", "3.8.x type");
    eq(F.eventRatingOf({rating: "again", cardID: "c1"}), "again", "3.9.0 V2 rating");
    eq(F.eventRatingOf({rating: "easy", cardID: "c1"}), "easy", "3.9.0 easy");
    eq(F.eventRatingOf({rating: "hard", cardID: "c1"}), "hard", "3.9.0 hard");
    eq(F.eventRatingOf({rating: "unknown", cardID: "c1"}), null, "未知评分名不算");
    eq(F.eventRatingOf({cardID: "c1", sessionID: "s1"}), null, "V2 非评分事件不算");
    eq(F.eventRatingOf({type: "-1"}), null, "翻面 / 跳过不算");
    eq(F.eventRatingOf(null), null, "空载荷");
});

console.log("闪卡投影：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
