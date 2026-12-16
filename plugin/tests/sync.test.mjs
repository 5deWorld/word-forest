/**
 * 联动桥接层（sync.js）的测试：用假 api / 假面板跑完整闭环。
 *
 * 守住在条：
 *   · 自动制卡（接入必选）：种下后把未绑定的词卡做成闪卡，只写卡包与插件数据，不碰用户笔记；
 *   · 任何一次闪卡评分 = 攒一次浇水次数（不浇水、不播动画），并按掌握度调门槛
 *     （easy −1 / good 0 / hard +1 / again +2）；重试不扣进度，但树更渴、得更多复习；
 *     每卡每天最多攒 3 次、最多囤 9 次；一天可浇多次，每卡每天最多浇 3 次；
 *   · 用户点浇水 useWater = 消耗一次次数 → water +1、播动画、记账本（按次累计）；
 *   · 词林做题答对 = 施肥；浇水未满时施肥无效；
 *   · 树的阶段只由 grow 双轨决定，事件里的旧 reps 一律不信。
 *
 * 运行：node tests/sync.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {createStore} = require(join(here, "..", "src", "store.js"));
const {createSync} = require(join(here, "..", "src", "sync.js"));
const {emptyCard} = require(join(here, "..", "src", "cards.js"));
const {newFc} = require(join(here, "..", "src", "flashcard.js"));
const {newGrow} = require(join(here, "..", "src", "growth.js"));

let pass = 0;
const fails = [];
const test = async (name, fn) => {
    try {
        await fn();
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

const ID = "20261201000001-aaaaaaa";
const DAY = 86400000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

/** 造一份卡包里的块（getRiffCards 的返回项）：intervalDays 天后到期。 */
const block = (intervalDays, over) => {
    const o = over || {};
    const lastMs = o.lastReviewMs === undefined ? NOW - DAY : o.lastReviewMs;
    const dueMs = o.dueMs === undefined ? lastMs + intervalDays * DAY : o.dueMs;
    return {
        id: o.id === undefined ? ID : o.id,
        riffCardID: o.cardID === undefined ? "card1" : o.cardID,
        riffCard: {
            due: iso(dueMs),
            reps: o.reps === undefined ? 1 : o.reps,
            lapses: o.lapses === undefined ? 0 : o.lapses,
            state: o.state === undefined ? 2 : o.state,
            lastReview: o.lastReview === undefined ? iso(lastMs) : o.lastReview,
        },
    };
};

