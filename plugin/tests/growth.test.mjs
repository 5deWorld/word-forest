/**
 * 双轨成长（growth.js）的测试。
 *
 * 守住民用户定的规矩：
 *   · 当前主路径：任何一次闪卡评分都攒浇水次数（bankWater）→ 用户手动浇水（useWater）+ 做题施肥（applyFert）；
 *   · 评分按掌握度调本阶段浇水门槛：easy −1 / good 0 / hard +1 / again +2（clamp −1..+4）；
 *     掌握差要浇更多次水 → 得回闪卡多复习几次才攒得够额度；只调门槛、不扣已有进度；
 *   · **一天可浇多次**：每卡每天最多攒 3 次浇水次数、最多囤 9 次、最多浇 3 次水；
 *     每日计数跨天归零，升级不重置，防连刷也防一天冲多级；
 *   · 浇水进度满有效门槛才解锁施肥，双满才升阶段；基础门槛 3/1、5/2、8/3，成材封顶；
 *   · 做题答错只停枯不惩罚（touch）；形态 stage / leafTier 只由阶段决定。
 *   · 旧 applyWater 留作远期自研 SRS，下面前半段测试仍覆盖它。
 *
 * 运行：node tests/growth.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const G = require(join(here, "..", "src", "growth.js"));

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

const DAY = G.DAY_MS;
const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const card = (over) => Object.assign({id: "b1", word: "analyze", stage: "发芽", leafTier: "zero", overdue: 0, grow: G.newGrow()}, over || {});

check("门槛表：3/1、5/2、8/3，成材封顶", () => {
    eq(G.STEPS, [{water: 3, fert: 1}, {water: 5, fert: 2}, {water: 8, fert: 3}], "门槛");
    eq(G.STAGES, ["发芽", "幼苗", "小树", "成材"], "阶段名");
});

check("每日上限常量：攒 3 次 / 浇 3 次 / 囤 9 次", () => {
    eq([G.DAILY_BANK_MAX, G.DAILY_WATER_MAX, G.BANK_CAP], [3, 3, 9], "上限");
    const g = G.newGrow();
    eq([g.bankDay, g.bankToday, g.waterDay, g.waterToday], ["", 0, "", 0], "当日计数初值");
});

check("新卡：发芽、水肥 0、不枯、施肥未解锁", () => {
    const c = card();
    const p = G.progressOf(c.grow);
    eq([p.stage, p.water, p.fert, p.waterNeed, p.fertNeed, p.unlocked, p.mature],
        [0, 0, 0, 3, 1, false, false], "初始进度");
    eq([p.canWater, p.bankLeftToday, p.waterLeftToday], [0, 3, 3], "今日额度");
    eq(G.overdueOf(c.grow, NOW + 365 * DAY), 0, "新卡不枯");
});

check("浇水满 3 次前施肥无效：先浇水才能施肥", () => {
    let c = card();
    /* 浇水没满时施肥：不计、reason=need-water */
    const blocked = G.applyFert(c, "2026-12-16", NOW);
    eq([blocked.counted, blocked.reason, blocked.grow.fert], [false, "need-water", 0], "施肥被挡");
    /* 浇两次水 */
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    eq(G.progressOf(c.grow).water, 2, "浇水 2 次");
    eq(G.progressOf(c.grow).unlocked, false, "还没解锁");
});

check("浇水满门槛后解锁施肥，双满升到幼苗并清零本阶计数", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    c = G.applyWater(c, "2026-12-18", NOW + 2 * DAY).card;   // 水 3/3
    eq(G.progressOf(c.grow).unlocked, true, "浇水满解锁");
    eq(G.stageName(c.grow), "发芽", "还没施肥不升级");
    const fert = G.applyFert(c, "2026-12-18", NOW + 2 * DAY); // 肥 1/1
    eq([fert.counted, fert.leveled, fert.reason], [true, true, "leveled"], "施肥后升级");
    eq(G.stageName(fert.card.grow), "幼苗", "升到幼苗");
    eq(G.leafTierOf(fert.card.grow), "sparse", "叶量同步");
    eq([fert.card.grow.water, fert.card.grow.fert], [0, 0], "本阶计数清零");
    eq(G.progressOf(fert.card.grow).waterNeed, 5, "下一阶门槛 5/2");
});

