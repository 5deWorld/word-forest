/**
 * 监听园里词卡文档的新增 / 修改 / 删除。
 *
 * 只做三件事：
 *   1. 从 ws-main 里挑出内核广播的相关事件，归一化成 {kind, id, ids, path, box}；
 *   2. 判断事件跟不跟 —— 新建按园目录 + 笔记本过滤，修改 / 删除按「已种下的卡片 ID」过滤；
 *   3. 把短时间内的多个事件攒成一次回调（建文档 → 写卡片、连续打字都有先后，太早扫会被半成品误导）。
 *
 * 这里不扫、不写 store、不碰 DOM —— 真正的「后台重扫 → 提示 → 点确认才生效」在 panel。
 * 纯模块：事件总线、定时器都能从外面注入，Node 里直接测。
 */

/** 内核广播命令 → 事件类别。见 kernel/model/push_reload.go、util/websocket.go、model/file.go。 */
const EVENT_KINDS = {
    create: "create", createdailynote: "create", li2doc: "create",
    savedoc: "change", rename: "change",
    removeDoc: "delete",
};
const CREATE_CMDS = ["create", "createdailynote", "li2doc"];
const CHANGE_CMDS = ["savedoc", "rename"];
const DELETE_CMDS = ["removeDoc"];

/** 建完文档到卡片内容落库之间留的缓冲时间。 */
const DEFAULT_DELAY = 1200;

/**
 * 路径是否落在园内。园根用思源的 ID 路径（/文档ID），"/" 表示整本笔记本。
 * 用「同路径或子路径」判断，不做包含匹配 —— 别把 /英语/单词2 也算进 /英语/单词。
 */
const inGarden = (root, path) => {
    const p = String(path || "");
    if (!p) {
        return false;
    }
    const r = String(root || "/");
    if (r === "/" || r === "") {
        return true;
    }
    const base = r.replace(/\/+$/, "");
    return p === base || p.startsWith(base + "/");
};

/** 思源的文档路径末段就是文档 ID（xxx.sy），内核的 create 广播里没带 id 时从这里取。 */
const idFromPath = (path) => {
    const parts = String(path || "").split("/").filter(Boolean);
    return (parts[parts.length - 1] || "").replace(/\.sy$/i, "");
};

/** box 字段可能是对象（create / rename）也可能是纯 ID 字符串。 */
const boxIdOf = (box) => String((box && typeof box === "object" ? box.id : box) || "");

/**
 * 一条 ws-main 事件归一化成 {kind, id, ids, path, box}；跟词卡无关的返回 null。
 */
const createInfo = (detail) => {
    const d = detail || {};
    const kind = EVENT_KINDS[d.cmd];
    if (!kind) {
        return null;
    }
    const data = d.data || {};

    if (kind === "create") {
        if (data.listDocTree === false) {
            return null;      // 隐藏文档不是词卡
        }
        const box = boxIdOf(data.box);
        const path = String(data.path || "");
        if (!box || !path) {
            return null;
        }
        const id = String(data.id || idFromPath(path));
        return {kind, id, ids: [id], path, box};
    }

    if (kind === "change") {
        /* savedoc：{rootID}；rename：{id, box, path, title}。都不带园路径，
           所以由调用方按「已种下的卡片 ID」过滤。 */
        const id = String(d.cmd === "rename" ? data.id : data.rootID || "");
        if (!id) {
            return null;
        }
        return {
            kind, id, ids: [id],
            path: String(data.path || ""),
            box: boxIdOf(data.box),
        };
    }

    /* removeDoc：{ids: [...]}。删除事件没有路径与笔记本，只能按卡片 ID 过滤。 */
    const ids = Array.isArray(data.ids) ? data.ids.map(String).filter(Boolean) : [];
    if (!ids.length) {
        return null;
    }
    return {kind, id: ids[0], ids, path: "", box: ""};
};

/**
 * @param ctx {{
 *   eventBus: Object,                  // 思源插件的 eventBus，需有 on/off
 *   garden: Function|Object,           // 当前园 {notebook, path}；函数则每次事件都读最新的
 *   cardIds: Function|Array|Object,    // 已种下的卡片 ID；修改 / 删除事件靠它过滤
 *   onNew: Function,                   // flush 时回调，参数是本次攒下的事件数组
 *   delay?: number, setTimeout?: Function, clearTimeout?: Function
 * }}
 */
const createWatcher = (ctx) => {
    const eventBus = ctx.eventBus;
    const delay = typeof ctx.delay === "number" ? ctx.delay : DEFAULT_DELAY;
    const setTimer = ctx.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = ctx.clearTimeout || ((id) => clearTimeout(id));
    const gardenOf = () => (typeof ctx.garden === "function" ? ctx.garden() : ctx.garden);
    const cardIdsOf = () => {
        const v = typeof ctx.cardIds === "function" ? ctx.cardIds() : ctx.cardIds;
        if (!v) {
            return null;
        }
        if (Array.isArray(v)) {
            return new Set(v.map(String));
        }
        if (v instanceof Set) {
            return new Set(Array.from(v, String));
        }
        if (typeof v === "object") {
            return new Set(Object.keys(v));
        }
        return null;
    };

    let queued = [];
    let timer = null;
    let stopped = false;

    const flush = () => {
        if (stopped || !queued.length) {
            return;
        }
        const batch = queued;
        queued = [];
        timer = null;
        return ctx.onNew(batch);
    };

    const arm = () => {
        if (timer) {
            clearTimer(timer);
        }
        timer = setTimer(flush, delay);
    };

    const handler = (event) => {
        if (stopped) {
            return;
        }
        const info = createInfo(event && event.detail);
        if (!info) {
            return;
        }
        if (info.kind === "create") {
            const g = gardenOf();
            if (!g || !g.notebook || String(g.notebook) !== info.box) {
                return;
            }
            if (!inGarden(g.path, info.path)) {
                return;
            }
        } else {
            /* 改 / 删事件没有可靠的路径信息：只认已经种下的卡片。
               这样别的文件怎么改都不会惊动这片林子。 */
            const known = cardIdsOf();
            if (!known || !info.ids.some((id) => known.has(id))) {
                return;
            }
        }
        queued.push(info);
        arm();
    };

    eventBus.on("ws-main", handler);
    return {
        handler,
        flush,
        /** 供测试与状态显示：还没 flush 的事件。 */
        pending: () => queued.slice(),
        destroy: () => {
            stopped = true;
            if (timer) {
                clearTimer(timer);
                timer = null;
            }
            queued = [];
            if (eventBus && typeof eventBus.off === "function") {
                eventBus.off("ws-main", handler);
            }
        },
    };
};

module.exports = {
    EVENT_KINDS, CREATE_CMDS, CHANGE_CMDS, DELETE_CMDS, DEFAULT_DELAY,
    inGarden, idFromPath, boxIdOf, createInfo, createWatcher,
};