const setup = () => {
    let saved = null;
    const store = createStore({
        loadData: async () => saved,
        saveData: async (name, data) => {
            saved = JSON.parse(JSON.stringify(data));
        },
    });
    store.replace(null);
    store.data.garden = {name: "我的词林", notebook: "nb", path: "/garden"};
    store.data.cards[ID] = Object.assign(emptyCard("analyze", ID), {fc: newFc(), grow: newGrow()});

    const calls = [];
    /* 卡包里有哪些卡 —— 快照与钉卡共用这一个数据源（内核里就是同一个接口）。 */
    let deckBlocks = [block(10)];
    let decks = [];
    let deckError = null;
    let autoAdd = true;
    const api = {
        getRiffDecks: async () => {
            calls.push("decks");
            return decks;
        },
        createRiffDeck: async (name) => {
            calls.push("create:" + name);
            return {id: "deck1", name};
        },
        addRiffCards: async (deckID, ids) => {
            calls.push("add:" + deckID + ":" + ids.length);
            if (autoAdd) {
                const have = new Set(deckBlocks.map((b) => b.id));
                ids.forEach((id) => {
                    if (!have.has(id)) {
                        deckBlocks.push(block(10, {id, cardID: "card-" + id}));
                    }
                });
            }
            return {id: deckID, name: "词林", size: ids.length};
        },
        /* 按卡包分页列卡：快照与钉卡都靠它。故意不提供 getRiffCardsByBlockIDs ——
           内核那个接口只读内置卡包，词林不该再用它。 */
        getRiffCards: async (deckID, page, pageSize) => {
            calls.push("deckcards:" + deckID + ":" + page);
            if (deckError) {
                throw deckError;
            }
            const size = pageSize || 20;
            const pageCount = Math.max(1, Math.ceil(deckBlocks.length / size));
            return {
                blocks: deckBlocks.slice((page - 1) * size, page * size),
                total: deckBlocks.length,
                pageCount,
            };
        },
        setSnapshot: (s) => {
            deckBlocks = (s && s.blocks) || [];
        },
        setDeckCards: (d) => {
            deckBlocks = (d && d.blocks) || [];
        },
        setDecks: (list) => {
            decks = list;
        },
        setDeckError: (e) => {
            deckError = e;
        },
        setAutoAdd: (v) => {
            autoAdd = v;
        },
        /* 3.8.x 没有这个接口：默认不提供；setV2 用来模拟 3.9.0 已激活 V2。 */
        setV2: (state) => {
            if (state === null || state === undefined) {
                delete api.getFlashcardMigrationStatus;
            } else {
                api.getFlashcardMigrationStatus = async () => {
                    calls.push("migration");
                    return {state};
                };
            }
        },
    };

    const fx = [];
    const panel = {
        flashFx: (a) => {
            if (a) {
                fx.push(["fx", a]);
            }
        },
        onProjection: () => fx.push(["render"]),
    };
    let currentDay = "2026-12-16";
    const sync = createSync({
        store,
        api,
        getPanel: () => panel,
        showMessage: (msg) => fx.push(["msg", msg]),
        today: () => currentDay,
        openTab: (opts) => {
            calls.push("openTab:" + JSON.stringify(opts));
        },
    });
    return {store, api, sync, calls, fx, setDay: (d) => { currentDay = d; }};
};

await test("默认已是 flashcard 模式（接入必选，不是 legacy）", async () => {
    const {sync} = setup();
    eq(sync.isOn(), true, "默认 flashcard");
});

await test("自动制卡：建卡包 + 批量加卡 + 切模式，只写卡包不碰笔记", async () => {
    const {store, sync, calls, fx} = setup();
    const r = await sync.bind({notify: false});
    eq(r.added, 1, "制卡数");
    eq(r.deckID, "deck1", "卡包 ID");
    eq(calls.slice(0, 3), ["decks", "create:词林", "add:deck1:1"], "接口调用顺序");
    eq(store.data.flashcard.mode, "flashcard", "模式");
    eq(store.data.flashcard.boundIds, [ID], "绑定 ID");
    eq(store.data.cards[ID].fc.s, 10, "fc 展示数据已投影");
    eq(store.data.cards[ID].stage, "发芽", "阶段不受闪卡 S 驱动，仍发芽");
    assert(fx.some((x) => x[0] === "render"), "应通知面板重绘");
});

await test("ensureBound 幂等：都已制卡则跳过", async () => {
    const {sync, calls} = setup();
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.ensureBound({notify: false});
    eq([r.added, r.skipped], [0, true], "跳过");
    eq(calls, [], "不再调接口");
});

await test("闪卡 good：回查快照、攒一次浇水次数、不浇水不播动画", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(r.action, null, "攒次数不是浇水动作");
    eq(r.banked, true, "攒了一次次数");
    eq(store.data.cards[ID].grow.bank, 1, "bank +1");
    eq(store.data.cards[ID].grow.water, 0, "water 不直接涨");
    eq(store.data.ledger.water, 0, "账本不在攒次数时记");
    assert(!fx.some((x) => x[0] === "fx"), "攒次数不播动画");
    assert(fx.some((x) => x[0] === "render"), "仍重绘次数显示");
});