check("同日同卡重复浇水 / 施肥只计一次，但都刷新 lastCare", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    const again = G.applyWater(c, "2026-12-16", NOW + 3600000);
    eq([again.counted, again.reason, again.grow.water], [false, "today", 1], "同日不重复计");
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    c = G.applyWater(c, "2026-12-18", NOW + 2 * DAY).card;
    c = G.applyFert(c, "2026-12-18", NOW + 2 * DAY).card;
    const fertAgain = G.applyFert(c, "2026-12-18", NOW + 2 * DAY + 1000);
    eq([fertAgain.counted, fertAgain.grow.fert], [false, 0], "同日施肥不重复计（已升阶则 fert=0）");
});

check("again / hard 只停枯，不计数、不掉阶段、不倒扣", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    const touched = G.touch(c, NOW + 2 * DAY);
    eq([touched.counted, touched.leveled, touched.reason], [false, false, "touch"], "touch 不计数");
    eq([touched.grow.water, touched.grow.fert], [c.grow.water, c.grow.fert], "计数不变");
    eq(G.stageName(touched.grow), G.stageName(c.grow), "阶段不回退");
});

check("枯萎只由距上次照料的时间决定，宽限随阶段变长", () => {
    let c = card();
    const t = G.applyWater(c, "2026-12-16", NOW).card;   // lastCare = NOW
    eq(G.overdueOf(t.grow, NOW + 7 * DAY), 0, "宽限内不枯");
    eq(G.overdueOf(t.grow, NOW + 7 * DAY + 3.5 * DAY), 0.5, "逾期半个宽限");
    eq(G.overdueOf(t.grow, NOW + 14 * DAY), 1, "逾期一个宽限全枯");
    /* touch 后立刻停枯 */
    const touched = G.touch(t, NOW + 14 * DAY);
    eq(G.overdueOf(touched.grow, NOW + 14 * DAY), 0, "照料后停枯");
});

check("一路走到成材：3/1 → 5/2 → 8/3 后封顶", () => {
    let c = card();
    const step = (n) => Array.from({length: n}, (_, i) => i + 1);
    /* 阶段 0：3 水 1 肥 */
    step(3).forEach((d) => { c = G.applyWater(c, "2026-12-" + String(d).padStart(2, "0"), NOW + d * DAY).card; });
    c = G.applyFert(c, "2026-12-03", NOW + 3 * DAY).card;
    eq(G.stageName(c.grow), "幼苗", "→ 幼苗");
    /* 阶段 1：5 水 2 肥 */
    step(5).forEach((d) => { c = G.applyWater(c, "2026-12-" + String(d + 3).padStart(2, "0"), NOW + (d + 3) * DAY).card; });
    step(2).forEach((d) => { c = G.applyFert(c, "2026-12-" + String(d + 8).padStart(2, "0"), NOW + (d + 8) * DAY).card; });
    eq(G.stageName(c.grow), "小树", "→ 小树");
    /* 阶段 2：8 水 3 肥 */
    step(8).forEach((d) => { c = G.applyWater(c, "2027-01-" + String(d).padStart(2, "0"), NOW + (d + 10) * DAY).card; });
    step(3).forEach((d) => { c = G.applyFert(c, "2027-01-" + String(d + 8).padStart(2, "0"), NOW + (d + 18) * DAY).card; });
    eq([G.stageName(c.grow), G.leafTierOf(c.grow)], ["成材", "full"], "→ 成材满冠");
    eq(G.progressOf(c.grow).mature, true, "成材标记");
    /* 成材后再浇水施肥：不计数 */
    const after = G.applyWater(c, "2027-02-01", NOW + 40 * DAY);
    eq([after.counted, after.reason], [false, "mature"], "成材封顶");
});

