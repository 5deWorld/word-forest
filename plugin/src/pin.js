/**
 * 钉卡：把「这棵树对应的闪卡」顶到思源原生复习队列的第一位。
 *
 * 背景（用户 2026-12-16 定）：从单词树详情页去复习时，闪卡是随机抽到期卡的，
 * 未必抽得到想学的那个词。思源留了两个口子：
 *   · 插件 API `openTab({card: {type: "all", id: 卡包ID}})` 打开原生复习页签；
 *   · 插件可重写 `Plugin.updateCards(cardsData)`，在渲染前改写这一轮队列
 *     （app/src/card/openCard.ts、newCardTab.ts 每次渲染前都会调用）。
 * 所以「第一张就是这棵树的卡」= 把目标卡放到 `cardsData.cards[0]`。
 *
 * 两种情况：
 *   · 目标卡**已到期** → 只把它挪到队首，其余原样；评分照常写回闪卡（本来就是该复习的卡）。
 *   · 目标卡**没到期** → 它不在到期队列里，只能注入队首；这次评分**不写回闪卡**
 *     （由 sync.js 的自测拦截短路 `/api/riff/reviewRiffCard`），只影响词林自己。
 *
 * 纯函数：不碰网络 / DOM / 插件状态，Node 里能直接测。
 */

/** 注入卡在评分按钮上显示的「下次间隔」文案（自测不改动闪卡调度，没有真实间隔）。 */
const SELF_TEST_DUE = "自测";

/** 钉卡有效期：点完按钮到页签渲染之间的窗口，过期作废（避免误钉到别的复习会话）。 */
const PIN_TTL_MS = 60000;

/** 毫秒时间戳：接受 RFC3339 字符串 / 数字，无效返回 0。 */
const msOf = (v) => {
    if (typeof v === "number") {
        return Number.isFinite(v) && v > 0 ? v : 0;
    }
    const t = Date.parse(String(v || ""));
    return Number.isFinite(t) ? t : 0;
};

/**
 * `/api/riff/getRiffCards` 返回的块 → 钉卡需要的卡片信息。
 * 没有 `riffCardID` = 这块在这个卡包里没制卡，返回 null。
 */
const deckCardOf = (block) => {
    if (!block || typeof block !== "object" || !block.riffCardID) {
        return null;
    }
    const rc = block.riffCard || {};
    return {
        blockID: block.id || "",
        cardID: block.riffCardID,
        state: Number(rc.state) || 0,
        reps: Math.max(0, Number(rc.reps) || 0),
        lapses: Math.max(0, Number(rc.lapses) || 0),
        lastReview: msOf(rc.lastReview),
        due: rc.due || "",
    };
};

/** 在一页卡包结果里找某个块的卡。 */
const findDeckCard = (blocks, blockID) => {
    const list = Array.isArray(blocks) ? blocks : [];
    for (let i = 0; i < list.length; i++) {
        const info = deckCardOf(list[i]);
        if (info && info.blockID === blockID) {
            return info;
        }
    }
    return null;
};

/**
 * 注入用的卡片对象（思源前端 `ICard` 的形状）。
 *
 * `state` 一律填 0（新卡）：原生界面在 `state !== 0` 时会多一个「重置」菜单项，
 * 那会真的调用 `/api/riff/resetRiffCards` 改动闪卡 —— 自测卡不该有这个入口。
 * `nextDues` 必须给全 0..4：原生界面显示评分按钮时直接读 `nextDues[btnIndex - 1]`。
 */
const buildPinCard = (deckID, info) => {
    const nextDues = {};
    for (let i = 0; i <= 4; i++) {
        nextDues[i] = SELF_TEST_DUE;
    }
    return {
        deckID,
        cardID: info.cardID,
        blockID: info.blockID,
        nextDues,
        lapses: info.lapses,
        lastReview: info.lastReview,
        reps: info.reps,
        state: 0,
    };
};

/**
 * 把钉卡应用到这一轮队列上。**原地改** `cardsData` 并把它原样返回。
 *
 * @returns {{cardsData: object, mode: "none"|"reorder"|"inject", selfTest: boolean}}
 *   mode=reorder 表示目标卡本来就在到期队列里（已到期）；mode=inject 表示没到期、注入了队首，
 *   此时 selfTest=true，调用方必须拦下这次评分，不让它写回闪卡。
 */
const applyPin = (cardsData, pin) => {
    if (!cardsData || !Array.isArray(cardsData.cards) || !pin || !pin.cardID) {
        return {cardsData, mode: "none", selfTest: false};
    }
    const cards = cardsData.cards;
    const at = cards.findIndex((c) => c && (c.cardID === pin.cardID || (pin.blockID && c.blockID === pin.blockID)));
    if (at === 0) {
        return {cardsData, mode: "reorder", selfTest: false};
    }
    if (at > 0) {
        const [card] = cards.splice(at, 1);
        cards.unshift(card);
        return {cardsData, mode: "reorder", selfTest: false};
    }
    if (!pin.card) {
        return {cardsData, mode: "none", selfTest: false};
    }
    cards.unshift(pin.card);
    /* 计数只影响这一轮界面上的「x / y」显示，不写回任何数据。 */
    cardsData.unreviewedCount = (cardsData.unreviewedCount | 0) + 1;
    cardsData.unreviewedNewCardCount = (cardsData.unreviewedNewCardCount | 0) + 1;
    return {cardsData, mode: "inject", selfTest: true};
};

module.exports = {SELF_TEST_DUE, PIN_TTL_MS, deckCardOf, findDeckCard, buildPinCard, applyPin};