await test("手动浇水 useWater：消耗一次次数 → water +1、播动画、记账本", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    await sync.handleEvent({type: "3", card: {blockID: ID}});  // 攒 1 次
    eq(store.data.cards[ID].grow.bank, 1, "攒了 1 次");
    fx.length = 0;
    const r = sync.useWater(ID);
    eq([r.action, r.counted], ["water", true], "浇水生效");
    eq(store.data.cards[ID].grow.bank, 0, "次数消耗");
    eq(store.data.cards[ID].grow.water, 1, "water +1");
    eq(store.data.ledger.water, 1, "账本记账");
    assert(fx.some((x) => x[0] === "fx" && x[1] === "water"), "播浇水动画");
    assert(fx.some((x) => x[0] === "render"), "浇水后重绘");
});

await test("次数不足时 useWater 无效：不消耗、不播动画、不记账", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = sync.useWater(ID);
    eq([r.action, r.counted, r.reason], [null, false, "empty"], "无次数不可浇");
    eq(store.data.ledger.water, 0, "不记账");
    assert(!fx.some((x) => x[0] === "fx"), "不播动画");
});

await test("闪卡 again：也攒一次次数、抬高浇水门槛，但不直接浇水、不播动画", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind({notify: false});
    api.setSnapshot({blocks: [block(1 / 1440, {lastReviewMs: NOW, dueMs: NOW + 60000, lapses: 1})]});
    fx.length = 0;
    const r = await sync.handleEvent({type: "1", card: {blockID: ID}});
    eq([r.action, r.rating, r.banked, r.thirst, r.waterNeed], [null, "again", true, 2, 5], "again 攒次数 + 更渴");
    eq(store.data.cards[ID].grow.bank, 1, "攒了 1 次");
    eq([store.data.ledger.water, store.data.ledger.fert], [0, 0], "不记账");
    eq([store.data.cards[ID].grow.water, store.data.cards[ID].stage], [0, "发芽"], "不直接浇水、阶段不回退");
    assert(!fx.some((x) => x[0] === "fx"), "again 不播动画");
    assert(store.data.cards[ID].grow.lastCare, "刷新 lastCare 停枯");
});

await test("闪卡 hard +1、easy −1：门槛按掌握度反向调整", async () => {
    const {store, sync, setDay} = setup();
    await sync.bind({notify: false});
    const hard = await sync.handleEvent({type: "2", card: {blockID: ID}});
    eq([hard.thirst, hard.waterNeed, hard.banked], [1, 4, true], "hard 更渴");
    setDay("2026-12-17");
    const easy = await sync.handleEvent({type: "4", card: {blockID: ID}});
    eq([easy.thirst, easy.waterNeed], [0, 3], "easy 把门槛拉回来");
    eq(store.data.cards[ID].grow.bank, 2, "两次评分各攒一次");
});

await test("翻面 / 跳过不是评分：不攒次数、不调门槛、不重绘", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = await sync.handleEvent({type: "-1", card: {blockID: ID}});
    eq(r, null, "翻面事件直接忽略");
    eq(store.data.cards[ID].grow.bank, 0, "不攒次数");
    eq(store.data.cards[ID].grow.thirst, 0, "不调门槛");
    assert(!fx.some((x) => x[0] === "render"), "不重绘");
});

await test("同一天可攒多次、连浇多次：每日攒 3 次 / 浇 3 次，账本按次累计", async () => {
    const {store, sync, fx, setDay} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq([store.data.cards[ID].grow.bank, store.data.cards[ID].grow.bankToday], [3, 3], "同日攒 3 次");
    const fourth = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq([fourth.banked, fourth.reason], [false, "today"], "第 4 次被当日上限挡住");
    setDay("2026-12-17");
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(store.data.cards[ID].grow.bank, 4, "隔天再攒一次");
    /* 连浇 3 次：water +3，账本按有效动作记 3 次 */
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    eq(store.data.cards[ID].grow.water, 3, "连浇三次 water +3");
    eq(store.data.ledger.water, 3, "账本按次累计");
    eq(store.data.cards[ID].grow.waterToday, 3, "今日已浇 3 次");
    const blocked = sync.useWater(ID, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "today"], "当天浇满后不可再浇");
    eq(store.data.ledger.water, 3, "被挡的动作不记账");
});