check("applyToCard 不改入参，形态与枯萎同步", () => {
    const c = card();
    const g = Object.assign(G.newGrow(), {stage: 2, water: 5, fert: 1, lastCare: new Date(NOW - 40 * DAY).toISOString()});
    const next = G.applyToCard(c, g, NOW);
    eq([next.stage, next.leafTier], ["小树", "dense"], "阶段 / 叶量");
    assert(next.overdue > 0, "久未照料应枯");
    eq([c.stage, c.leafTier, c.overdue], ["发芽", "zero", 0], "入参未改");
});

/* ---- 当前主路径：闪卡攒次数 → 用户手动浇水（一天可多次、但都有上限） ---- */

check("bankWater：同日最多攒 3 次，第 4 次被当日上限挡住，跨日重置", () => {
    let c = card();
    const one = G.bankWater(c, "good", "2026-12-16", NOW);
    eq([one.counted, one.grow.bank, one.grow.water], [true, 1, 0], "攒一次、不浇水");
    eq([one.grow.bankDay, one.grow.bankToday], ["2026-12-16", 1], "当日计数");
    c = G.bankWater(one.card, "again", "2026-12-16", NOW + 1000).card;
    c = G.bankWater(c, "hard", "2026-12-16", NOW + 2000).card;
    eq([c.grow.bank, c.grow.bankToday], [3, 3], "同日可攒 3 次");
    const tooMany = G.bankWater(c, "easy", "2026-12-16", NOW + 3000);
    eq([tooMany.counted, tooMany.reason, tooMany.grow.bank, tooMany.grow.bankToday],
        [false, "today", 3, 3], "当天攒满 3 次后不再攒");
    const next = G.bankWater(tooMany.card, "good", "2026-12-17", NOW + DAY);
    eq([next.counted, next.grow.bank, next.grow.bankDay, next.grow.bankToday],
        [true, 4, "2026-12-17", 1], "隔天额度归零、可再攒");
    assert(one.grow.lastCare, "攒次数也刷新照料时间");
});

check("bankWater：额度最多囤 9 次，囤满后不再攒（先浇一些再说）", () => {
    let c = card();
    for (let d = 1; d <= 4; d++) {
        const day = "2026-12-" + String(d).padStart(2, "0");
        for (let k = 0; k < 3; k++) {
            c = G.bankWater(c, "good", day, NOW + (d - 1) * DAY + k * 1000).card;
        }
    }
    eq(c.grow.bank, 9, "攒满 9 次");
    const full = G.bankWater(c, "good", "2026-12-05", NOW + 4 * DAY);
    eq([full.counted, full.reason, full.grow.bank], [false, "full", 9], "囤满被挡");
    const watered = G.useWater(full.card, "2026-12-05", NOW + 4 * DAY).card;
    const again = G.bankWater(watered, "easy", "2026-12-05", NOW + 4 * DAY + 1000);
    eq([again.counted, again.grow.bank], [true, 9], "浇掉一次后又能攒");
});

check("同日多次评分：每次有效攒次数都按掌握度调 thirst（clamp 保护）", () => {
    let c = card();
    c = G.bankWater(c, "again", "2026-12-16", NOW).card;
    c = G.bankWater(c, "again", "2026-12-16", NOW + 1000).card;
    c = G.bankWater(c, "easy", "2026-12-16", NOW + 2000).card;
    eq([c.grow.thirst, c.grow.bank], [3, 3], "again+again+easy = +3");
    eq(G.progressOf(c.grow).waterNeed, 6, "门槛 3 + 3 = 6");
    eq(G.progressOf(c.grow).water, 0, "已有进度不倒扣");
});

