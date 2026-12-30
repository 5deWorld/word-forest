/**
 * 双轨成长（growth.js）的测试。
 *
 * 守住民用户定的规矩：
 *   · 每次闪卡评分（bankWater）同时攒一次浇水次数（bank）和一次施肥次数（fertBank），两种次数都无上限；
 *   · 浇水两条路：答题浇水（quizWater，答对立刻 water+1，每天最多 3 次、答错不占名额）
 *     与次数浇水（useWater，消耗 bank，无上限）；施肥（applyFert）消耗 fertBank，无上限；
 *   · 评分按掌握度调本阶段浇水门槛：easy −1 / good 0 / hard +1 / again +2（clamp −1..+4）；
 *     掌握差要浇更多次水；只调门槛、不扣已有进度；
 *   · 浇水进度满有效门槛才解锁施肥，双满才升阶段；基础门槛 3/1、5/2、8/3、12/4，成材封顶；
 *   · 答题答错只停枯不惩罚（touch）；形态 stage / leafTier 只由阶段决定。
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
/* 测试卡默认给足施肥次数（fertBank），让门槛/升级链路测试专注验证水肥进度；
   「施肥次数消耗 / 不足」有专门的用例覆盖。 */
const card = (over) => Object.assign({id: "b1", word: "analyze", stage: "发芽", leafTier: "zero", overdue: 0,
    grow: Object.assign(G.newGrow(), {fertBank: 99})}, over || {});

check("门槛表：3/1、5/2、8/3、12/4，成材封顶", () => {
    eq(G.STEPS, [{water: 3, fert: 1}, {water: 5, fert: 2}, {water: 8, fert: 3}, {water: 12, fert: 4}], "门槛");
    eq(G.STAGES, ["发芽", "幼苗", "小树", "大树", "成材"], "阶段名");
    eq(G.LEAF_TIERS, ["zero", "sparse", "normal", "dense", "full"], "叶量档位与阶段一一对应");
});

check("次数无上限：growth 不再导出攒水/浇水的上限常量；答题浇水唯一上限 3", () => {
    eq([G.DAILY_BANK_MAX, G.DAILY_WATER_MAX, G.BANK_CAP], [undefined, undefined, undefined], "无上限常量");
    eq(G.QUIZ_WATER_MAX, 3, "答题浇水每天上限 3 次");
    const g = G.newGrow();
    eq([g.bankDay, g.bankToday, g.waterDay, g.waterToday], ["", 0, "", 0], "当日计数初值");
    eq([g.quizDay, g.quizToday, g.bank, g.fertBank], ["", 0, 0, 0], "答题计数 / 两种次数初值");
});

