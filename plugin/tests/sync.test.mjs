/**
 * 联动桥接层（sync.js）的测试：用假 api / 假面板跑完整闭环。
 *
 * 守住在条：
 *   · 自动制卡（接入必选）：种下后把未绑定的词卡做成闪卡，只写卡包与插件数据，不碰用户笔记；
 *   · 任何一次闪卡评分 = 攒一次浇水次数（不浇水、不播动画），并按掌握度调门槛
 *     （easy −1 / good 0 / hard +1 / again +2）；重试不扣进度，但树更渴、得更多复习；
 *     次数没有上限：攒几次就能连浇几次；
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
    /* 3.9.0 预检：默认这张卡「可复习」；setEligibility 用来模拟暂停/埋藏/搁置或取不到。 */
    let eligibility = "available";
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
        /* 3.9.0 预检：queryFlashcards 按内核 flashcardV2ReinforcementAvailability 的口径调用两次。
           "available" 两次都命中；"inactive" 只在放开状态时命中；"none" 两次都不命中。 */
        queryFlashcards: async (query, options) => {
            calls.push("querycards:" + JSON.stringify({query, options}));
            const inactive = !!options.includeSuspended;
            const hit = eligibility === "available"
                || (eligibility === "inactive" && inactive);
            return {cards: hit ? [{card: {id: "card1"}}] : []};
        },
        setEligibility: (v) => {
            eligibility = v;
        },
        /* 3.8.x 没有这个接口：默认不提供；setV2 用来模拟 3.9.0 已激活 V2。
           传第二个参数 withOrder=true 时，同时挂上 V2 复习集排序接口。 */
        setV2: (state, withOrder) => {
            if (state === null || state === undefined) {
                delete api.getFlashcardMigrationStatus;
                delete api.listFlashcardEntities;
                delete api.mutateFlashcardEntities;
            } else {
                api.getFlashcardMigrationStatus = async () => {
                    calls.push("migration");
                    return {state};
                };
            }
            if (withOrder) {
                let orderMode = null;
                let foundSet = true;
                let failMutate = false;
                api.setReviewSet = (opts) => {
                    if (opts && "mode" in opts) {
                        orderMode = opts.mode;
                    }
                    if (opts && "found" in opts) {
                        foundSet = opts.found;
                    }
                    if (opts && "fail" in opts) {
                        failMutate = opts.fail;
                    }
                };
                api.listFlashcardEntities = async (entityType, opts) => {
                    calls.push("listEntities:" + entityType + ":" + ((opts && opts.offset) || 0));
                    if (!foundSet) {
                        return {entities: [], total: 0};
                    }
                    return {
                        entities: [{
                            entityType: "reviewSet",
                            entityID: "set1",
                            revisionID: "rev1",
                            updatedAt: NOW,
                            deleted: false,
                            payload: Object.assign({
                                id: "set1", name: "词林", legacyDeckID: "deck1",
                                newLimit: 20, reviewLimit: 200, defaultReviewMode: "normal",
                            }, orderMode ? {order: {mode: orderMode}} : {}),
                        }],
                        total: 1,
                    };
                };
                api.mutateFlashcardEntities = async (operationID, mutations) => {
                    calls.push("mutateEntities:" + JSON.stringify(mutations));
                    if (failMutate) {
                        throw new Error("flashcard store is closed");
                    }
                    const m = mutations[0];
                    orderMode = m.payload.order.mode;
                    return {operationID, changes: [m.entityID]};
                };
            }
        },
    };

    const fx = [];
    let animatedFx = false;
    let fxDone = null;
    const panel = {
        flashFx: (a, opts) => {
            if (a) {
                fx.push(["fx", a]);
                if (animatedFx) {
                    fxDone = opts && opts.onDone;
                    return true;
                }
            }
            return false;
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
    return {
        store, api, sync, calls, fx,
        setDay: (d) => { currentDay = d; },
        setAnimatedFx: (v) => { animatedFx = !!v; },
        finishFx: () => {
            const done = fxDone;
            fxDone = null;
            if (done) {
                done();
            }
        },
    };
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

await test("自动建包：3.9 下把新复习集的排序设为随机，保留其余字段", async () => {
    const {api, sync, calls} = setup();
    api.setV2("Active", true);
    const r = await sync.bind({notify: false});
    eq(r.added, 1, "制卡数");
    eq(calls.slice(0, 4), ["decks", "create:词林", "migration", "listEntities:reviewSet:0"], "接口顺序");
    const mut = calls.find((c) => c.startsWith("mutateEntities:"));
    assert(mut, "应提交排序变更");
    const m = JSON.parse(mut.slice("mutateEntities:".length))[0];
    eq(m.entityType, "reviewSet", "实体类型");
    eq(m.entityID, "set1", "实体 ID");
    eq(m.expectedRevisionID, "rev1", "修订号防冲突");
    eq(m.payload.order, {mode: "random"}, "排序改为随机");
    eq(m.payload.legacyDeckID, "deck1", "保留 legacyDeckID");
    eq(m.payload.newLimit, 20, "保留新卡上限");
    eq(m.payload.reviewLimit, 200, "保留复习上限");
    eq(m.payload.defaultReviewMode, "normal", "保留默认模式");
});

await test("自动建包：已是随机排序则不重复写修订", async () => {
    const {api, sync, calls} = setup();
    api.setV2("Active", true);
    api.setReviewSet({mode: "random"});
    await sync.bind({notify: false});
    assert(!calls.some((c) => c.startsWith("mutateEntities:")), "不应再写复习集");
});

await test("自动建包：找不到复习集或提交失败时照常制卡", async () => {
    for (const opts of [{found: false}, {fail: true}]) {
        const {api, sync} = setup();
        api.setV2("Active", true);
        api.setReviewSet(opts);
        const r = await sync.bind({notify: false});
        eq(r.added, 1, "排序失败不影响制卡");
    }
});

await test("3.8.x 无 V2 排序接口：自动建包照常，不额外调用", async () => {
    const {sync, calls} = setup();
    const r = await sync.bind({notify: false});
    eq(r.added, 1, "制卡数");
    eq(calls.slice(0, 3), ["decks", "create:词林", "add:deck1:1"], "不碰 V2 排序接口");
});

await test("已有卡包不覆盖用户手动设置的排序", async () => {
    const {store, api, sync, calls} = setup();
    api.setV2("Active", true);
    api.setReviewSet({mode: "due"});
    store.data.flashcard.deckID = "deck1";
    await sync.ensureBound({notify: false});
    assert(!calls.some((c) => c.startsWith("listEntities:")), "不对老卡包改排序");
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

await test("同一天可攒多次、连浇多次：次数无上限，账本按次累计", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    /* 大树阶段门槛 12，连浇 5 次不会先撞上「水已满」守卫 */
    const g = require(join(here, "..", "src", "growth.js"));
    store.data.cards[ID] = g.applyToCard(store.data.cards[ID],
        Object.assign(newGrow(), {stage: 3}), NOW);
    fx.length = 0;
    for (let i = 0; i < 5; i++) {
        await sync.handleEvent({type: "3", card: {blockID: ID}});
    }
    eq([store.data.cards[ID].grow.bank, store.data.cards[ID].grow.bankToday], [5, 5], "同日攒 5 次、无上限");
    /* 连浇 5 次：water +5，账本按有效动作记 5 次 */
    for (let i = 0; i < 5; i++) {
        const r = sync.useWater(ID, {quiet: true});
        assert(r.counted, "同日第 " + (i + 1) + " 次浇水应有效");
    }
    eq(store.data.cards[ID].grow.water, 5, "连浇五次 water +5");
    eq(store.data.ledger.water, 5, "账本按次累计");
    eq(store.data.cards[ID].grow.waterToday, 5, "今日已浇 5 次");
    const blocked = sync.useWater(ID, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "empty"], "次数用完才挡住（empty，非 today）");
    eq(store.data.ledger.water, 5, "被挡的动作不记账");
});

await test("施肥 useFert：浇水未满无效，满了消耗一次施肥次数才计数", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const blocked = sync.useFert(ID, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "need-water"], "浇水未满施肥无效");
    /* 闪卡评分只攒浇水次数；施肥次数由答对填空题获得，再连浇三次把 water 推到 3 */
    const g = require(join(here, "..", "src", "growth.js"));
    ["2026-12-16", "2026-12-17", "2026-12-18"].forEach((d) => {
        const c = store.data.cards[ID];
        store.data.cards[ID] = g.bankWater(c, "good", d, NOW).card;
    });
    eq([store.data.cards[ID].grow.bank, store.data.cards[ID].grow.fertBank], [3, 0], "闪卡评分只攒浇水次数");
    ["2026-12-16", "2026-12-17", "2026-12-18"].forEach((d, i) => {
        store.data.cards[ID] = g.quizFert(store.data.cards[ID], true, d, NOW + i * 1000).card;
    });
    eq(store.data.cards[ID].grow.fertBank, 3, "填空题答对 3 次 → 攒施肥次数 3");
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    eq(store.data.cards[ID].grow.water, 3, "浇了 3 次");
    const ok = sync.useFert(ID, {quiet: true});
    eq([ok.counted, ok.leveled, ok.action], [true, true, "fert"], "施肥生效并升阶段");
    eq(store.data.cards[ID].stage, "幼苗", "升到幼苗");
    eq(store.data.ledger.fert, 1, "施肥账本 +1");
    eq(store.data.cards[ID].grow.fertBank, 2, "施肥次数消耗 1 次");
});