check("useWater：一天可连浇 3 次，第 4 次被每日上限挡住，跨日重置", () => {
    let c = card();
    /* 两天各攒 3 次 → 6 次额度（额度可囤，浇水才消耗） */
    for (let d = 16; d <= 17; d++) {
        for (let k = 0; k < 3; k++) {
            c = G.bankWater(c, "good", "2026-12-" + d, NOW + (d - 16) * DAY + k * 1000).card;
        }
    }
    eq(c.grow.bank, 6, "攒 6 次");
    const one = G.useWater(c, "2026-12-17", NOW + DAY + 10000);
    eq([one.counted, one.grow.bank, one.grow.water, one.grow.waterToday], [true, 5, 1, 1], "浇一次");
    const two = G.useWater(one.card, "2026-12-17", NOW + DAY + 11000);
    const three = G.useWater(two.card, "2026-12-17", NOW + DAY + 12000);
    eq([two.counted, three.counted, three.grow.water, three.grow.waterToday],
        [true, true, 3, 3], "同日连浇 3 次");
    const fourth = G.useWater(three.card, "2026-12-17", NOW + DAY + 13000);
    eq([fourth.counted, fourth.reason, fourth.grow.water, fourth.grow.bank],
        [false, "today", 3, 3], "当天浇满 3 次后不可再浇（额度还在）");
    /* 次日：当日计数归零，囤着的额度继续能用 */
    const w = G.useWater(fourth.card, "2026-12-18", NOW + 2 * DAY);
    eq([w.counted, w.grow.waterToday, w.grow.water], [true, 1, 4], "跨天归零后可再浇");
    eq(G.progressOf(w.grow, "2026-12-18").canWater, 2, "还剩 2 次额度、当日还能浇 2 次");
});

check("progressOf：canWater 受额度与每日上限双重约束", () => {
    const g = Object.assign(G.newGrow(), {
        bank: 9, bankDay: "2026-12-16", bankToday: 3, waterDay: "2026-12-16", waterToday: 1,
    });
    const p = G.progressOf(g, "2026-12-16");
    eq([p.bankToday, p.bankLeftToday, p.waterToday, p.waterLeftToday, p.canWater], [3, 0, 1, 2, 2], "当日额度");
    const tomorrow = G.progressOf(g, "2026-12-17");
    eq([tomorrow.bankToday, tomorrow.waterToday, tomorrow.canWater], [0, 0, 3], "跨天全部归零");
});

check("useWater：次数不足 / 成材时不计数", () => {
    const c = card();
    const empty = G.useWater(c, "2026-12-16", NOW);
    eq([empty.counted, empty.reason, empty.grow.water], [false, "empty", 0], "无次数无效");
    const mature = card({grow: Object.assign(G.newGrow(), {stage: 3, bank: 5})});
    const m = G.useWater(mature, "2026-12-16", NOW);
    eq([m.counted, m.reason], [false, "mature"], "成材封顶");
});

check("攒次数 + 手动浇水：双满仍正常升阶段", () => {
    let c = card();
    /* 一天攒 3 次，连浇 3 次（正好用满每日上限） */
    ["2026-12-16", "2026-12-16", "2026-12-16"].forEach((d, i) => {
        c = G.bankWater(c, "good", d, NOW + i * 1000).card;
    });
    [0, 1, 2].forEach((i) => { c = G.useWater(c, "2026-12-16", NOW + 5000 + i * 1000).card; });
    eq([G.progressOf(c.grow).water, G.progressOf(c.grow).unlocked], [3, true], "浇水满解锁施肥");
    const fert = G.applyFert(c, "2026-12-16", NOW + 3 * DAY);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)], [true, true, "幼苗"], "双满升幼苗");
    eq([fert.card.grow.bank, fert.card.grow.water, fert.card.grow.fert], [0, 0, 0], "升级清零本阶计数");
});

/* ---- 掌握度 → 本阶段浇水门槛 ---- */