await test("词林做题施肥：浇水未满无效，满了才计数", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const blocked = sync.recordQuiz(ID, true, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "need-water"], "浇水未满施肥无效");
    /* 攒三次浇水次数（不同日，good 不改门槛），再连浇三次把 water 推到 3 */
    const g = require(join(here, "..", "src", "growth.js"));
    ["2026-12-16", "2026-12-17", "2026-12-18"].forEach((d) => {
        const c = store.data.cards[ID];
        store.data.cards[ID] = g.bankWater(c, "good", d, NOW).card;
    });
    eq(store.data.cards[ID].grow.bank, 3, "攒了 3 次");
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    eq(store.data.cards[ID].grow.water, 3, "浇了 3 次");
    const ok = sync.recordQuiz(ID, true, {quiet: true});
    eq([ok.counted, ok.leveled, ok.action], [true, true, "fert"], "施肥生效并升阶段");
    eq(store.data.cards[ID].stage, "幼苗", "升到幼苗");
    eq(store.data.ledger.fert, 1, "施肥账本 +1");
});

await test("做题答错：不惩罚、只停枯，不施肥", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const r = sync.recordQuiz(ID, false, {quiet: true});
    eq([r.action, r.counted], [null, false], "答错无动作");
    eq(store.data.ledger.fert, 0, "不计施肥");
    assert(store.data.cards[ID].grow.lastCare, "答错也算照料，停枯");
});

await test("冷对账：闪卡被删的卡 fc 清空，但成长进度不回退", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind({notify: false});
    /* 攒一次次数并浇下去，留下成长进度 */
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    sync.useWater(ID, {quiet: true});
    const water = store.data.cards[ID].grow.water;
    eq(water, 1, "确实浇过一次");
    api.setSnapshot({blocks: [{id: ID, riffCardID: "", riffCard: null}]});
    fx.length = 0;
    const r = await sync.syncAll();
    eq(r.missing, [ID], "缺卡列表");
    eq(store.data.cards[ID].fc.s, 0, "fc 展示归零");
    eq(store.data.cards[ID].grow.water, water, "成长进度保留");
    eq(fx.filter((x) => x[0] === "render").length, 1, "只重绘一次");
});

/* ---------- 钉卡：从单词树直接复习这张卡 ---------- */

await test("reviewCard：按卡包找到 cardID → 记下钉卡 → 打开词林卡包原生复习", async () => {
    const {sync, calls} = setup();
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.cardID, r.deckID], [true, "card1", "deck1"], "钉卡成功");
    assert(calls.some((c) => c.startsWith("deckcards:deck1:1")), "应按卡包分页找卡");
    assert(calls.some((c) => c.startsWith("openTab:")), "应打开原生复习页签");
    const opened = JSON.parse(calls.find((c) => c.startsWith("openTab:")).slice("openTab:".length));
    eq(opened, {card: {type: "all", id: "deck1", title: "词林"}}, "打开的是词林卡包");
    const p = sync.takePin();
    eq([p.cardID, p.blockID, p.deckID], ["card1", ID, "deck1"], "钉卡内容");
    eq([p.card.cardID, p.card.blockID, p.card.state], ["card1", ID, 0], "注入卡形状");
    eq(sync.takePin(), null, "钉卡是一次性的");
    sync.destroy();
});

await test("reviewCard：卡包里没有这张卡 → 自动补制一次再钉卡并打开复习", async () => {
    const {sync, api, calls} = setup();
    await sync.bind({notify: false});
    api.setDeckCards({blocks: []});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.cardID, r.deckID], [true, "card-" + ID, "deck1"], "补制后钉卡成功");
    assert(calls.includes("add:deck1:1"), "补制了一次");
    assert(calls.some((c) => c.startsWith("openTab:")), "应打开原生复习页签");
    sync.destroy();
});