await test("施肥次数不足：useFert 不施，提示 empty", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    /* 直接把 water 顶到门槛、fertBank=0 */
    const g = require(join(here, "..", "src", "growth.js"));
    store.data.cards[ID] = g.applyToCard(store.data.cards[ID],
        Object.assign(newGrow(), {water: 3}), NOW);
    const r = sync.useFert(ID, {quiet: true});
    eq([r.counted, r.reason], [false, "empty"], "浇水满了但没施肥次数，不施");
    eq(store.data.ledger.fert, 0, "不计施肥");
});

await test("答题浇水 quizWater：答对立刻 water+1、记账本，每天最多 3 次", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    /* thirst +4 → 有效门槛 7，避免第 4 次先撞上「水已满」守卫 */
    const g = require(join(here, "..", "src", "growth.js"));
    store.data.cards[ID] = g.applyToCard(store.data.cards[ID],
        Object.assign(newGrow(), {thirst: 4}), NOW);
    fx.length = 0;
    const one = sync.quizWater(ID, true, {quiet: true});
    eq([one.counted, one.action, one.card.grow.water, one.card.grow.bank],
        [true, "water", 1, 0], "答对立刻浇水、不消耗 bank");
    eq(store.data.ledger.water, 1, "账本 +1");
    sync.quizWater(ID, true, {quiet: true});
    sync.quizWater(ID, true, {quiet: true});
    eq(store.data.cards[ID].grow.quizToday, 3, "当天答对 3 次");
    const fourth = sync.quizWater(ID, true, {quiet: true});
    eq([fourth.counted, fourth.reason, store.data.cards[ID].grow.water],
        [false, "today", 3], "第 4 次被 3 次上限挡住");
    eq(store.data.ledger.water, 3, "被挡的不记账");
    /* 非 quiet：答对播浇水动画，答错只重绘不播动画 */
    fx.length = 0;
    const loudRight = sync.quizWater(ID, false, {});   // 当天已满，答对也被挡
    eq([loudRight.counted, loudRight.action], [false, null], "当天已满，答对也无效");
    eq(fx.filter((c) => c[0] === "fx").length, 0, "无效答题不播动画");
});