check("评分映射：easy −1 / good 0 / hard +1 / again +2，clamp 到 −1..+4", () => {
    eq(G.THIRST_DELTA, {easy: -1, good: 0, hard: 1, again: 2}, "映射表");
    eq([G.THIRST_MIN, G.THIRST_MAX], [-1, 4], "上下限");
    let c = card();
    const e = G.bankWater(c, "easy", "2026-12-16", NOW);
    eq([e.grow.thirst, e.waterNeed, e.grow.bank], [-1, 2, 1], "easy 省水，但仍攒一次");
    const g = G.bankWater(c, "good", "2026-12-16", NOW);
    eq([g.grow.thirst, g.waterNeed], [0, 3], "good 不变");
    const h = G.bankWater(c, "hard", "2026-12-16", NOW);
    eq([h.grow.thirst, h.waterNeed, h.grow.bank], [1, 4, 1], "hard 更渴，也攒一次");
    const a = G.bankWater(c, "again", "2026-12-16", NOW);
    eq([a.grow.thirst, a.waterNeed, a.grow.bank], [2, 5, 1], "again 最渴，也攒一次");
    assert(a.grow.lastCare, "重试也刷新照料时间");
});

check("掌握差 → 门槛更高 → 解锁施肥需要更多浇水次数（也就得更多复习攒额度）", () => {
    let c = card();
    /* 三次 again（不同日）：门槛 3 → 4（clamp 上限），攒到 3 次额度 */
    ["16", "17", "18"].forEach((d, i) => {
        c = G.bankWater(c, "again", "2026-12-" + d, NOW + i * DAY).card;
    });
    eq([G.progressOf(c.grow).thirst, G.progressOf(c.grow).waterNeed, c.grow.bank], [4, 7, 3], "更渴、额度还是会攒");
    [0, 1, 2].forEach((i) => { c = G.useWater(c, "2026-12-18", NOW + 3 * DAY + i * 1000).card; });
    eq(G.progressOf(c.grow).water, 3, "浇了 3 次");
    eq(G.progressOf(c.grow).unlocked, false, "3 次不够，施肥还没解锁");
    const blocked = G.applyFert(c, "2026-12-19", NOW + 4 * DAY);
    eq([blocked.counted, blocked.reason], [false, "need-water"], "施肥仍被挡");
});

check("掌握好 → 门槛降低 → 少浇几次就能升级；升级后 thirst 清零", () => {
    let c = card();
    /* 连续 easy：thirst 最低 −1，门槛 2；攒 3 次额度（够用） */
    ["16", "17", "18"].forEach((d, i) => {
        c = G.bankWater(c, "easy", "2026-12-" + d, NOW + i * DAY).card;
    });
    eq(G.progressOf(c.grow).waterNeed, 2, "门槛降到 2");
    c = G.useWater(c, "2026-12-18", NOW + 3 * DAY).card;
    c = G.useWater(c, "2026-12-18", NOW + 3 * DAY + 1000).card;
    eq(G.progressOf(c.grow).unlocked, true, "浇 2 次就解锁");
    const fert = G.applyFert(c, "2026-12-19", NOW + 4 * DAY);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)], [true, true, "幼苗"], "双满升幼苗");
    eq([fert.card.grow.thirst, G.progressOf(fert.card.grow).waterNeed], [0, 5], "新阶段门槛回到基础 5");
});

check("thirst 有上下限：连刷 again 不拉爆，easy 最多省 1 次", () => {
    let c = card();
    for (let i = 0; i < 10; i++) {
        c = G.bankWater(c, "again", "2026-12-" + String(i + 1).padStart(2, "0"), NOW + i * DAY).card;
    }
    eq(G.progressOf(c.grow).thirst, 4, "上限 +4");
    eq(G.progressOf(c.grow).waterNeed, 7, "3 + 4 = 7");
    eq(G.progressOf(c.grow).water, 0, "已有进度不倒扣");
    let easy = card();
    for (let i = 0; i < 6; i++) {
        easy = G.bankWater(easy, "easy", "2026-12-" + String(i + 1).padStart(2, "0"), NOW + i * DAY).card;
    }
    eq(G.progressOf(easy.grow).thirst, -1, "下限 −1");
    eq(G.progressOf(easy.grow).waterNeed, 2, "3 − 1 = 2");
});

console.log("双轨成长：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