await test("reviewCard：补制后仍找不到卡 → nocard，不打开复习", async () => {
    const {sync, api, calls} = setup();
    await sync.bind({notify: false});
    api.setDeckCards({blocks: []});
    api.setAutoAdd(false);
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.reason], [false, "nocard"], "确实没制卡");
    assert(!calls.some((c) => c.startsWith("openTab:")), "不应打开复习");
    eq(sync.takePin(), null, "不留钉卡");
    sync.destroy();
});

await test("reviewCard：没有这棵树 → missing，不打开复习", async () => {
    const {sync, calls} = setup();
    await sync.bind({notify: false});
    calls.length = 0;
    eq(await sync.reviewCard("20261201000009-zzzzzzz"), {ok: false, reason: "missing"}, "没有这棵树");
    assert(!calls.some((c) => c.startsWith("openTab:")), "不应打开复习");
    sync.destroy();
});

await test("openDeck：打开词林卡包复习（不钉卡）", async () => {
    const {sync, calls} = setup();
    eq(sync.openDeck(), false, "还没建卡包时打不开");
    await sync.bind({notify: false});
    calls.length = 0;
    eq(sync.openDeck(), true, "有卡包就能打开");
    const opened = JSON.parse(calls.find((c) => c.startsWith("openTab:")).slice("openTab:".length));
    eq(opened.card.id, "deck1", "打开词林卡包");
    eq(sync.takePin(), null, "openDeck 不钉卡");
    sync.destroy();
});

await test("自测拦截：只拦这一张卡的评分请求，命中一次即失效，destroy 还原", async () => {
    const {sync} = setup();
    const original = globalThis.fetch;
    const seen = [];
    const spy = (input, init) => {
        seen.push(typeof input === "string" ? input : (input && input.url));
        return Promise.resolve({status: 200, headers: {get: () => "application/json"}, json: () => Promise.resolve({code: 0, data: "real"})});
    };
    globalThis.fetch = spy;
    try {
        eq(sync.armSelfTest("card1"), true, "武装成功");
        const hit = await globalThis.fetch("/api/riff/reviewRiffCard", {
            method: "POST", body: JSON.stringify({deckID: "deck1", cardID: "card1", rating: 3}),
        });
        eq(await hit.json(), {code: 0, msg: "", data: null}, "本地短路返回成功");
        eq(seen, [], "原 fetch 没被调用 —— 这次评分不写回闪卡");

        /* 命中一次后失效：同一张卡再来就走真实请求 */
        const again = await globalThis.fetch("/api/riff/reviewRiffCard", {
            method: "POST", body: JSON.stringify({deckID: "deck1", cardID: "card1", rating: 3}),
        });
        eq((await again.json()).data, "real", "第二次透传");
        eq(seen, ["/api/riff/reviewRiffCard"], "第二次才真正发出去");

        /* 重新武装后，别的卡 / 别的接口一律透传 */
        sync.armSelfTest("card1");
        await globalThis.fetch("/api/riff/reviewRiffCard", {
            method: "POST", body: JSON.stringify({deckID: "deck1", cardID: "card2", rating: 3}),
        });
        await globalThis.fetch("/api/riff/getRiffDecks", {method: "POST", body: "{}"});
        eq(seen.length, 3, "别的卡与别的接口都透传");
    } finally {
        sync.destroy();
        eq(globalThis.fetch === spy, true, "destroy 应把 fetch 还原成原来的那个");
        globalThis.fetch = original;
    }
});

/* ---------- 快照数据源：按「词林」卡包读 ---------- */

