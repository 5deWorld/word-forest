/**
 * 双轨成长（growth.js）的测试。
 *
 * 守住民用户定的规矩：
 *   · 浇水（闪卡答对）+ 施肥（做题答对）各自累计，浇满才解锁施肥，双满才升阶段；
 *   · 门槛递增 3/1、5/2、8/3，成材封顶；
 *   · again / hard 只停枯不惩罚（touch）—— 不计数、不掉阶段；
 *   · 同日同卡各只计一次；形态 stage / leafTier 只由阶段决定。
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

check("新卡：发芽、水肥 0、不枯、施肥未解锁", () => {
    const c = card();
    const p = G.progressOf(c.grow);
    eq([p.stage, p.water, p.fert, p.waterNeed, p.fertNeed, p.unlocked, p.mature],
        [0, 0, 0, 3, 1, false, false], "初始进度");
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

console.log("双轨成长：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