check("新卡：发芽、水肥 0、不枯、施肥未解锁", () => {
    const c = card();
    const p = G.progressOf(c.grow);
    eq([p.stage, p.water, p.fert, p.waterNeed, p.fertNeed, p.unlocked, p.mature],
        [0, 0, 0, 3, 1, false, false], "初始进度");
    eq([p.canWater, p.bankToday, p.waterToday], [0, 0, 0], "无次数、今日统计为 0");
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

check("一路走到成材：3/1 → 5/2 → 8/3 → 12/4 后封顶", () => {
    let c = card();
    let d = 1;
    const day = () => new Date(NOW + d * DAY).toISOString().slice(0, 10);
    const water = (n) => {
        for (let i = 0; i < n; i++) {
            c = G.applyWater(c, day(), NOW + d * DAY).card;
            d++;
        }
    };
    const fert = (n) => {
        for (let i = 0; i < n; i++) {
            c = G.applyFert(c, day(), NOW + d * DAY).card;
            d++;
        }
    };
    water(3); fert(1);
    eq(G.stageName(c.grow), "幼苗", "→ 幼苗");
    water(5); fert(2);
    eq(G.stageName(c.grow), "小树", "→ 小树");
    water(8); fert(3);
    eq([G.stageName(c.grow), G.leafTierOf(c.grow)], ["大树", "dense"], "→ 大树茂密");
    water(12); fert(4);
    eq([G.stageName(c.grow), G.leafTierOf(c.grow)], ["成材", "full"], "→ 成材满冠");
    eq(G.progressOf(c.grow).mature, true, "成材标记");
    /* 成材后再浇水施肥：不计数 */
    const after = G.applyWater(c, day(), NOW + d * DAY);
    eq([after.counted, after.reason], [false, "mature"], "成材封顶");
});

check("applyToCard 不改入参，形态与枯萎同步", () => {
    const c = card();
    const g = Object.assign(G.newGrow(), {stage: 2, water: 5, fert: 1, lastCare: new Date(NOW - 40 * DAY).toISOString()});
    const next = G.applyToCard(c, g, NOW);
    eq([next.stage, next.leafTier], ["小树", "normal"], "阶段 / 叶量");
    assert(next.overdue > 0, "久未照料应枯");
    eq([c.stage, c.leafTier, c.overdue], ["发芽", "zero", 0], "入参未改");
});

/* ---- 当前主路径：闪卡攒次数 → 用户手动浇水（次数无上限） ---- */

check("bankWater：同日可连攒，不限次数、不看库存，成材才停", () => {
    let c = card();
    const one = G.bankWater(c, "good", "2026-12-16", NOW);
    eq([one.counted, one.grow.bank, one.grow.water], [true, 1, 0], "攒一次、不浇水");
    eq([one.grow.bankDay, one.grow.bankToday], ["2026-12-16", 1], "当日计数");
    c = G.bankWater(one.card, "again", "2026-12-16", NOW + 1000).card;
    c = G.bankWater(c, "hard", "2026-12-16", NOW + 2000).card;
    eq([c.grow.bank, c.grow.bankToday], [3, 3], "同日攒 3 次");
    /* 第 4 次、第 5 次照攒不误 —— 无每日上限 */
    c = G.bankWater(c, "easy", "2026-12-16", NOW + 3000).card;
    const fifth = G.bankWater(c, "good", "2026-12-16", NOW + 4000);
    eq([fifth.counted, fifth.reason, fifth.grow.bank, fifth.grow.bankToday],
        [true, "ok", 5, 5], "同日第 5 次仍可攒，无上限");
    const next = G.bankWater(fifth.card, "good", "2026-12-17", NOW + DAY);
    eq([next.counted, next.grow.bank, next.grow.bankDay, next.grow.bankToday],
        [true, 6, "2026-12-17", 1], "跨天当日计数归零、库存继续累加");
    assert(one.grow.lastCare, "攒次数也刷新照料时间");
});

check("bankWater：库存可无限囤，超过 9 次照攒", () => {
    let c = card();
    /* 连攒 12 次 → 库存 12（旧版会卡在 9） */
    for (let i = 0; i < 12; i++) {
        c = G.bankWater(c, "good", "2026-12-16", NOW + i * 1000).card;
    }
    eq(c.grow.bank, 12, "库存 12、不受囤积上限约束");
    const more = G.bankWater(c, "good", "2026-12-16", NOW + 12 * 1000);
    eq([more.counted, more.reason, more.grow.bank], [true, "ok", 13], "第 13 次仍能攒");
    /* 成材后不再攒 */
    const mature = card({grow: Object.assign(G.newGrow(), {stage: 4})});
    const m = G.bankWater(mature, "good", "2026-12-16", NOW);
    eq([m.counted, m.reason, m.grow.bank], [false, "mature", 0], "成材后不再攒次数");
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

check("useWater：攒几次就能连浇几次，同日不限次数", () => {
    /* 大树阶段门槛 12，连浇 6 次不会先撞上「水已满」守卫 */
    let c = card({grow: Object.assign(G.newGrow(), {stage: 3})});
    /* 攒 6 次 → 连浇 6 次，同日不设上限 */
    for (let i = 0; i < 6; i++) {
        c = G.bankWater(c, "good", "2026-12-16", NOW + i * 1000).card;
    }
    eq(c.grow.bank, 6, "攒 6 次");
    for (let i = 0; i < 6; i++) {
        const r = G.useWater(c, "2026-12-16", NOW + 10000 + i * 1000);
        assert(r.counted, "同日第 " + (i + 1) + " 次浇水应有效");
        c = r.card;
    }
    eq([c.grow.bank, c.grow.water, c.grow.waterToday], [0, 6, 6], "同日连浇 6 次、次数耗尽");
    const seventh = G.useWater(c, "2026-12-16", NOW + 20000);
    eq([seventh.counted, seventh.reason], [false, "empty"], "次数用完才挡住（empty，非 today）");
});

check("progressOf：canWater 只看库存，今日计数仅展示", () => {
    const g = Object.assign(G.newGrow(), {
        bank: 12, bankDay: "2026-12-16", bankToday: 9, waterDay: "2026-12-16", waterToday: 8,
    });
    const p = G.progressOf(g, "2026-12-16");
    eq([p.bankToday, p.waterToday, p.canWater], [9, 8, 12], "当日已浇 8 次仍能浇 12 次");
    const tomorrow = G.progressOf(g, "2026-12-17");
    eq([tomorrow.bankToday, tomorrow.waterToday, tomorrow.canWater], [0, 0, 12], "跨天计数归零、库存不变");
});

check("useWater：次数不足 / 成材时不计数", () => {
    const c = card();
    const empty = G.useWater(c, "2026-12-16", NOW);
    eq([empty.counted, empty.reason, empty.grow.water], [false, "empty", 0], "无次数无效");
    const mature = card({grow: Object.assign(G.newGrow(), {stage: 4, bank: 5})});
    const m = G.useWater(mature, "2026-12-16", NOW);
    eq([m.counted, m.reason], [false, "mature"], "成材封顶");
});

check("攒次数 + 手动浇水：双满仍正常升阶段", () => {
    let c = card();
    /* 攒 3 次，连浇 3 次 */
    ["2026-12-16", "2026-12-16", "2026-12-16"].forEach((d, i) => {
        c = G.bankWater(c, "good", d, NOW + i * 1000).card;
    });
    [0, 1, 2].forEach((i) => { c = G.useWater(c, "2026-12-16", NOW + 5000 + i * 1000).card; });
    eq([G.progressOf(c.grow).water, G.progressOf(c.grow).unlocked], [3, true], "浇水满解锁施肥");
    const fert = G.applyFert(c, "2026-12-16", NOW + 3 * DAY);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)], [true, true, "幼苗"], "双满升幼苗");
    eq([fert.card.grow.bank, fert.card.grow.water, fert.card.grow.fert], [0, 0, 0], "升级清零本阶计数");
});

/* ---- 答题浇水（quizWater）：每天上限 3 次、答错不占名额 ---- */

check("quizWater：答对立刻浇水，每天最多 3 次，跨天归零", () => {
    /* thirst +4 → 有效门槛 7，避免第 4 次先撞上「水已满」守卫 */
    let c = card({grow: Object.assign(G.newGrow(), {thirst: 4})});
    const one = G.quizWater(c, true, "2026-12-16", NOW);
    eq([one.counted, one.grow.water, one.grow.quizToday, one.grow.bank],
        [true, 1, 1, 0], "答对 water+1，不消耗 bank");
    c = G.quizWater(one.card, true, "2026-12-16", NOW + 1000).card;
    c = G.quizWater(c, true, "2026-12-16", NOW + 2000).card;
    eq([c.grow.water, c.grow.quizToday], [3, 3], "同日答对 3 次");
    const fourth = G.quizWater(c, true, "2026-12-16", NOW + 3000);
    eq([fourth.counted, fourth.reason, fourth.grow.water], [false, "today", 3], "第 4 次被 3 次上限挡住");
    eq([fourth.grow.bank, fourth.grow.quizToday], [0, 3], "被挡不加次数、不消耗 bank");
    const next = G.quizWater(fourth.card, true, "2026-12-17", NOW + DAY);
    eq([next.counted, next.grow.water, next.grow.quizToday], [true, 4, 1], "跨天名额归零、可继续答对浇");
});

check("quizWater：答错不浇水、不占名额，只停枯", () => {
    let c = card();
    c = G.quizWater(c, true, "2026-12-16", NOW).card;
    const wrong = G.quizWater(c, false, "2026-12-16", NOW + 1000);
    eq([wrong.counted, wrong.reason], [false, "touch"], "答错走 touch 停枯");
    eq([wrong.grow.water, wrong.grow.quizToday], [1, 1], "答错不浇水、不占当天名额");
    assert(wrong.grow.lastCare, "答错也刷新照料时间");
    /* 答错两次后仍可答对浇满 3 次 */
    c = G.quizWater(wrong.card, false, "2026-12-16", NOW + 2000).card;
    c = G.quizWater(c, true, "2026-12-16", NOW + 3000).card;
    c = G.quizWater(c, true, "2026-12-16", NOW + 4000).card;
    eq([c.grow.water, c.grow.quizToday], [3, 3], "答错不占名额，仍能答对浇满 3 次");
});

check("quizWater 与 useWater 共用当日浇水展示计数，但只有答题受 3 次上限", () => {
    /* 大树阶段门槛 12，合计 8 次浇水仍未满，专注验证当日计数与上限 */
    let c = card({grow: Object.assign(G.newGrow(), {stage: 3, bank: 10, fertBank: 99})});
    /* 次数浇水 5 次（无上限） */
    for (let i = 0; i < 5; i++) {
        c = G.useWater(c, "2026-12-16", NOW + i * 1000).card;
    }
    eq([c.grow.water, c.grow.waterToday, c.grow.quizToday], [5, 5, 0], "次数浇水 5 次，答题计数为 0");
    /* 答题浇水 3 次 */
    for (let i = 0; i < 3; i++) {
        c = G.quizWater(c, true, "2026-12-16", NOW + 10000 + i * 1000).card;
    }
    eq([c.grow.water, c.grow.waterToday, c.grow.quizToday], [8, 8, 3], "两条路合计 water=8、waterToday=8");
    const p = G.progressOf(c.grow, "2026-12-16");
    eq([p.waterToday, p.quizToday, p.quizLeft], [8, 3, 0], "进度暴露答题计数与剩余次数");
});

/* ---- 施肥次数（fertBank）：闪卡攒、消耗、无上限 ---- */

check("bankWater：每次评分只攒浇水次数，不再送施肥次数", () => {
    const c0 = card({grow: G.newGrow()});   /* 从 0 开始看清楚两种次数 */
    let c = c0;
    ["again", "hard", "good", "easy"].forEach((r, i) => {
        c = G.bankWater(c, r, "2026-12-16", NOW + i * 1000).card;
    });
    eq([c.grow.bank, c.grow.fertBank], [4, 0], "4 次评分 → 浇水次数 4、施肥次数 0");
});

check("quizFert：答对填空题攒施肥次数，每棵树每天最多 3 次", () => {
    let c = card({grow: G.newGrow()});
    /* 答错不攒、不占名额 */
    const wrong = G.quizFert(c, false, "2026-12-16", NOW);
    eq([wrong.counted, wrong.grow.fertBank, wrong.grow.fertEarnToday], [false, 0, 0],
        "答错不攒施肥次数、不占当日名额");
    /* 同一天连答对 4 次，只算前 3 次 */
    [0, 1, 2, 3].forEach((i) => {
        c = G.quizFert(c, true, "2026-12-16", NOW + (i + 1) * 1000).card;
    });
    eq([c.grow.fertBank, c.grow.fertEarnToday], [3, 3], "每天最多攒 3 次施肥次数");
    const capped = G.quizFert(c, true, "2026-12-16", NOW + 5000);
    eq([capped.counted, capped.reason, capped.grow.fertBank], [false, "today", 3],
        "当日第 4 次答对不攒、不涨库存");
    /* 跨天归零，可以继续攒（库存无上限） */
    c = G.quizFert(c, true, "2026-12-17", NOW + 6000).card;
    eq([c.grow.fertBank, c.grow.fertEarnToday], [4, 1], "跨天重新可攒 3 次，库存累计不封顶");
    /* 成材不再攒 */
    const mature = Object.assign(card({grow: G.newGrow()}), {grow: Object.assign(G.newGrow(), {stage: 4})});
    const m = G.quizFert(mature, true, "2026-12-16", NOW);
    eq([m.counted, m.reason], [false, "mature"], "成材后不再攒施肥次数");
    /* 只攒次数，不直接施肥、不升阶段 */
    eq([c.grow.fert, c.stage], [0, "发芽"], "答对填空题只攒次数，不直接施肥或升级");
});

check("applyFert：消耗施肥次数，次数不足不施；无上限可连施", () => {
    /* 先把水浇满解锁（water 3/3），给 3 次施肥次数 */
    let c = card({grow: Object.assign(G.newGrow(), {water: 3, fertBank: 3})});
    const one = G.applyFert(c, "2026-12-16", NOW);
    eq([one.counted, one.leveled, one.grow.fert, one.grow.fertBank],
        [true, true, 0, 2], "施一次：次数 3→2；water3/fert1 双满即升幼苗、fert 清零");
    /* 下面用未浇满的卡验证 need-water */
    const noWater = card({grow: Object.assign(G.newGrow(), {water: 0, fertBank: 3})});
    const blocked = G.applyFert(noWater, "2026-12-16", NOW + 2000);
    eq([blocked.counted, blocked.reason], [false, "need-water"], "水没浇满，施肥被挡");
    const noBank = card({grow: Object.assign(G.newGrow(), {water: 3, fertBank: 0})});
    const empty = G.applyFert(noBank, "2026-12-16", NOW + 3000);
    eq([empty.counted, empty.reason, empty.grow.fert], [false, "empty", 0], "浇水满了但没施肥次数，不施");
});

check("applyFert：施肥次数可无限囤、同日可多次施（无上限、无同日去重）", () => {
    /* 小树阶段（门槛 8 水 / 3 肥），水浇满 8、给 15 次施肥次数，只施 2 次（< 肥门槛 3）不升级，
       干净地验证「同日可多次、次数无上限、无同日去重」。 */
    let c = card({grow: Object.assign(G.newGrow(), {stage: 2, water: 8, fertBank: 15})});
    for (let i = 0; i < 2; i++) {
        const r = G.applyFert(c, "2026-12-16", NOW + i * 1000);
        assert(r.counted, "第 " + (i + 1) + " 次施肥应有效（同日不限、次数充足）");
        c = r.card;
    }
    eq([c.grow.fert, c.grow.fertBank], [2, 13], "同日连施 2 次，次数 15→13、无上限");
    /* 囤 15 次远超旧上限 9，照攒不误 */
    eq(card({grow: Object.assign(G.newGrow(), {fertBank: 15})}).grow.fertBank, 15, "施肥次数可囤超过 9");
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

check("careAction：攒了次数才标可浇水 / 可施肥，两者互斥", () => {
    let c = Object.assign(card(), {grow: G.newGrow()});
    eq(G.careAction(c.grow, "2026-12-16").kind, "", "都没攒次数时不标");
    c = G.bankWater(c, "good", "2026-12-16", NOW).card;
    eq(G.careAction(c.grow, "2026-12-16").kind, "water", "有 bank 时标可浇水");
    eq(G.careAction(c.grow, "2026-12-16").water, 1, "带出浇水次数");
    c = G.useWater(c, "2026-12-16", NOW + 1000).card;
    eq(G.careAction(c.grow, "2026-12-16").kind, "", "浇掉后 bank 归零，不再标");
    c = G.bankWater(c, "good", "2026-12-16", NOW + 2000).card;
    eq(G.careAction(c.grow, "2026-12-16").kind, "water", "浇水未满不标施肥");
    for (let i = 0; i < 2; i++) {
        c = G.bankWater(c, "good", "2026-12-16", NOW + 3000 + i * 1000).card;
        c = G.useWater(c, "2026-12-16", NOW + 3500 + i * 1000).card;
    }
    eq(G.progressOf(c.grow, "2026-12-16").unlocked, true, "浇水已满解锁施肥");
    eq(G.careAction(c.grow, "2026-12-16").kind, "", "还没攒施肥次数时不标可施肥");
    ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"].forEach((d, i) => {
        c = G.quizFert(c, true, d, NOW + 2400 + i * 1000).card;
    });
    eq(G.careAction(c.grow, "2026-12-16").kind, "fert", "解锁且攒了施肥次数 → 标可施肥");
    eq(G.careAction(c.grow, "2026-12-16").fert, 4, "带出施肥次数");
    c = G.newGrow();
    c.stage = 4;
    c.bank = 9;
    c.fertBank = 9;
    eq(G.careAction(c, "2026-12-16").kind, "", "成材不再标可照料");
});

check("浇水已满门槛：两条浇水路都不计数、不消耗浇水次数、返回 water-full", () => {
    const c = card({grow: Object.assign(G.newGrow(), {water: 3, bank: 5, quizToday: 0, fertBank: 2})});
    const byCount = G.useWater(c, "2026-12-16", NOW);
    eq([byCount.counted, byCount.reason, byCount.grow.bank, byCount.grow.water],
        [false, "water-full", 5, 3], "次数浇水被挡：不扣 bank、water 不变");
    const byQuiz = G.quizWater(c, true, "2026-12-16", NOW);
    eq([byQuiz.counted, byQuiz.reason, byQuiz.grow.quizToday, byQuiz.grow.water],
        [false, "water-full", 0, 3], "答题浇水被挡：不占今日名额、water 不变");
    eq(byQuiz.grow.lastCare, c.grow.lastCare, "无效浇水不刷新照料时间");
    const fert = G.applyFert(byCount.card, "2026-12-16", NOW + 1000);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)],
        [true, true, "幼苗"], "改点施肥即可正常升级");
});

console.log("双轨成长：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