await test("答题答错：不浇水、不占名额、只停枯", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const r = sync.quizWater(ID, false, {quiet: true});
    eq([r.action, r.counted], [null, false], "答错无动作");
    eq(store.data.ledger.water, 0, "不计浇水");
    eq(store.data.cards[ID].grow.quizToday, 0, "答错不占 3 次名额");
    assert(store.data.cards[ID].grow.lastCare, "答错也算照料，停枯");
});

await test("填空题 quizFert：答对攒施肥次数，每棵树每天最多 3 次，答错不占名额", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    const wrong = sync.quizFert(ID, false);
    eq([wrong.counted, wrong.action, store.data.cards[ID].grow.fertEarnToday], [false, null, 0],
        "答错不攒施肥次数、不占名额");
    for (let i = 0; i < 3; i++) {
        const r = sync.quizFert(ID, true);
        eq([r.counted, r.action, r.card.grow.fertBank], [true, null, i + 1],
            "答对只攒施肥次数、不直接施肥");
    }
    eq(store.data.cards[ID].grow.fert, 0, "fert 仍为 0（攒次数不等于施肥）");
    eq(fx.filter((c) => c[0] === "fx").length, 0, "攒次数不播动画");
    const fourth = sync.quizFert(ID, true);
    eq([fourth.counted, fourth.reason, store.data.cards[ID].grow.fertBank], [false, "today", 3],
        "第 4 次被每日 3 次上限挡住");
    eq(store.data.ledger.fert, 0, "攒次数不记施肥账本");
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

await test("卡包重建后缓存的旧 deckID 失效：自动切换新 ID，不对旧卡包补制", async () => {
    const {store, sync, api, calls} = setup();
    api.setV2("Active");
    await sync.bind({notify: false});
    /* 模拟用户在思源里重建「词林」卡包：内核只认新 ID，旧 deckID 已从列表消失。 */
    api.setDecks([{id: "deckNew", name: "词林"}]);
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.deckID], [true, "deckNew"], "复习这张卡切到新卡包");
    eq(store.data.flashcard.deckID, "deckNew", "新卡包 ID 写回配置");
    assert(!calls.some((c) => c.startsWith("add:")), "没有拿失效 ID 去补制卡");
    sync.destroy();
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

await test("V2 预检：卡被暂停/埋藏/搁置 → inactive，不开空会话，给出原因", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Active");
    api.setEligibility("inactive");
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.reason], [false, "inactive"], "不打开空会话，返回可操作原因");
    assert(!calls.some((c) => c.startsWith("openTab:")), "不应打开复习页签");
    eq(calls.filter((c) => c.startsWith("querycards:")).length, 2, "先正常查、再放开状态查");
    const strict = JSON.parse(calls.find((c) => c.startsWith("querycards:")).slice("querycards:".length));
    eq(strict.options.includeSuspended, false, "第一次严格查，不含暂停卡");
    eq(strict.query, {version: 1, root: {operator: "and", children: [
        {operator: "predicate", field: "editLater", comparator: "equal", value: false},
        {operator: "predicate", field: "cardID", comparator: "in", value: ["card1"]},
    ]}}, "查询口径与内核一致：排除 editLater、只锁这一张卡");
    sync.destroy();
});

