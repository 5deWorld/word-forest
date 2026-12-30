/**
 * 思源内核接口的薄封装。
 *
 * 对用户笔记**只读不写**；唯一的写操作是闪卡卡包（建卡包 / 制卡 / 移除），
 * 而且只由用户点按钮触发，绝不写用户笔记正文。见《词林-闪卡成长方案》§2.3。
 *
 * 统一走 fetchSyncPost：它返回 Promise，错误由我们自己处理，
 * 不弹思源自带的错误提示（process 传 false），免得同一个错误弹两遍。
 */
const {fetchSyncPost} = require("siyuan");

/** 调一次内核接口；code !== 0 视为失败并抛错。 */
const post = async (url, data) => {
    const res = await fetchSyncPost(url, data || {}, undefined, false);
    if (!res || res.code !== 0) {
        throw new Error((res && res.msg) || (url + " 调用失败"));
    }
    return res.data;
};

module.exports = {
    post,

    /** 笔记本列表 → [{id, name, closed, sortMode, icon}] */
    lsNotebooks: () => post("/api/notebook/lsNotebooks"),

    /**
     * 某路径下的文档 → {box, path, files: [{id, name, path, subFileCount, icon, ...}]}
     * 思源里「文件夹」就是带子文档的文档，递归时把子文档的 path 再传进来即可。
     */
    listDocsByPath: (notebook, path) => post("/api/filetree/listDocsByPath", {
        notebook,
        path: path || "/",
    }),

    /** 文档内容（kramdown） */
    getBlockKramdown: (id) => post("/api/block/getBlockKramdown", {id}),

    /** 文档信息（标题、标签、块数等） */
    getDocInfo: (id) => post("/api/block/getDocInfo", {id}),

    /** 反向链接（果实的来源：每引用一次结一颗） */
    getBacklinkDoc: (id) => post("/api/ref/getBacklinkDoc", {id}),

    /** 按标签搜块（词性/*、语源/*、词缀/* 都走这里） */
    searchTag: (keyword) => post("/api/search/searchTag", {keyword}),

    /**
     * 跑一条 SQL（只读）。解析器靠它批量取数 —— 逐篇 getBlockKramdown 要几百次请求，
     * 一次 SQL 能把整片词林的块全拉回来。
     *
     * 注意：内核默认最多返回 500 行（响应里 truncated=true），要更多得自己在语句里写 LIMIT。
     */
    sql: (stmt) => post("/api/query/sql", {stmt}),

    /* ---------- 闪卡（思源 3.8.x 起就有，3.9.0 仍保留） ---------- */

    /** 列出全部卡包 → [{id, name, size, created, updated}] */
    getRiffDecks: () => post("/api/riff/getRiffDecks", {}),

    /** 建专属卡包 → {id, name, size} */
    createRiffDeck: (name) => post("/api/riff/createRiffDeck", {name}),

    /** 批量制卡：blockIDs 就是词卡文档 ID → {id, name, size} */
    addRiffCards: (deckID, blockIDs) => post("/api/riff/addRiffCards", {deckID, blockIDs}),

    /** 从卡包移除闪卡（需用户确认后调用，删卡不可逆） */
    removeRiffCards: (deckID, blockIDs) => post("/api/riff/removeRiffCards", {deckID, blockIDs}),

    /**
     * 按卡包分页列卡（**快照与钉卡的唯一数据源**）
     * → {blocks: [{id, riffCardID, riffCard: {due, reps, lapses, state, lastReview}}], total, pageCount}
     *
     * 为什么不用 `/api/riff/getRiffCardsByBlockIDs`：内核那个接口只读**内置卡包**
     * （kernel/model/flashcard.go 的 GetFlashcardsByBlockIDs 用的是 Decks[builtinDeckID]），
     * 而词林的卡全在「词林」卡包里 —— 用它取快照永远取不到东西。
     *
     * page 从 1 开始（内核不校验，page=0 会越界）；pageSize 不传时内核默认 20。
     */
    getRiffCards: (deckID, page, pageSize) => post("/api/riff/getRiffCards", {
        id: deckID,
        page: page || 1,
        pageSize: pageSize || 200,
    }),

    /**
     * 3.9.0 起：查闪卡 V2 迁移状态 → {state, ...}。
     *
     * state="active"（另有 preparing / legacy_diverged）表示内核已切到 V2 会话，
     * 旧 riff 接口由兼容层代理、`updateCards` 钩子与 `click-flashcard-action` 都不再走。
     * 3.8.x 没有这个接口，调用会失败 —— 调用方据此回退到旧的钉卡路径。
     */
    getFlashcardMigrationStatus: () => post("/api/flashcard/getMigrationStatus", {}),

    /**
     * 3.9.0 起：按查询表达式只读查闪卡（不开始复习、不改卡片状态）。
     * → {cards: [搜索结果...], total?}
     *
     * 用途：「复习这张卡」前预检这张卡此刻能不能被强化会话取到。强化模式虽跳过每日额度，
     * 但仍按 suspended / buried / paused / editLater / 冲突过滤；openTab 不透传 include 开关，
     * 命中这些状态就会开出「当前学习范围内暂无可复习卡片」的空会话。内核自己在
     * flashcardV2ReinforcementAvailability 里就是用这个接口 + 下面这套 query 判断可用性的。
     */
    queryFlashcards: (query, options) => post("/api/flashcard/queryCards", {
        query,
        options: options || {},
    }),

    /**
     * 3.9.0 起：列出闪卡实体（reviewSet / card / source 等）。
     * → {entities: [{entityType, entityID, revisionID, updatedAt, deleted, payload}], total}
     */
    listFlashcardEntities: (entityType, options) => post("/api/flashcard/listEntities", {
        entityType,
        options: options || {},
    }),

    /** 3.9.0 起：原子提交闪卡实体变更（带 expectedRevisionID 防并发覆盖）。 */
    mutateFlashcardEntities: (operationID, mutations) => post("/api/flashcard/mutateEntities", {
        operationID,
        mutations,
    }),
};