await test("快照按卡包读：fc 展示数据来自「词林」卡包，不再碰只读内置卡包的接口", async () => {
    const {store, sync, calls, api} = setup();
    await sync.bind({notify: false});
    assert(api.getRiffCardsByBlockIDs === undefined, "桩里根本没有那个接口 —— 用了就会炸");
    calls.length = 0;
    api.setSnapshot({blocks: [block(12, {reps: 7, lapses: 2})]});
    const r = await sync.syncAll();
    eq(r.applied, 1, "刷新了一张");
    assert(calls.includes("deckcards:deck1:1"), "应按卡包读卡，实际：" + calls.join(","));
    eq([store.data.cards[ID].fc.s, store.data.cards[ID].fc.reps, store.data.cards[ID].fc.lapses],
        [12, 7, 2], "详情页展示的复习 / 重试次数来自卡包");
});

await test("卡包超过一页：读完所有页才收工（目标卡在第 2 页）", async () => {
    const {store, sync, calls, api} = setup();
    await sync.bind({notify: false});
    const filler = [];
    for (let i = 0; i < 249; i++) {
        filler.push({
            id: "filler-" + i,
            riffCardID: "c" + i,
            riffCard: {due: iso(NOW), reps: 1, lapses: 0, state: 2, lastReview: iso(NOW - DAY)},
        });
    }
    api.setSnapshot({blocks: filler.concat([block(15)])});
    calls.length = 0;
    const r = await sync.syncAll();
    eq(r.applied, 1, "刷新了自己的卡");
    eq(r.missing, [], "不缺卡");
    assert(calls.includes("deckcards:deck1:1") && calls.includes("deckcards:deck1:2"), "应翻两页");
    eq(store.data.cards[ID].fc.s, 15, "第 2 页的卡也读到了");
});

await test("从没复习过的卡（内核零时间 lastReview）不会被算成超长间隔", async () => {
    const {store, sync, api} = setup();
    await sync.bind({notify: false});
    api.setSnapshot({blocks: [{
        id: ID,
        riffCardID: "card1",
        /* 内核对没复习过的卡：due 填当下、lastReview 是零时间 */
        riffCard: {due: iso(NOW), reps: 0, lapses: 0, state: 0, lastReview: "0001-01-01T00:00:00Z"},
    }]});
    const r = await sync.syncAll();
    eq(r.missing, [], "卡在卡包里，不算缺卡");
    eq([store.data.cards[ID].fc.s, store.data.cards[ID].fc.reps, store.data.cards[ID].stage],
        [0, 0, "发芽"], "没复习过就是发芽，不会被顶成成材");
});

await test("读卡包失败：fc 展示数据原样保留，但闪卡评分照常攒次数", async () => {
    const {store, sync, api} = setup();
    await sync.bind({notify: false});
    const before = JSON.stringify(store.data.cards[ID].fc);
    api.setDeckError(new Error("boom"));
    const r = await sync.syncAll();
    eq([r.skipped, r.applied], [true, 0], "整轮跳过");
    eq(JSON.stringify(store.data.cards[ID].fc), before, "fc 一个字都没改（读失败 ≠ 卡没了）");
    const ev = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq([ev.banked, store.data.cards[ID].grow.bank], [true, 1], "读不到快照也照常攒次数");
});

await test("卡包 ID 丢了：按卡包名找回来再读快照", async () => {
    const {store, sync, api} = setup();
    await sync.bind({notify: false});
    store.data.flashcard.deckID = "";
    api.setDecks([{id: "deckX", name: "词林"}]);
    const r = await sync.syncAll();
    eq(r.applied, 1, "照常刷新");
    eq(store.data.flashcard.deckID, "deckX", "卡包 ID 已找回");
});

/* ---------- 思源 3.9.0 闪卡 V2：强化复习绕开每日排期额度 ---------- */

await test("V2 active：reviewCard 开强化会话（cardIDs 只有这一张），不设钉卡", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Active");   /* 内核真实值：kernel/flashcard/migration_lifecycle.go */
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.mode, r.cardID, r.deckID], [true, "reinforcement", "card1", "deck1"], "走强化会话");
    const opened = JSON.parse(calls.find((c) => c.startsWith("openTab:")).slice("openTab:".length));
    eq(opened, {card: {
        type: "all", id: "deck1", title: "词林",
        reviewMode: "reinforcement", cardIDs: ["card1"],
    }}, "强化会话只指定这一张卡");
    eq(sync.takePin(), null, "V2 不用 updateCards 钉卡");
    eq(sync.hasPin(), false, "不会触发页签补刷");
    assert(calls.includes("migration"), "探测过 V2 状态");
    sync.destroy();
});