await test("V2 预检：卡暂时取不到（稍后编辑/冲突/生成中）→ none，不开空会话", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Active");
    api.setEligibility("none");
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.reason], [false, "none"], "返回 none");
    assert(!calls.some((c) => c.startsWith("openTab:")), "不应打开复习页签");
    sync.destroy();
});

await test("V2 预检：接口报错 → unknown 放行，照常开强化会话（不因预检失败挡住复习）", async () => {
    const {sync, api, calls} = setup();
    api.setV2("Active");
    api.queryFlashcards = async () => { throw new Error("bad query"); };
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.reviewCard(ID);
    eq([r.ok, r.mode], [true, "reinforcement"], "预检失败仍放行");
    assert(calls.some((c) => c.startsWith("openTab:")), "照常打开复习页签");
    sync.destroy();
});

await test("reviewEligibility：接口不存在返回 unknown（3.8.x 老内核）", async () => {
    const {sync, api} = setup();
    delete api.queryFlashcards;
    eq(await sync.reviewEligibility("card1"), "unknown", "无接口时放行");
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

await test("施肥升级：先播动画，落点后再重绘与播报长成新阶段", async () => {
    const {store, sync, fx, setAnimatedFx, finishFx} = setup();
    await sync.bind({notify: false});
    setAnimatedFx(true);
    /* 浇水已满足发芽→幼苗门槛，只差这一次施肥。 */
    const g = store.data.cards[ID].grow;
    g.water = 3;
    g.fertBank = 1;
    fx.length = 0;
    const r = sync.useFert(ID, {
        onLeveled: () => fx.push(["leveled", "幼苗"]),
    });
    eq(r.leveled, true, "数据上已升级");
    eq(JSON.stringify(fx), JSON.stringify([["fx", "fert"]]), "此刻只播了动画，树还没重绘");
    finishFx();
    eq(JSON.stringify(fx), JSON.stringify([["fx", "fert"], ["render"], ["leveled", "幼苗"]]),
        "动画结束后才重绘并播报");
    sync.destroy();
});

await test("浇水已满：两条浇水路都不消耗次数、不播动画、不记账本", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    const g = store.data.cards[ID].grow;
    g.water = 3;
    g.bank = 4;
    g.fertBank = 2;
    fx.length = 0;
    const byCount = sync.useWater(ID, {});
    eq([byCount.counted, byCount.reason, g.bank, g.water],
        [false, "water-full", 4, 3], "次数浇水被挡，bank 不减");
    eq(fx.length, 0, "不播动画、不重绘");
    const byQuiz = sync.quizWater(ID, true, {});
    eq([byQuiz.counted, byQuiz.reason, g.quizToday, g.water],
        [false, "water-full", 0, 3], "答题浇水被挡，不占今日名额");
    eq(fx.length, 0, "答题浇水也不播动画");
    eq(store.data.ledger.water, 0, "账本不记");
    let saves = 0;
    const realSave = store.save;
    store.save = () => { saves++; return realSave(); };
    const again = sync.useWater(ID, {});
    eq(again.reason, "water-full", "再次点击仍被挡");
    eq(saves, 0, "被挡时不写盘");
    store.save = realSave;
    sync.destroy();
});

console.log("闪卡联动：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