for (const state of ["Preparing", "LegacyDiverged", "active", "legacy_diverged"]) {
    await test("V2 " + state + "：与内核兼容层判定一致，也走强化会话", async () => {
        const {sync, api} = setup();
        api.setV2(state);
        await sync.bind({notify: false});
        const r = await sync.reviewCard(ID);
        eq([r.ok, r.mode], [true, "reinforcement"], "走强化会话");
        sync.destroy();
    });
}

await test("V2 Legacy：回退到 3.8.x 的 pin + updateCards 路径", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Legacy");
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.mode], [true, "pin"], "回退钉卡");
    const opened = JSON.parse(calls.find((c) => c.startsWith("openTab:")).slice("openTab:".length));
    eq(opened, {card: {type: "all", id: "deck1", title: "词林"}}, "打开卡包页签");
    assert(sync.takePin(), "应留下钉卡");
    sync.destroy();
});

await test("V2 接口不存在 / 报错：一律回退旧路径，不因为探测失败就打不开复习", async () => {
    const {sync, api} = setup();
    api.getFlashcardMigrationStatus = async () => { throw new Error("no such api"); };
    await sync.bind({notify: false});
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.mode], [true, "pin"], "接口报错时回退钉卡");
    sync.destroy();
});

await test("V2 评分事件：rating 字符串 + cardID 反查词卡 → 攒一次次数", async () => {
    const {store, sync, api, fx} = setup();
    api.setV2("Active");   /* 内核真实值：kernel/flashcard/migration_lifecycle.go */
    await sync.bind({notify: false});
    fx.length = 0;
    const r = await sync.handleEvent({
        cardID: "card1", sourceID: "source-hash-not-a-block-id",
        reviewMode: "reinforcement", rating: "good",
    });
    eq([r.banked, r.rating], [true, "good"], "攒了一次次数");
    eq(store.data.cards[ID].grow.bank, 1, "反查到词卡并写入 grow.bank");
    assert(fx.some((x) => x[0] === "render"), "通知面板重绘");
    sync.destroy();
});

await test("V2 事件里的 cardID 找不到对应词卡 → 不误攒次数", async () => {
    const {store, sync, api} = setup();
    api.setV2("Active");   /* 内核真实值：kernel/flashcard/migration_lifecycle.go */
    await sync.bind({notify: false});
    const r = await sync.handleEvent({cardID: "unknown-card", rating: "again"});
    eq(r, null, "忽略");
    eq(store.data.cards[ID].grow.bank, 0, "不动这棵树");
    sync.destroy();
});

await test("V2 非评分事件（无 rating、无 type）不动树", async () => {
    const {store, sync, api} = setup();
    api.setV2("Active");   /* 内核真实值：kernel/flashcard/migration_lifecycle.go */
    await sync.bind({notify: false});
    const r = await sync.handleEvent({cardID: "card1", sessionID: "s1"});
    eq(r, null, "忽略");
    eq(store.data.cards[ID].grow.bank, 0, "不动这棵树");
    sync.destroy();
});

await test("V2 下「复习全部闪卡」仍按卡包到期队列打开，不钉卡", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Active");   /* 内核真实值：kernel/flashcard/migration_lifecycle.go */
    await sync.bind({notify: false});
    calls.length = 0;
    eq(sync.openDeck(), true, "能打开");
    const opened = JSON.parse(calls.find((c) => c.startsWith("openTab:")).slice("openTab:".length));
    eq(opened.card.reviewMode, undefined, "普通会话（受排期额度约束是符合预期的）");
    eq(sync.takePin(), null, "不钉卡");
    sync.destroy();
});

console.log("闪卡联动：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
