/**
 * 侧栏面板：园目录状态 + 扫描预览 / 确认种下 + 林分视图 + 单树详情 + 浇水复习。
 *
 * 原则 3「不打扰」：面板默认安静 —— 平时不标单词，指到哪棵树才高亮并浮出词形；
 * 原则 4「外观与调度解耦」：这里只读词卡与设置，不改任何记忆状态 —— 除了浇水复习那一条路，
 * 而那条路只调 srs.applyReview()，调度规则不在面板里另写一份。
 *
 * 里程碑一（看见自己的词）：目录选择 → 扫描预览 → 确认种下 → 林分视图 → 悬停 / 点击详情。
 * 里程碑二（浇水复习）：详情页两条浇水路——「答题浇水」出题（认识 / 回忆）、答对立刻浇（每天 3 次）；
 *   「次数浇水」消耗闪卡攒的浇水次数（无上限）。闪卡评分只送浇水次数；
 *   施肥次数由「填空题 · 攒施肥次数」答对单词填空题获得（每棵树每天最多 3 次），施肥消耗这份次数。
 *
 * **预览不落盘**：扫描结果只停在面板的局部变量 pending 里，用户点「确认种下」之前
 * store.data.cards 一个字节都不动。没种下之前面板显示示例词表，并在状态栏明说。
 */
const core = require("./core.js");
const {buildStand, timeOfDayAt} = require("./stand.js");
const {sampleCards, cardToParams, FRUIT_FROM_STAGE, hasFruit} = require("./cards.js");
const {listDocs, scanGarden} = require("./parser.js");
const {mergeCards, previewGroups, pendingStats, sampleOf, freshCount} = require("./plant.js");
const srs = require("./srs.js");
const growth = require("./growth.js");
const api = require("./api.js");
const {Dialog, showMessage, openTab} = require("siyuan");

/** 思源文档 ID 的形状：20260203172307-865ooqk。示例词卡没有文档 ID，用它区分。 */
const DOC_ID_RE = /^\d{14}-[a-z0-9]{7}$/;

const h = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) {
        e.className = cls;
    }
    if (text !== undefined && text !== null) {
        e.textContent = String(text);
    }
    return e;
};

/* 动画用的 SVG 小工具。纯装饰，不参与任何逻辑；测试桩里 createElementNS 会回落到假元素。 */
const SVG_NS = "http://www.w3.org/2000/svg";
/**
 * 林分视图顶部的天空带高度（像素）。
 * 整片林子下移这么多、带内不放树：悬停的单词提示固定浮在左上角，落在天空里，
 * 再也不会盖住靠近上边缘的树苗；带内画天空与远山（白天），不再是一片空白。
 * 昼夜切换以后按显示时间选主题（stand.js 的 SKY_THEMES），这里只管高度。
 */
const SKY_H = 72;
const svgEl = (tag, attrs, kids) => {
    const e = document.createElementNS(SVG_NS, tag);
    if (attrs) {
        Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
    }
    if (kids) {
        kids.forEach((c) => e.appendChild(c));
    }
    return e;
};

/**
 * 动画插画的固定色板（方案 §9.6：插画用固定色，不跟主题走）。
 * 只用纯色块：没有描边、没有渐变、没有投影 —— 体积感靠暗 / 主 / 亮三层色块叠出来。
 */
const FX_COLORS = {
    canDark: "#2f6f6a",
    canMain: "#4f8f8a",
    canLight: "#8fc4b9",
    canHi: "#c9e6de",
    water: "#6fb7d9",
    waterLight: "#a9d8ee",
    bagDark: "#8a6a3f",
    bagMain: "#c9a66b",
    bagLight: "#e6cf9a",
    bagFold: "#f1e3bd",
    leaf: "#5f9e77",
    leafLight: "#a8d5b5",
};

/** 工具倾倒后，壶嘴 / 袋口相对工具左上角的落点（像素）。由 viewBox 坐标 + 旋转角实算。 */
const SPOUT_AT = {
    water: {x: 3, y: 93},
    fert: {x: 20, y: 88},
};

/**
 * 一把扁平色块的洒水壶：提手 + 壶嘴 + 壶身 + 壶口沿 + 花洒头。
 * 视角朝左（壶嘴在左），配 CSS 旋转成倾倒状。全程纯色块，无描边。
 */
const makeWateringCan = () => {
    const C = FX_COLORS;
    const g = svgEl("g", null, [
        /* 提手：外弧 + 内弧围成一条实心环带（描边画不出粗细均匀的环，直接用色块） */
        svgEl("path", {d: "M46 28 C46 4 86 4 86 28 L80 28 C80 12 52 12 52 28 Z", fill: C.canDark}),
        /* 壶嘴：上亮下暗两层 */
        svgEl("path", {d: "M36 38 L8 27 L6 39 L36 60 Z", fill: C.canLight}),
        svgEl("path", {d: "M36 52 L7 37 L6 39 L36 60 Z", fill: C.canMain}),
        /* 壶身 */
        svgEl("rect", {x: 34, y: 28, width: 58, height: 54, rx: 10, fill: C.canMain}),
        /* 壶身暗面：右侧一块色块，体积感靠分层而不是渐变 */
        svgEl("path", {d: "M74 28 h8 a10 10 0 0 1 10 10 v34 a10 10 0 0 1 -10 10 h-8 Z", fill: C.canDark}),
        /* 壶口沿 */
        svgEl("rect", {x: 30, y: 22, width: 66, height: 10, rx: 5, fill: C.canLight}),
        /* 高光块 */
        svgEl("rect", {x: 42, y: 38, width: 8, height: 26, rx: 4, fill: C.canHi, opacity: "0.7"}),
        /* 花洒头 */
        svgEl("ellipse", {cx: 6, cy: 33, rx: 6, ry: 10, transform: "rotate(18 6 33)", fill: C.canDark}),
    ]);
    [[4, 29], [7, 28], [3, 35], [7, 34]].forEach(([cx, cy]) => {
        g.appendChild(svgEl("circle", {cx, cy, r: 1.3, fill: C.canHi}));
    });
    return svgEl("svg", {viewBox: "0 0 120 92", class: "wf-fx-art", "aria-hidden": "true"}, [g]);
};

/**
 * 一袋扁平色块的肥料：袋身 + 右侧暗面 + 折边袋口 + 一片叶标。
 * 不写文字（字在 100px 左右的尺寸上只剩色块），改用叶标表示「养分」。
 */
const makeFertBag = () => {
    const C = FX_COLORS;
    return svgEl("svg", {viewBox: "0 0 120 92", class: "wf-fx-art", "aria-hidden": "true"}, [
        svgEl("path", {d: "M32 30 L86 30 L80 82 L38 82 Z", fill: C.bagMain}),
        svgEl("path", {d: "M68 30 L86 30 L80 82 L64 82 Z", fill: C.bagDark}),
        svgEl("path", {d: "M29 23 L89 23 L86 31 L32 31 Z", fill: C.bagLight}),
        svgEl("path", {d: "M29 23 L89 23 L88 27 L30 27 Z", fill: C.bagFold}),
        svgEl("path", {d: "M56 42 C48 48 48 62 56 70 C64 62 64 48 56 42 Z", fill: C.leaf}),
        svgEl("path", {d: "M55 46 h2 v22 h-2 Z", fill: C.leafLight}),
    ]);
};

/**
 * @param ctx {{store: Object, app: Object}}
 */
const createPanel = (ctx) => {
    const store = ctx.store;
    const app = ctx.app;
    /** 闪卡联动控制器（sync.js）；没接入时 legacy 行为完全不变。 */
    const flashcard = ctx.flashcard || null;
    /** 「今天」由外部注入（测试用），默认取本机日期。调度只看日期，不看时刻。 */
    const today = () => (typeof ctx.today === "function" ? ctx.today() : ctx.today) || srs.todayStr(new Date());

    let root = null;
    let headEl = null;
    let stage = null;
    let canvas = null;
    let hotLayer = null;
    let labelLayer = null;
    /* 浇水 / 施肥的动画层：只做视觉反馈，不参与调度、不碰 store。 */
    let fxLayer = null;
    let fxTimer = null;
    let tip = null;
    let statusEl = null;
    let careBarEl = null;
    let pagerEl = null;
    let metricsEl = null;
    let infoEl = null;
    let footEl = null;
    let previewEl = null;
    let scanBtn = null;
    let reviewAllBtn = null;
    let ro = null;          // 监听面板尺寸：布局一就绪就按真实高度铺满
    let roRaf = 0;          // ResizeObserver 的下一帧回调句柄（同一帧只排一次）
    let nightTimer = null;  // 昼夜自动切换：每 30s 看一次本机时间，跨到夜间/白天才重绘
    let lastTimeOfDay = null;
    let lastFittedH = 0;    // 最近一次按真实高度铺满时的面板高度，避免重复重绘
    /* 园区尺寸：第一次测量后钉死，后续复用。一台电脑上思源面板尺寸是定数，
       园区没有理由每次重绘都重新测、重新求解。只有 ResizeObserver 检测到
       面板真的变了（用户改 dock 大小）才重测。树苗成长导致的排布变化仍每次重算。 */
    let gardenSize = null;  // {width, height}

    let page = 1;
    /** 林分视图的「只看可照料」筛选："" 全部 | "water" 可浇水 | "fert" 可施肥。 */
    let careFilter = "";
    let mode = "stand";          // 'stand' 林分 | 'detail' 单树详情 | 'preview' 扫描预览 | 'review' 浇水复习
    let detailCard = null;
    let sampleCache = null;
    let lastModel = null;
    let resizeTimer = null;
    /** 扫描结果（未确认）：{garden, result, merged, at}。确认前不碰 store。 */
    let pending = null;
    /** 监听到新文档后台重扫后的待确认提示：{count, words}。仍走 pending → 确认种下。 */
    let newHint = null;
    let scanning = false;
    let reviewAllBusy = false;
    let autoScanning = false;   // 后台重扫串行，避免连续建文档时几次扫描互相覆盖
    /** 复习卡状态：{cardId, kind, quiz, revealed, picked, result}。提交答案前不碰 store。
     *  闪卡模式下只有 kind='water'（答题浇水，认识/回忆），答对立刻浇水、每天 3 次；
     *  施肥不再出题，改为按钮直接消耗次数。legacy 模式仍保留 'fert' 填空施肥。 */
    let review = null;

    /* ---------- 数据来源 ---------- */

    const cards = () => {
        const own = Object.values(store.data.cards || {});
        if (own.length) {
            return {list: own, source: "garden"};
        }
        if (!sampleCache) {
            sampleCache = sampleCards();
        }
        return {list: sampleCache, source: "sample"};
    };

    /** 按 ID 取当前那份卡（复习会换掉对象，所以每次都重新取，别缓存引用）。 */
    const cardById = (id) => cards().list.find((c) => c.id === id);

    /** 当前是否处于「思源闪卡主导」模式。legacy 下所有旧路径照旧。 */
    const fcOn = () => !!(flashcard && typeof flashcard.isOn === "function" && flashcard.isOn());

    /** 全园可浇水 / 可施肥的树数（不受当前筛选影响）。 */
    const careCounts = () => {
        const out = {water: 0, fert: 0, all: 0};
        if (cards().source !== "garden") {
            return out;
        }
        cards().list.forEach((c) => {
            const k = growth.careAction(c.grow, today()).kind;
            if (k === "water" || k === "fert") {
                out[k]++;
                out.all++;
            }
        });
        return out;
    };

    /** 页脚的「全部 / 可浇水 / 可施肥」筛选：树多时不用逐页翻找攒了次数的树。 */
    const renderCareBar = () => {
        if (!careBarEl) {
            return;
        }
        careBarEl.replaceChildren();
        const counts = careCounts();
        const total = cards().list.length;
        const note = h("span", "wf-care-bar-label", "林分筛选");
        careBarEl.appendChild(note);
        const pick = (kind) => {
            careFilter = kind;
            page = 1;
            mode = "stand";
            detailCard = null;
            review = null;
            render();
        };
        const chips = [
            ["all", "全部", total, false, "返回全量林分视图"],
            ["water", "可浇水", counts.water, true, "只看可浇水的树"],
            ["fert", "可施肥", counts.fert, true, "只看可施肥的树"],
        ];
        chips.forEach(([kind, label, n, filterable, tip]) => {
            const chip = h("button", "wf-care-chip wf-care-chip--" + kind
                + ((careFilter || "all") === kind ? " wf-care-chip--on" : ""), label + " " + n);
            chip.type = "button";
            chip.disabled = filterable && n <= 0;
            chip.title = filterable
                ? (n > 0 ? (tip + "（" + n + " 棵）") : ("当前没有" + label + "的树"))
                : tip;
            chip.addEventListener("click", () => {
                pick(filterable ? (careFilter === kind ? "" : kind) : "");
            });
            careBarEl.appendChild(chip);
        });
    };

    /* ---------- 渲染：状态栏 ---------- */

    const renderStatus = () => {
        const {list, source} = cards();
        const g = store.data.garden;
        statusEl.replaceChildren();
        if (source === "garden") {
            statusEl.appendChild(h("span", "wf-badge wf-badge--ok", "园"));
            const fresh = freshCount(store.data.cards || {});
            const tail = fresh === list.length
                ? " · 全部待复习（都还是幼苗）"
                : (fresh ? " · " + fresh + " 棵待复习" : "");
            statusEl.appendChild(h("span", "wf-status-text",
                (g ? g.name : "已选目录") + " · " + list.length + " 棵树" + tail));
        } else {
            statusEl.appendChild(h("span", "wf-badge wf-badge--warn", "示例"));
            statusEl.appendChild(h("span", "wf-status-text",
                g ? ("已选「" + g.name + "」，尚未种下 —— 当前显示 " + list.length + " 棵示例树")
                    : ("未选园目录 —— 当前显示 " + list.length + " 棵示例树")));
        }
        /* 接入闪卡是必选项：闪卡攒浇水次数、填空题攒施肥次数、浇水与施肥消耗各自次数。 */
        statusEl.appendChild(h("span", fcOn() ? "wf-badge wf-badge--ok" : "wf-badge wf-badge--warn",
            fcOn() ? "闪卡攒次数 · 答题/次数浇水 · 次数施肥" : "闪卡待接入"));
        /* 监听到新文档 → 后台重扫出待确认的树。这里只提示，不自动种下：
           点这一下才切到预览页，再点「确认种下」才写盘。 */
        if (newHint && pending && !scanning) {
            const chip = h("button", "wf-badge wf-badge--new",
                (newHint.label || "词卡变化") + " " + newHint.count + " " + (newHint.unit || "处") + " · 点此查看");
            chip.type = "button";
            chip.title = "刚发现：" + newHint.words.slice(0, 8).join("、");
            chip.addEventListener("click", () => {
                if (!pending) {
                    return;
                }
                mode = "preview";
                detailCard = null;
                review = null;
                render();
            });
            statusEl.appendChild(chip);
        }
        if (scanBtn) {
            scanBtn.disabled = scanning || !g;
            scanBtn.title = g ? "扫描园目录并预览解析结果" : "先选择园目录";
            scanBtn.textContent = scanning ? "扫描中…" : "扫描预览";
        }
        if (reviewAllBtn) {
            const usable = !!g && source === "garden";
            reviewAllBtn.hidden = !usable;
            reviewAllBtn.disabled = !usable || reviewAllBusy;
            reviewAllBtn.textContent = reviewAllBusy ? "打开中…" : "复习全部闪卡";
            reviewAllBtn.title = "打开「词林」卡包的闪卡复习（按到期队列）；每复习一次给对应树攒一次浇水次数";
        }
    };

    /** 打开整个「词林」卡包的闪卡复习（按到期队列、不钉卡）；示例词表退回思源顶栏闪卡入口。 */
    const openAllFlashcards = async () => {
        if (flashcard && typeof flashcard.ensureBound === "function") {
            /* 卡包 ID 还没写入配置（首次建包 / 上次制卡失败）时先静默补齐，openDeck 才拿得到 deckID */
            try {
                await flashcard.ensureBound({notify: false});
            } catch (e) { /* 制卡补不齐不挡复习入口，照常往下尝试 */ }
        }
        if (flashcard && typeof flashcard.openDeck === "function" && flashcard.openDeck()) {
            return;
        }
        const bar = (typeof document !== "undefined" && document.getElementById)
            ? document.getElementById("barRiffCard") : null;
        if (bar && typeof bar.click === "function") {
            bar.click();
        } else {
            showMessage("请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习", 6000, "info");
        }
    };

    const reviewAllFlashcards = async () => {
        if (reviewAllBusy) {
            return;
        }
        reviewAllBusy = true;
        renderStatus();
        try {
            await openAllFlashcards();
        } finally {
            reviewAllBusy = false;
            renderStatus();
        }
    };

    /* ---------- 浇水 / 施肥动画（纯外观，不参与调度） ---------- */

    const FX_CLASSES = ["wf-fx--water", "wf-fx--fert", "wf-fx--grow", "wf-fx--wilt"];
    let fxSeq = 0;

    /** 清掉上一次动画残留。重绘树时也会调用，避免换树后还挂着水滴。 */
    const clearFx = () => {
        fxSeq++;
        if (fxTimer) {
            clearTimeout(fxTimer);
            fxTimer = null;
        }
        if (fxLayer) {
            fxLayer.replaceChildren();
        }
        if (stage) {
            FX_CLASSES.forEach((c) => stage.classList.remove(c));
        }
    };

    /**
     * 答题提交后播一段动画：洒水壶倾倒浇水 / 肥料袋撒肥，树轻微晃 / 长。
     * 只在视觉层加 DOM 与 class —— 不改 card、store、srs，调度完全不受影响。
     *
     * 动画遵守方案 §9.6 的两条纪律：
     *   · 插画只用**纯色块**（无描边 / 无渐变 / 无投影），体积感靠暗、主、亮三层色块；
     *   · 动画只用 **transform 与 opacity**，不动 top / left / filter —— 位置在 JS 里算成像素，
     *     粒子从壶嘴到落点走一条 transform 抛物线。
     */
    const playFx = (kind, out, opts) => {
        if (!fxLayer || !stage) {
            return false;
        }
        clearFx();
        const isFert = kind === "fert";
        stage.classList.add(isFert ? "wf-fx--fert" : "wf-fx--water");
        const right = opts && opts.grow !== undefined
            ? !!opts.grow
            : !!(out && out.effective && out.effects && out.effects.rating >= srs.RATE.HAZY);
        stage.classList.add(right ? "wf-fx--grow" : "wf-fx--wilt");

        /* 舞台尺寸：真实布局读不到（测试桩 / 首帧）时退回一个合理值，动画照常播。 */
        const W = fxLayer.clientWidth || stage.clientWidth || 560;
        const H = fxLayer.clientHeight || stage.clientHeight || 420;
        const toolRight = Math.round(W * 0.24);
        const spout = SPOUT_AT[isFert ? "fert" : "water"];
        /* 工具宽 118px、倾倒时停在 top:0 —— 壶嘴 / 袋口的绝对落点就是下面这个点。 */
        const spoutX = W - toolRight - 118 + spout.x;
        const spoutY = spout.y;
        fxLayer.style.setProperty("--tool-right", toolRight + "px");
        fxLayer.style.setProperty("--spout-x", spoutX + "px");
        fxLayer.style.setProperty("--spout-y", spoutY + "px");

        /* 壶 / 袋从右上探入并倾倒；停在树冠上方，动画结束自动退场。 */
        const tool = h("div", "wf-fx-tool");
        tool.appendChild(isFert ? makeFertBag() : makeWateringCan());
        fxLayer.appendChild(tool);

        /* 落点：水洒在树冠上，肥撒在树根处。 */
        const landX = W * 0.5;
        const landY = H * (isFert ? 0.72 : 0.58);

        /* 从壶嘴洒出的水珠 / 从袋口撒出的颗粒：起点、途中、终点三个点都算成像素位移。 */
        const n = isFert ? 9 : 11;
        const tones = isFert
            ? [FX_COLORS.bagMain, FX_COLORS.bagDark, FX_COLORS.leaf]
            : [FX_COLORS.water, FX_COLORS.water, FX_COLORS.waterLight];
        for (let i = 0; i < n; i++) {
            const p = h("i", isFert ? "wf-fx-mote" : "wf-fx-drop");
            /* 每条粒子独享一条抛物线：方向、跨度、时长都错开，避免整齐地把水滴排成一列。 */
            const spread = (i - (n - 1) / 2) / Math.max(1, n - 1);      // -0.5 ~ 0.5
            const sx = spread * 8;
            const sy = spread * 4;
            const ex = landX + spread * W * 0.12 - spoutX;
            const ey = landY + spread * (isFert ? 6 : 10) - spoutY;
            const mx = sx + (ex - sx) * 0.12;
            const my = sy + (ey - sy) * 0.12;
            p.style.setProperty("--sx", sx.toFixed(1) + "px");
            p.style.setProperty("--sy", sy.toFixed(1) + "px");
            p.style.setProperty("--mx", mx.toFixed(1) + "px");
            p.style.setProperty("--my", my.toFixed(1) + "px");
            p.style.setProperty("--ex", ex.toFixed(1) + "px");
            p.style.setProperty("--ey", ey.toFixed(1) + "px");
            p.style.setProperty("--c", tones[i % tones.length]);
            p.style.animationDelay = (0.42 + i * 0.075).toFixed(2) + "s";
            fxLayer.appendChild(p);
        }

        /* 落点反馈：一圈水渍 / 一点养分渗进土里 —— 同样是纯色块 + transform / opacity。 */
        const land = h("i", isFert ? "wf-fx-soak" : "wf-fx-splash");
        land.style.setProperty("left", landX.toFixed(1) + "px");
        land.style.setProperty("top", landY.toFixed(1) + "px");
        land.style.animationDelay = (isFert ? "1.05" : "1.0") + "s";
        fxLayer.appendChild(land);

        /* 动画播完后清理并回调：sync.js 把重绘挂在这里，让「先施肥/浇水，再长成下一阶段」
           的视觉顺序成立（drawTree 会 clearFx，若在动画中途重绘会把动画抹掉）。 */
        const mine = fxSeq;
        /* 工具倾倒 1.95s、落点反馈最晚 1.85s，等它们全部收尾再重绘，避免动画被截断。 */
        const doneMs = 1950;
        fxTimer = setTimeout(() => {
            if (mine === fxSeq) {
                clearFx();
                stage.classList.remove("wf-fx--water", "wf-fx--fert", "wf-fx--grow", "wf-fx--wilt");
                if (opts && typeof opts.onDone === "function") {
                    opts.onDone();
                }
            }
        }, doneMs);
        return true;
    };

    /**
     * 闪卡事件回传后的动画钩子。
     * water / fert 播正向动画；again 传进来的是 null —— 重试是努力，不播掉叶。
     * 动画仍然纯视觉，不碰 card / srs / fc，状态早在 sync.js 里回查快照算完了。
     * 返回是否真的播了动画，没播时调用方应立刻重绘。
     */
    const flashFx = (action, opts) => {
        if (action === "water" || action === "fert") {
            return playFx(action, null, Object.assign({grow: true}, opts || {}));
        }
        return false;
    };

    /** 闪卡投影写回后的重绘钩子。 */
    const onProjection = () => {
        if (root) {
            render();
        }
    };

    /* ---------- 渲染：林分视图 ---------- */

    /**
     * 量出舞台能占的高度：面板内容高度减去头 / 状态 / 底栏与内边距。
     * 让求解器把林子铺满这块高度，而不是只画顶上 90px、下面一大片白。
     * 初次挂载（布局还没算出来）或测试桩里 clientHeight 为 0，退回 0 让求解器用自然高度。
     */
    const stageHeight = () => {
        /* 用 offsetHeight 扣上下边框（不是 clientHeight）：横向滚动条一旦冒出来，
           clientHeight 会少 10px，园子高度跟着动，又可能把内容缩回去让滚动条消失 ——
           这正是「宽度一个值就闪」的振动源之一。offsetHeight 不受滚动条影响。 */
        if (!root || !root.offsetHeight) {
            return 0;
        }
        let bd = 0;
        if (typeof getComputedStyle === "function") {
            const cs = getComputedStyle(root);
            bd = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        }
        const box = root.offsetHeight - bd;
        const chrome = (headEl ? headEl.offsetHeight : 0)
            + statusEl.offsetHeight + footEl.offsetHeight;
        const padding = 22;   /* .wf-panel: padding 10px 12px 12px */
        const gaps = 24;      /* flex gap 8px × 头/状态/舞台/底栏之间 3 处 */
        return Math.max(240, Math.round(box - chrome - padding - gaps - 4));
    };

    /**
     * 面板内容区的可用宽度（园子宽度）。
     *
     * 取舞台的可见内宽（stage.clientWidth，已扣边框与滚动条），园子宽度与它严格一致，
     * 这样 CSS 的 `svg { width: 100%; height: auto }` 不会再把画布等比缩放 ——
     * 之前园子宽度写死下限 320：面板比 320 窄时 svg 被 CSS 压到容器宽、高度跟着等比缩，
     * 660px 的园子只显示出 560px，底下露出一截空白，看起来就是「窄的时候只画了上面一条」。
     * 现在不再设 320 门槛：多宽的面板就画多宽的园子（至少 160px，再窄也排得下）。
     * 高度则与宽度解耦（画布高度恒等于面板给的高度），所以滚动条显隐不会再带出
     * 「宽度变 → 高度变 → 滚动条变」的循环。
     */
    const gardenWidth = () => {
        const w = stage ? stage.clientWidth : 0;
        if (w > 0) {
            return Math.max(160, Math.round(w));
        }
        return 560;
    };

    /**
     * 园区尺寸：首次测量后缓存复用。面板高度没变就不重测 —— 翻页、详情往返、
     * 浇水复习都不该让园区尺寸浮动，只有树的排布随成长变化。
     */
    /**
     * 当前主题：settings.timeOfDay 手动指定（"day"/"night"）优先，其次 ctx.timeOfDay（测试用），
     * 默认按本机时间 —— 19:00 到次日 07:00 为夜间。
     */
    const currentTimeOfDay = () => {
        const s = (store && store.data && store.data.settings) || {};
        if (s.timeOfDay === "night" || s.timeOfDay === "day") {
            return s.timeOfDay;
        }
        if (ctx.timeOfDay) {
            return typeof ctx.timeOfDay === "function" ? ctx.timeOfDay() : ctx.timeOfDay;
        }
        return timeOfDayAt(typeof ctx.now === "function" ? ctx.now() : new Date());
    };

    const measureGarden = () => {
        if (!gardenSize) {
            gardenSize = {
                width: gardenWidth(),
                height: stageHeight(),
            };
        }
        return gardenSize;
    };

    const renderStand = (fitPass) => {
        const {list} = cards();
        const s = store.data.settings || {};
        const size = measureGarden();
        const tod = currentTimeOfDay();
        lastTimeOfDay = tod;
        const shown = careFilter
            ? list.filter((c) => growth.careAction(c.grow, today()).kind === careFilter)
            : list;
        const model = buildStand(shown, {
            width: size.width,
            height: size.height,
            /* 天空带：带内不放树，悬停提示落在这里；背景画天空 + 远山 */
            sky: SKY_H,
            autoPage: s.autoPage !== false,
            pageSize: +s.pageSize || 0,
            page,
            aerial: s.aerial !== false,
            aerialK: s.aerialK == null ? 1 : +s.aerialK,
            lod: s.lod !== false,
            mycelium: s.mycelium !== false,
            timeOfDay: tod,
        });
        lastModel = model;
        page = model.paging.page;

        const svg = core.buildSVG(model, {merge: true});
        /* 天空带插到最前面当背景：地面与树都画在它上面，远景树冠自然压在山前 */
        if (model.sky && model.sky.length) {
            const skyG = svgEl("g", {"class": "wf-sky"}, model.sky.map((p) => {
                const attrs = {d: p.d, fill: p.f};
                if (p.o !== undefined && p.o < 1) {
                    attrs.opacity = String(p.o);
                }
                return svgEl("path", attrs);
            }));
            svg.insertBefore(skyG, svg.firstChild || null);
        }
        canvas.replaceChildren(svg);

        /* 热区：按树冠包围盒；model.trees 已按 y 排序，所以近处的热区自然压在上层 */
        const frag = document.createDocumentFragment();
        const byId = new Map(model.trees.map((t) => [t.id, t]));
        model.hotspots.forEach((hs) => {
            const t = byId.get(hs.id);
            if (!t) {
                return;
            }
            const b = h("button", "wf-hot");
            b.type = "button";
            b.dataset.id = hs.id;
            b.style.left = hs.x + "px";
            b.style.top = hs.y + "px";
            b.style.width = Math.max(8, hs.w) + "px";
            b.style.height = Math.max(8, hs.h) + "px";
            b.setAttribute("aria-label", t.info.word + "，" + t.info.stage);
            b.addEventListener("mouseenter", () => hover(hs.id, t));
            b.addEventListener("mouseleave", () => hover(null));
            b.addEventListener("focus", () => hover(hs.id, t));
            b.addEventListener("blur", () => hover(null));
            b.addEventListener("click", () => openDetail(t.info.cardId));
            frag.appendChild(b);
        });
        hotLayer.replaceChildren(frag);

        /* 林分视图不显示树对应的文字/字母标签；单词靠悬停提示与点击详情查看 */
        labelLayer.replaceChildren();

        renderCareBar();
        renderPager(model);
        renderMetrics(model);
        infoEl.hidden = true;
        tip.hidden = true;
        stage.classList.remove("wf-dim");
        if (tod === "night") {
            stage.classList.add("wf-night");
        } else {
            stage.classList.remove("wf-night");
        }

        /* 页脚宽度一变（拖窄 dock）可能换行，高度跟着变；园子高度必须按换行后的
           实际 chrome 重算。否则内容会比面板高一截、冒出滚动条把宽度挤窄 → 闪烁。
           宽度已被 gardenWidth() 钉死、不受滚动条影响，所以重排一次就能收敛。 */
        const pass = fitPass || 0;
        if (pass < 2 && root.offsetHeight && gardenSize) {
            const fitH = stageHeight();
            if (fitH && fitH !== gardenSize.height) {
                gardenSize.height = fitH;
                renderStand(pass + 1);
                return;
            }
        }
    };

    const renderPager = (model) => {
        const p = model.paging;
        pagerEl.replaceChildren();
        if (p.pages <= 1) {
            pagerEl.hidden = true;
            return;
        }
        pagerEl.hidden = false;
        const prev = h("button", "wf-btn", "‹");
        prev.type = "button";
        prev.disabled = p.page <= 1;
        prev.title = "上一页";
        prev.addEventListener("click", () => {
            page = Math.max(1, p.page - 1);
            render();
        });
        const next = h("button", "wf-btn", "›");
        next.type = "button";
        next.disabled = p.page >= p.pages;
        next.title = "下一页";
        next.addEventListener("click", () => {
            page = Math.min(p.pages, p.page + 1);
            render();
        });
        pagerEl.appendChild(prev);
        pagerEl.appendChild(h("span", "wf-page", p.page + " / " + p.pages + "（共 " + p.total + " 棵）"));
        pagerEl.appendChild(next);
    };

    const renderMetrics = (model) => {
        const m = model.metrics;
        metricsEl.replaceChildren();
        if (!m) {
            return;
        }
        const items = [
            ["排数", m.rows],
            ["平均冠宽", Math.round(m.crown) + "px"],
            ["同排重叠", Math.round((m.avgOv || 0) * 100) + "%"],
            ["遮挡", Math.round((m.minVis || 0) * 100) + "%"],
        ];
        items.forEach(([k, v]) => {
            const d = h("span", "wf-metric");
            d.appendChild(h("span", "wf-metric-k", k));
            d.appendChild(h("span", "wf-metric-v", v));
            metricsEl.appendChild(d);
        });
        if (!m.legible) {
            /* 两种「不可辨」要分开说：排得太密（该少放几棵），还是树本身还小（幼苗） */
            const auto = model.paging && model.paging.auto;
            metricsEl.appendChild(h("span", "wf-metric wf-metric--warn",
                auto && auto.relaxed ? "树还小（多为幼苗），冠宽未达成树标准" : "树太密，已不可辨"));
        }
    };

    /* ---------- 悬停：高亮这一棵，其余压暗，浮出词形 ---------- */

    /** 距下一阶段还差几次浇水 / 施肥（含掌握度调整后的有效门槛），详情与悬停共用。 */
    const nextStepNeed = (grow) => {
        const g = growth.progressOf(grow, today());
        if (g.mature) {
            return {mature: true, water: 0, fert: 0, short: "已成材",
                text: "已封顶，无需再浇"};
        }
        const water = Math.max(0, g.waterNeed - g.water);
        const fert = Math.max(0, g.fertNeed - g.fert);
        return {
            mature: false,
            water,
            fert,
            short: water > 0 ? ("还需浇水 " + water + " 次")
                : ("浇水已满 · 还需施肥 " + fert + " 次"),
            text: water > 0
                ? ("还需浇水 " + water + " 次，浇满后再施肥 " + fert + " 次")
                : ("浇水已满，还需施肥 " + fert + " 次"),
        };
    };

    /** 浇水已满门槛时点浇水按钮的提示：引导去施肥，并说明不会消耗次数。 */
    const waterFullTip = (grow) => {
        const next = growth.STAGES[growth.clampStage((grow.stage | 0) + 1)];
        const left = Math.max(0, (grow.fertNeed | 0) - (grow.fert | 0));
        const step = left <= 1
            ? "点「施肥」就能长成「" + next + "」"
            : "还需施肥 " + left + " 次才能长成「" + next + "」";
        return "这棵树的水已经浇满啦，再浇水也不会长大 —— " + step
            + (grow.fertBank > 0 ? "" : "；先答对单词填空题攒施肥次数")
            + "（本次不消耗浇水次数）。";
    };

    const hover = (id, t) => {
        canvas.querySelectorAll("g.wf-on").forEach((g) => g.classList.remove("wf-on"));
        if (!id) {
            stage.classList.remove("wf-dim");
            tip.hidden = true;
            return;
        }
        const g = canvas.querySelector('g[data-id="' + id + '"]');
        if (g) {
            g.classList.add("wf-on");
        }
        const card = cardById(t.info.cardId);
        stage.classList.add("wf-dim");
        tip.replaceChildren();
        tip.appendChild(h("span", "wf-tip-word", t.info.word));
        tip.appendChild(h("span", "wf-tip-sub",
            [t.info.stage, t.info.pos, t.info.fam ? ("林分 " + t.info.fam) : ""].filter(Boolean).join(" · ")));
        if (card) {
            tip.appendChild(h("span", "wf-tip-sub wf-tip-need", nextStepNeed(card.grow).short));
            const act = growth.careAction(card.grow, today());
            if (act.kind) {
                tip.appendChild(h("span", "wf-tip-sub wf-tip-care",
                    act.kind === "water" ? ("可浇水 " + act.water + " 次") : ("可施肥 " + act.fert + " 次")));
            }
        }
        tip.hidden = false;
    };

    /* ---------- 渲染：单树详情 ---------- */

    const openDetail = (cardId) => {
        const card = cardById(cardId);
        if (!card) {
            return;
        }
        mode = "detail";
        detailCard = card;
        review = null;
        render();
    };

    /**
     * 把一棵树画进画布。
     *
     * 详情页按**这棵树的实际包围盒**排版，不用 core.viewDetail 的固定画布。
     *
     * 原型的 viewDetail 是给成树设计的：画布恒为 560×600，树固定摆在 y=520（画布底部）、
     * 放大 4.4 倍。可刚种下的幼苗只有二十几个单位高，放大后仍缩在画布最下面那一条；
     * 面板高度有限，.wf-stage 又是 flex 项会被压缩并裁掉溢出部分 —— 结果就是「点进去一片空白」。
     * 所以这里自己量：画布宽取面板实际宽度，缩放让树高不超过上限、冠宽不超画布，
     * 树垂直居中，幼苗和成树都能完整显示。
     */
    const drawTree = (card) => {
        clearFx();
        const tree = core.generateTree(Object.assign(cardToParams(card), {lod: "detail", withSoil: true}));
        const b = tree.bounds;
        const W = Math.max(320, Math.round(stage.clientWidth || 560));
        const PAD_X = 24;
        const PAD_Y = 20;
        const MAX_H = 420;
        const natW = Math.max(1, b.maxX - b.minX);
        const natH = Math.max(1, b.maxY - b.minY);
        const scale = Math.min((W - PAD_X * 2) / natW, MAX_H / natH);
        const H = Math.round(natH * scale + PAD_Y * 2);
        const model = {
            w: W,
            h: H,
            trees: [Object.assign(tree, {
                x: W / 2 - (b.minX + b.maxX) / 2 * scale,
                y: PAD_Y - b.minY * scale,
                scale,
                opacity: 1,
                id: "t0",
                info: {word: card.word, stage: card.stage, cardId: card.id},
            })],
            labels: [],
            hotspots: [],
            single: true,
        };
        const svg = core.buildSVG(model, {merge: false});
        /* 把「地块」（土块 / 投影 / 草石）与「植株」拆成两层：
           浇水 / 施肥动画只让植株动，土块必须钉在地上不跟着晃。
           buildSVG 在 merge:false 下按 tree.prims 顺序一图元一个 path，两边下标一一对应。 */
        const treeG = Array.from(svg.children || []).find((c) => c && c.dataset && c.dataset.id === "t0");
        if (treeG) {
            const still = svgEl("g", {class: "wf-tree-still"});
            const plant = svgEl("g", {class: "wf-tree-plant"});
            still.classList.add("wf-tree-still");
            plant.classList.add("wf-tree-plant");
            const STILL_KINDS = {soil: 1, shadow: 1, grass: 1, stone: 1};
            Array.from(treeG.children || []).forEach((node, i) => {
                const kind = (tree.prims[i] && tree.prims[i].k) || "";
                node.setAttribute("data-kind", kind);
                (STILL_KINDS[kind] ? still : plant).appendChild(node);
            });
            treeG.replaceChildren(still, plant);
        }
        canvas.replaceChildren(svg);
        hotLayer.replaceChildren();
        labelLayer.replaceChildren();
        tip.hidden = true;
        stage.classList.remove("wf-dim");
        /* 页脚保持林分态的 DOM 与高度：stageHeight() 要在返回林分时读 footEl.offsetHeight。
           这里若把分页栏 hidden、指标清空，页脚高度会缩水，返回后 solvePageSize 重算出
           不同的每页树数，页码就变了。改为由 render() 用 CSS 类整体隐藏（保留布局高度）。 */
    };

    /** 浇水状态的人话（不暴露天数 —— 方案 §6.1）。 */
    const waterStateText = (card) => {
        const st = srs.dueState(card, today());
        if (st === "new") {
            return "今天可以浇（还没复习过）";
        }
        if (st === "due") {
            return "今天可以浇";
        }
        if (st === "today") {
            return "今天已经浇过 —— 再练不会让树长高（防刷：同日重复不改变调度）";
        }
        return "还没到浇水的时候 —— 提前复习不会缩短间隔，树不变";
    };

    const renderDetail = () => {
        const card = cardById(detailCard.id) || detailCard;
        detailCard = card;

        drawTree(card);

        infoEl.replaceChildren();
        infoEl.hidden = false;
        const rec = srs.srsOf(card);
        const fc = card.fc || {};
        const grow = growth.progressOf(card.grow, today());
        /* 浇水行只给当前阶段的已浇 / 应浇总数；掌握度已体现在 waterNeed 里，
           今日剩余额度都在下面两个按钮上，不再堆在同一行里。 */
        const waterLine = grow.mature
            ? "已成材，无需再浇"
            : ("浇水 " + grow.water + " / " + grow.waterNeed);
        const fertLine = grow.mature
            ? "已成材，无需再施"
            : (grow.unlocked
                ? "施肥 " + grow.fert + " / " + grow.fertNeed + "（可施 " + grow.fertBank + " 次）"
                : "浇水满 " + grow.waterNeed + " 次后解锁施肥");
        const reviewRow = fcOn()
            ? ["闪卡", fc.reps
                ? ("复习 " + fc.reps + " 次 · 重试 " + fc.lapses + " 次")
                : "还没复习过"]
            : ["复习", rec.reps + rec.lapses > 0
                ? ("答对 " + rec.reps + " 次 · 答错 " + rec.lapses + " 次")
                : "还没复习过"];
        const rows = [
            ["词形", card.word],
            ["词性", card.pos],
            ["阶段", card.stage],
            ["叶量", card.leafTier],
            ["浇水", waterLine],
            ["施肥", fertLine],
            ["距下一阶段", nextStepNeed(card.grow).text, "wf-row--next"],
            ["逾期", card.overdue > 0 ? Math.round(card.overdue * 100) + "%" : "无"],
            ["引用", card.refs + " 次" + (hasFruit(card.stage)
                ? ("（果 " + card.refs + " 颗，已摘 " + (card.pickedIdx || []).length + "）")
                : ("（长成" + FRUIT_FROM_STAGE + "后结果）"))],
            ["词根", card.root || "—"],
            ["语源", card.etym || "—"],
            ["词缀", card.affix || "—"],
            reviewRow,
        ];
        if (!fcOn()) {
            /* legacy 仍要告诉用户「今天能不能浇」，那套调度提示原样保留。 */
            rows.push(["复习状态", waterStateText(card)]);
        }
        rows.forEach(([k, v, cls]) => {
            const r = h("div", "wf-row" + (cls ? " " + cls : ""));
            r.appendChild(h("span", "wf-row-k", k));
            r.appendChild(h("span", "wf-row-v", v));
            infoEl.appendChild(r);
        });

        /* 解析出来的原文：种下之后才看得到（示例词表没有 text） */
        const t = card.text || {};
        const textRows = [];
        if (t.ipa) {
            textRows.push(["音标", t.ipa]);
        }
        if (t.sense && t.sense.length) {
            textRows.push(["释义", t.sense.join("；")]);
        }
        if (t.memo) {
            textRows.push(["记忆", t.memo]);
        }
        if (t.collocation && t.collocation.length) {
            textRows.push(["搭配", t.collocation.slice(0, 4).join("；")]);
        }
        if (card.extra && card.extra.length) {
            textRows.push(["未识别", card.extra.map((e) => e.title).join("、")]);
        }
        textRows.forEach(([k, v]) => {
            const r = h("div", "wf-row wf-row--text");
            r.appendChild(h("span", "wf-row-k", k));
            r.appendChild(h("span", "wf-row-v", v));
            infoEl.appendChild(r);
        });

        const actions = h("div", "wf-actions");
        const back = h("button", "wf-btn", "返回林分");
        back.type = "button";
        back.addEventListener("click", () => {
            mode = "stand";
            detailCard = null;
            review = null;
            render();
        });
        actions.appendChild(back);

        const own = cards().source === "garden";
        let reinforceHint = null;
        if (fcOn()) {
            /* 两条浇水路：① 答题浇水（词林出题，答对立刻浇，每天 3 次）；
               ② 次数浇水（消耗闪卡攒的次数，无上限）。
               闪卡评分只送浇水次数；施肥次数由填空题答对获得，每棵树每天最多 3 次。 */

            /* ---- 按钮一：答题浇水 ---- */
            const canQuiz = own && !grow.mature && grow.quizLeft > 0 && !!flashcard;
            const quizBtn = h("button", "wf-btn wf-btn--primary", grow.mature ? "已成材"
                : ("答题浇水（今日还可 " + grow.quizLeft + " 次）"));
            quizBtn.type = "button";
            quizBtn.disabled = !canQuiz;
            quizBtn.title = !own
                ? "示例词表没有对应闪卡 —— 先种下自己的词"
                : (grow.mature ? "这棵树已经成材，不用再浇"
                    : (grow.unlocked ? waterFullTip(grow)
                        : (grow.quizLeft <= 0 ? "今天答题浇水已浇满 3 次，明天再来"
                            : "用词林出的认识/回忆题复习，答对立刻给这棵树浇水；每天最多浇对 3 次，答错不占名额")));
            quizBtn.addEventListener("click", () => {
                if (grow.unlocked) {
                    showMessage(waterFullTip(grow), 6000, "info");
                    return;
                }
                startReview(card, "water");
            });
            actions.appendChild(quizBtn);

            /* ---- 按钮二：次数浇水 ----
               次数来自每一次闪卡评分（含 again/hard），没有上限；攒了几次就能连浇几次。
               没次数时这个按钮变成「去复习这张卡」的入口（钉卡，见 sync.reviewCard）。 */
            const canWater = own && !grow.mature && grow.canWater > 0 && !!flashcard;
            const noBank = own && !grow.mature && grow.bank <= 0
                && !!flashcard && typeof flashcard.reviewCard === "function";
            const waterLabel = grow.mature ? "已成材"
                : (grow.bank > 0 ? "次数浇水（可浇 " + grow.canWater + " 次）"
                    : "没水了 · 复习这张卡（送浇水次数）");
            const water = h("button", "wf-btn", waterLabel);
            water.type = "button";
            water.disabled = !(canWater || noBank);
            water.title = !own
                ? "示例词表没有对应闪卡 —— 先种下自己的词"
                : (grow.mature
                    ? "这棵树已经成材，不用再浇"
                    : (grow.unlocked
                        ? waterFullTip(grow)
                        : (grow.bank > 0
                            ? "消耗一次浇水次数给这棵树浇水；次数在思源闪卡每次复习后获得，没有上限"
                            : "没有可浇水次数 —— 点这里打开思源闪卡强化复习，只复习这一张卡；"
                              + "每次评分送 1 次浇水次数（无上限）；施肥次数请答单词填空题获得")));
            /* 钉卡入口：打开原生复习并把这棵树对应的卡顶到第一位；失败时按原因给提示。 */
            const reviewThisCard = () => {
                if (!flashcard || typeof flashcard.reviewCard !== "function") {
                    showMessage("请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习", 6000, "info");
                    return;
                }
                Promise.resolve(flashcard.reviewCard(card.id)).then((r) => {
                    if (r && r.ok) {
                        return;
                    }
                    /* 强化会话仍按卡片状态过滤：这张卡被暂停/埋藏/搁置时会开出空会话，
                       sync 预检后在这里给出可操作的提示，而不是让用户对着空页面发懵。 */
                    const tips = {
                        off: "还没接入闪卡",
                        nocard: "这张词卡还没做成闪卡 —— 稍等自动制卡后再试",
                        deck: "还没建好词林卡包",
                        noopen: "请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习",
                        /* 卡还在，只是被闪卡状态挡住 —— 告诉用户去哪里恢复。 */
                        inactive: "这张卡目前在闪卡里处于暂停 / 埋藏 / 搁置状态，复习取不到它。"
                            + "请到闪卡管理里恢复这张卡（取消暂停 / 埋藏 / 搁置）后再点本按钮；"
                            + "或点顶部的「复习全部闪卡」用其它卡攒浇水次数。",
                        /* 卡在闪卡里取不到（稍后编辑 / 冲突 / 未生成）—— 同样说清楚。 */
                        none: "这张卡当前无法进入复习（可能被标为稍后编辑、有冲突或还没生成好）。"
                            + "请到闪卡管理里检查这张卡；或点顶部的「复习全部闪卡」用其它卡攒浇水次数。",
                    };
                    const tip = !r ? "打开闪卡复习失败"
                        : (tips[r.reason] || r.message || "打开闪卡复习失败");
                    showMessage(tip, 8000, "info");
                }).catch((e) => showMessage("打开闪卡复习失败：" + e.message, 6000, "error"));
            };
            water.addEventListener("click", () => {
                /* 水满时也要能进强化复习攒浇水次数（为下一阶段预备）；
                   若有余额则走 useWater，sync 的 water-full 守卫会拦住不扣次数。 */
                if (!canWater && noBank) {
                    reviewThisCard();
                    return;
                }
                /* sync 先播水壶动画，落点后再重绘；升级播报也跟着重绘一起出现。 */
                const r = flashcard && flashcard.useWater(card.id, {
                    onLeveled: () => showMessage(
                        "这棵树长成了「" + growth.stageName(r && r.card && r.card.grow) + "」！", 4000, "info"),
                });
                if (!r || !r.counted) {
                    const tip = r && r.reason === "mature" ? "这棵树已经成材"
                        : (r && r.reason === "water-full" ? waterFullTip(grow)
                            : "没有可浇水次数，先去闪卡复习攒次数");
                    showMessage(tip, 5000, "info");
                    return;
                }
            });
            actions.appendChild(water);

            /* 整包复习入口统一放在顶部头部（「复习全部闪卡」），详情里只留针对这棵树的复习。 */

            /* ---- 按钮三：答单词填空题攒施肥次数 ----
               每棵树每天最多答对 3 次，答错不攒也不占名额；库存无上限，攒够后点「施肥」生效。 */
            const canQuizFert = own && !grow.mature && grow.fertLeft > 0 && !!flashcard;
            const fertQuizBtn = h("button", "wf-btn", grow.mature ? "已成材"
                : ("填空题 · 攒施肥次数（今日还可 " + grow.fertLeft + " 次）"));
            fertQuizBtn.type = "button";
            fertQuizBtn.disabled = !canQuizFert;
            fertQuizBtn.title = !own
                ? "示例词表没有对应闪卡 —— 先种下自己的词"
                : (grow.mature
                    ? "这棵树已经成材，不用再施肥"
                    : (grow.fertLeft <= 0
                        ? "今天这棵树的填空题已经攒满 " + growth.QUIZ_FERT_MAX + " 次施肥次数了，明天再来"
                        : "答对单词填空题攒 1 次施肥次数，每棵树每天最多攒 " + growth.QUIZ_FERT_MAX
                          + " 次；攒够后点「施肥」给这棵树用，答错不占名额"));
            fertQuizBtn.addEventListener("click", () => startReview(card, "fert"));
            actions.appendChild(fertQuizBtn);

            /* 施肥 = 消耗填空题攒的施肥次数；浇水进度未满则先提示浇水，次数用完提示去答填空题。 */
            const canFert = own && !grow.mature && grow.unlocked && grow.fertBank > 0 && !!flashcard;
            const fert = h("button", "wf-btn", grow.mature ? "已施肥满"
                : ("施肥（可施 " + grow.fertBank + " 次）"));
            fert.type = "button";
            fert.disabled = !canFert;
            fert.title = !own
                ? "示例词表不能施肥 —— 先种下自己的词"
                : (grow.mature
                    ? "这棵树已经成材"
                    : (!grow.unlocked
                        ? "先把这棵树浇满 " + grow.waterNeed + " 次水，才解锁施肥"
                        : (grow.fertBank > 0
                            ? "消耗一次施肥次数给这棵树施肥；次数由答对单词填空题获得，库存没有上限"
                            : "没有施肥次数了 —— 答对单词填空题攒次数，每棵树每天最多攒 "
                              + growth.QUIZ_FERT_MAX + " 次")));
            fert.addEventListener("click", () => {
                if (!grow.unlocked) {
                    showMessage("先把这棵树浇满 " + grow.waterNeed + " 次水，才能施肥", 5000, "info");
                    return;
                }
                const r = flashcard && flashcard.useFert(card.id, {
                    onLeveled: () => showMessage(
                        "这棵树长成了「" + growth.stageName(r && r.card && r.card.grow) + "」！", 4000, "info"),
                });
                if (!r || !r.counted) {
                    const tip = r && r.reason === "empty" ? "没有施肥次数了，答对单词填空题攒次数"
                        : (r && r.reason === "need-water" ? "先把这棵树浇满水才能施肥" : "这棵树已经成材");
                    showMessage(tip, 5000, "info");
                    return;
                }
            });
            actions.appendChild(fert);
            if (noBank) {
                /* 强化复习的回报直接写在界面上，不用悬停才能看到。 */
                reinforceHint = h("div", "wf-actions-note",
                    "强化复习这张卡：每次评分送 1 次浇水次数（无上限）；施肥次数请答单词填空题获得");
            }
        } else {
            /* 浇水 = 复习（legacy）。示例词表不是用户的词，不让浇。 */
            const st = srs.dueState(card, today());
            const water = h("button", "wf-btn wf-btn--primary", st === "new" || st === "due" ? "浇水" : "再练一次");
            water.type = "button";
            water.disabled = !own;
            water.title = own ? "浇水就是复习：先答题，答对才让树变化" : "示例词表不能浇水 —— 先种下自己的词";
            water.addEventListener("click", () => startReview(card, "water"));
            actions.appendChild(water);

            /* 施肥 = 填空复习（单词挖空，把空填好）。与浇水共用防刷规则，题型不同。 */
            const fert = h("button", "wf-btn", st === "new" || st === "due" ? "施肥" : "再填一次");
            fert.type = "button";
            fert.disabled = !own;
            fert.title = own ? "施肥就是拼写复习：把单词里挖掉的一段填上" : "示例词表不能施肥 —— 先种下自己的词";
            fert.addEventListener("click", () => startReview(card, "fert"));
            actions.appendChild(fert);
        }

        if (DOC_ID_RE.test(card.id)) {
            const open = h("button", "wf-btn", "打开词卡文档");
            open.type = "button";
            open.addEventListener("click", () => {
                openTab({app, doc: {id: card.id}});
            });
            actions.appendChild(open);
        }
        infoEl.appendChild(actions);
        if (reinforceHint) {
            infoEl.appendChild(reinforceHint);
        }
    };

    /* ---------- 浇水复习 ---------- */

    /**
     * 出题。**提交答案之前不碰 store** —— 题只是摆在面板上。
     * 出不了题（没有释义栏 / 园里没有别的词当干扰项）就明说，不编题。
     */
    const startReview = (card, kind) => {
        kind = kind === "fert" ? "fert" : "water";
        const quiz = kind === "fert"
            ? srs.buildFillQuiz(card, store.data.cards || {}, today())
            : srs.buildQuiz(card, store.data.cards || {}, today());
        if (!quiz.ok) {
            showMessage(quiz.reason === "noSense"
                ? "这张卡没有解释栏，出不了题 —— 先去笔记里补上释义"
                : quiz.reason === "noDistractor"
                    ? "园里没有别的词可以当干扰项，先多种几棵再来"
                    : "这张卡挖不出唯一的空，暂时出不了填空题", 5000, "error");
            return;
        }
        review = {cardId: card.id, kind, quiz, revealed: false, picked: null, result: null, input: ""};
        mode = "review";
        render();
    };

    /** 提交答案：闪卡模式下浇水走 quizWater、填空题走 quizFert；legacy 才用 srs.applyReview()。 */
    const submitReview = async (rating) => {
        if (!review || review.result) {
            return;
        }
        const card = cardById(review.cardId);
        if (!card) {
            review = null;
            mode = "stand";
            render();
            return;
        }
        const right = rating >= srs.RATE.HAZY;
        if (fcOn() && flashcard) {
            const isFert = review.kind === "fert";
            /* 答题浇水：答对立刻 water +1（每天最多 3 次）；填空题：答对攒 1 次施肥次数（每天最多 3 次）。
               两条路答错都只 touch 停枯、不占名额。 */
            const r = (isFert
                ? flashcard.quizFert(card.id, right)
                : flashcard.quizWater(card.id, right, {quiet: true})) || {};
            const prog = growth.progressOf(r.card && r.card.grow, today());
            review.result = {
                effective: !!r.counted,
                counted: !!r.counted,
                card: r.card,
                reason: r.reason || (right ? "ok" : "wrong"),
                effects: {
                    rating,
                    kind: review.kind,
                    grow: !isFert,
                    leveled: !!r.leveled,
                    waterNeed: prog.waterNeed,
                    fertNeed: prog.fertNeed,
                    fertLeft: prog.fertLeft,
                },
            };
            review.picked = rating;
            render();
            if (mode === "review" && right && !isFert) {
                playFx("water", null, {grow: true});
            }
            return;
        }
        /* legacy：保留原来的自出题复习，srs 那一套照旧。 */
        const out = srs.applyReview(card, rating, today());
        if (out.effective) {
            store.data.cards[card.id] = out.card;
            store.data.ledger = store.data.ledger || {water: 0, fert: 0, fruits: []};
            const key = review.kind === "fert" ? "fert" : "water";
            store.data.ledger[key] = (store.data.ledger[key] | 0) + 1;
            try {
                await store.save();
            } catch (e) {
                showMessage("保存失败：" + e.message, 6000, "error");
            }
        }
        review.result = out;
        review.picked = rating;
        render();
        if (mode === "review") {
            playFx(review && review.kind, out);
        }
    };

    const renderReview = () => {
        const card = cardById(review.cardId);
        if (!card) {
            review = null;
            mode = "stand";
            renderStand();
            return;
        }
        /* 树上不显示词形；回忆题翻面前也不显示 —— 面板上的词形一律不画 */
        drawTree(card);

        const q = review.quiz;
        infoEl.replaceChildren();
        infoEl.hidden = false;

        const isFert = review.kind === "fert";
        const box = h("div", "wf-quiz");
        box.appendChild(h("div", "wf-quiz-title", (isFert ? "攒施肥次数 · " : "浇水 · ") + q.type));
        box.appendChild(h("div", "wf-quiz-note", fcOn()
            ? (isFert
                ? "答对填空题攒 1 次施肥次数，每棵树每天最多 " + growth.QUIZ_FERT_MAX
                  + " 次；答错不攒、也不占名额。攒够后点「施肥」给这棵树用。"
                : "答对立刻给这棵树浇水，每天最多浇对 3 次；答错不浇、也不占名额。")
            : "答对才让树变化。"));

        if (review.result) {
            const out = review.result;
            const eff = out.effects;
            box.appendChild(h("div", "wf-quiz-prompt", isFert ? q.prompt : (q.type === "认识" ? q.word : q.prompt)));
            if (isFert) {
                box.appendChild(h("div", "wf-quiz-answer", "填：" + q.answer + " → " + q.word));
            } else if (q.type === "认识") {
                box.appendChild(h("div", "wf-quiz-answer", "释义：" + q.answer));
            } else {
                box.appendChild(h("div", "wf-quiz-answer", "词形：" + q.word + (q.ipa ? "  " + q.ipa : "")));
            }
            const right = review.picked >= srs.RATE.HAZY;
            box.appendChild(h("div", "wf-quiz-result" + (right ? " wf-quiz-result--ok" : " wf-quiz-result--bad"),
                resultText(out, isFert)));
            const actions = h("div", "wf-actions");
            const again = h("button", "wf-btn wf-btn--primary", "看看这棵树");
            again.type = "button";
            again.addEventListener("click", () => {
                const id = review.cardId;
                review = null;
                mode = "detail";
                detailCard = cardById(id);
                render();
            });
            actions.appendChild(again);
            const toStand = h("button", "wf-btn", "返回林分");
            toStand.type = "button";
            toStand.addEventListener("click", () => {
                review = null;
                mode = "stand";
                detailCard = null;
                render();
            });
            actions.appendChild(toStand);
            box.appendChild(actions);
            infoEl.appendChild(box);
            return;
        }

        if (isFert) {
            /* 填空：词形挖掉一段，填回去。提示给词性与释义，音标作为辅助。 */
            box.appendChild(h("div", "wf-quiz-word wf-quiz-mask", q.prompt));
            if (q.pos) {
                box.appendChild(h("div", "wf-quiz-sub", q.pos));
            }
            if (q.hint) {
                const hint = q.hint.length > 90 ? q.hint.slice(0, 89) + "…" : q.hint;
                box.appendChild(h("div", "wf-quiz-sub", hint));
            }
            if (q.ipa) {
                box.appendChild(h("div", "wf-quiz-sub", q.ipa));
            }
            const input = h("input", "wf-fill-input");
            input.type = "text";
            input.placeholder = "填入挖掉的 " + q.blanks + " 个字母";
            input.autocomplete = "off";
            input.spellcheck = false;
            input.value = review.input || "";
            input.addEventListener("input", () => {
                review.input = input.value;
            });
            const go = () => {
                const inputEl = box.querySelector(".wf-fill-input");
                const val = inputEl ? inputEl.value : (review.input || "");
                const right = srs.checkFill(q, val);
                submitReview(right ? srs.RATE.GOOD : srs.RATE.LOST);
            };
            input.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    go();
                }
            });
            box.appendChild(input);
            const bar = h("div", "wf-actions");
            const ok = h("button", "wf-btn wf-btn--primary", "提交");
            ok.type = "button";
            ok.addEventListener("click", go);
            bar.appendChild(ok);
            box.appendChild(bar);
        } else if (q.type === "认识") {
            box.appendChild(h("div", "wf-quiz-word", q.word));
            if (q.pos) {
                box.appendChild(h("div", "wf-quiz-sub", q.pos));
            }
            const list = h("div", "wf-quiz-options");
            q.options.forEach((opt) => {
                const b = h("button", "wf-quiz-opt", opt.text);
                b.type = "button";
                b.addEventListener("click", () => submitReview(opt.correct ? srs.RATE.GOOD : srs.RATE.LOST));
                list.appendChild(b);
            });
            box.appendChild(list);
        } else {
            box.appendChild(h("div", "wf-quiz-prompt", q.prompt));
            if (q.pos) {
                box.appendChild(h("div", "wf-quiz-sub", q.pos));
            }
            if (!review.revealed) {
                const flip = h("button", "wf-btn wf-btn--primary", "翻面");
                flip.type = "button";
                flip.addEventListener("click", () => {
                    review.revealed = true;
                    render();
                });
                const bar = h("div", "wf-actions");
                bar.appendChild(flip);
                box.appendChild(bar);
            } else {
                box.appendChild(h("div", "wf-quiz-word", q.word));
                if (q.ipa) {
                    box.appendChild(h("div", "wf-quiz-sub", q.ipa));
                }
                const bar = h("div", "wf-actions");
                [[srs.RATE.GOOD, "记得"], [srs.RATE.HAZY, "模糊"], [srs.RATE.LOST, "忘了"]].forEach(([rate, label]) => {
                    const b = h("button", "wf-btn", label);
                    b.type = "button";
                    b.addEventListener("click", () => submitReview(rate));
                    bar.appendChild(b);
                });
                box.appendChild(bar);
            }
        }

        const quit = h("div", "wf-actions");
        const cancel = h("button", "wf-btn", isFert ? "不填了" : "不浇了");
        cancel.type = "button";
        cancel.addEventListener("click", () => {
            const id = review.cardId;
            review = null;
            mode = "detail";
            detailCard = cardById(id);
            render();
        });
        quit.appendChild(cancel);
        box.appendChild(quit);

        infoEl.appendChild(box);
    };

    /** 结算结果的人话。闪卡模式讲双轨进度，legacy 讲阶段 / 叶量。 */
    const resultText = (out, isFert) => {
        if (fcOn()) {
            const e = out.effects || {};
            if (e.leveled) {
                return "浇水与施肥都攒够了 —— 这棵树长成了「" + (out.card ? out.card.stage : "下一阶段") + "」！";
            }
            if (isFert) {
                if (out.reason === "today") {
                    return "今天这棵树已经攒满 " + growth.QUIZ_FERT_MAX
                        + " 次施肥次数了，明天再来 —— 已攒的施肥次数还可以继续用。";
                }
                if (out.reason === "mature") {
                    return "这棵树已经成材，不需要再攒施肥次数了。";
                }
                if (!out.counted) {
                    return "这次没填对，不攒施肥次数、也不占今天的 "
                        + growth.QUIZ_FERT_MAX + " 次名额 —— 再想想。";
                }
                return "答对了 —— 攒了 1 次施肥次数（今日还可 " + e.fertLeft
                    + " 次），点「施肥」给这棵树用。";
            }
            if (!out.counted) {
                return out.reason === "water-full"
                    ? "这棵树的水已经浇满啦，不消耗浇水次数 —— 点「施肥」才能长成下一阶段。"
                    : (out.reason === "today"
                        ? "今天的答题浇水已经浇满 3 次了，明天再来 —— 还可以用闪卡攒的次数继续浇。"
                        : "这次没答对，不浇水、也不占今天的 3 次名额 —— 再想想。");
            }
            return "答对了 —— 浇水 +1，攒够水就能解锁施肥。";
        }
        if (!out.effective) {
            return out.reason === "today"
                ? (isFert ? "今天已经施过肥了" : "今天已经浇过这棵树了")
                    + " —— 再练不会让它长高（同日重复复习不改变调度）。"
                : "还没到复习的时候 —— 提前复习不会缩短间隔，树不变。";
        }
        const e = out.effects;
        if (e.rating < srs.RATE.HAZY) {
            return "没记住 —— 掉了几片叶（" + e.leafFrom + " → " + e.leafTo + "），明天再来。";
        }
        if (e.direction === "up") {
            return "答对了 —— 这棵树长了一点（" + e.stageFrom + " → " + e.stageTo
                + "，叶量 " + e.leafFrom + " → " + e.leafTo + "）。";
        }
        return "答对了 —— 记下了，间隔拉长后下次再浇（阶段 " + e.stageFrom + "，叶量 " + e.leafFrom + "）。";
    };

    /* ---------- 总渲染 ---------- */

    const render = () => {
        if (!root) {
            return;
        }
        renderStatus();
        const isPreview = mode === "preview" && pending;
        const quietFoot = mode === "detail" || mode === "review";
        const hideFoot = !!isPreview || quietFoot;
        previewEl.hidden = !isPreview;
        stage.hidden = !!isPreview;
        footEl.hidden = hideFoot;
        /* 详情/复习态页脚直接脱离布局（display:none），不再用 visibility 占位 ——
           占位会在信息卡下方留一截看不见的空白。页脚内部 DOM（分页/指标/筛选）保持不动，
           返回林分前这里已同步把 hidden 置回 false，stageHeight() 读到的 footEl.offsetHeight
           与进详情前完全一致，分页高度不会变。wf-detail 类让信息卡撑满剩余高度。 */
        if (hideFoot) {
            root.classList.add("wf-detail");
        } else {
            root.classList.remove("wf-detail");
        }
        if (isPreview) {
            infoEl.hidden = true;
            renderPreview();
            return;
        }
        if (mode === "review" && review) {
            renderReview();
            return;
        }
        if (mode === "detail" && detailCard) {
            renderDetail();
        } else {
            mode = "stand";
            renderStand();
        }
    };

    /* ---------- 扫描预览 → 确认种下 ---------- */

    /**
     * 扫一遍园目录，把解析结果停在 pending 里给用户看。
     * 这一步**不写 store** —— 预览页上点「确认种下」才写。
     */
    const scan = async () => {
        const g = store.data.garden;
        if (!g) {
            showMessage("先选择园目录", 3000, "error");
            return;
        }
        if (scanning) {
            return;
        }
        scanning = true;
        renderStatus();
        try {
            const result = await scanGarden(g.notebook, g.path);
            pending = {
                garden: g,
                result,
                merged: mergeCards(store.data.cards, result.cards),
                at: Date.now(),
            };
            newHint = null;
            mode = "preview";
            detailCard = null;
            review = null;
        } catch (e) {
            console.error("[word-forest] 扫描失败：", e);
            showMessage("扫描失败：" + e.message, 6000, "error");
        } finally {
            scanning = false;
        }
        render();
    };

    /** 用户点头：把预览里的结果写进插件状态并落盘。 */
    const confirmPlant = async () => {
        if (!pending) {
            return;
        }
        const {garden, result, merged} = pending;
        const n = Object.keys(merged.cards).length;
        store.data.cards = merged.cards;
        store.data.garden = Object.assign({}, garden, {
            plantedAt: new Date().toISOString(),
            plantedCount: n,
            lastStats: result.stats,
        });
        try {
            await store.save();
        } catch (e) {
            showMessage("保存失败：" + e.message, 6000, "error");
            return;
        }
        pending = null;
        newHint = null;
        review = null;
        mode = "stand";
        page = 1;
        detailCard = null;
        render();
        showMessage("新种下 " + merged.added.length + " 棵（园内共 " + n + " 棵"
            + " · 形态有变 " + merged.updated.length + " · 园里已删（树已移除）" + merged.removed.length + "）", 5000, "info");

        /* 接入闪卡是必选项：种下后立刻把新词卡做成思源闪卡，不等用户点按钮。 */
        if (flashcard && merged.added.length) {
            flashcard.ensureBound().catch((e) => {
                showMessage("自动制卡失败：" + e.message + "（下次启动会自动重试，点「复习这张卡」也会补制）", 6000, "error");
            });
        }
    };

    const cancelPreview = () => {
        pending = null;
        newHint = null;
        review = null;
        mode = "stand";
        render();
    };

    /**
     * 监听到新增 / 修改 / 删除：
     *   · 删除是确定信号（watch 已按已种下的 ID 过滤）→ 立刻删树并落盘，不等确认；
     *   · 新增 / 修改 → 后台重扫，真有形态变化才停在 pending 里提示确认。
     */
    const onGardenChange = async (events) => {
        if (!root || !events || !events.length) {
            return;
        }

        /* 1) 删除：词卡没了，树也没了。不依赖重扫、不弹确认，直接删并保存。 */
        const deleteIds = new Set();
        events.forEach((e) => {
            if (!e || e.kind !== "delete") {
                return;
            }
            (e.ids || (e.id ? [e.id] : [])).forEach((id) => deleteIds.add(String(id)));
        });
        const gone = [];
        deleteIds.forEach((id) => {
            if (store.data.cards[id]) {
                delete store.data.cards[id];
                gone.push(id);
            }
        });
        if (gone.length) {
            let saved = true;
            try {
                await store.save();
            } catch (e) {
                saved = false;
                showMessage("保存失败：" + e.message, 6000, "error");
            }
            /* 预览 / 详情 / 复习里还留着被删的树，一并清掉，免得确认时复活或点开空卡。 */
            if (pending && pending.merged && pending.merged.cards) {
                gone.forEach((id) => {
                    delete pending.merged.cards[id];
                });
            }
            if (detailCard && deleteIds.has(detailCard.id)) {
                detailCard = null;
                mode = "stand";
            }
            if (review && deleteIds.has(review.cardId)) {
                review = null;
                mode = "stand";
            }
            render();
            if (saved) {
                showMessage("词林：" + gone.length + " 张词卡已删除，对应的树一并移除", 4000, "info");
            }
        }

        /* 2) 新增 / 修改：照旧后台重扫 → 预览 → 点「确认种下」才写 store。 */
        const g = store.data.garden;
        /* 已有待确认结果（可能是用户自己扫出来的）就不覆盖；正在看预览更不打扰。 */
        if (!g || autoScanning || pending || mode === "preview") {
            return;
        }
        const rest = events.filter((e) => e && e.kind !== "delete");
        if (!rest.length) {
            return;
        }
        autoScanning = true;
        try {
            const result = await scanGarden(g.notebook, g.path);
            const merged = mergeCards(store.data.cards, result.cards);
            const ids = new Set();
            rest.forEach((e) => {
                (e.ids || (e.id ? [e.id] : [])).forEach((id) => ids.add(String(id)));
            });
            const hasCreate = rest.some((e) => e && e.kind === "create");
            /* 首次扫描时 merged.added 是整片园 —— 提示里只报这次事件新建的那几张。 */
            const added = ids.size ? merged.added.filter((id) => ids.has(id)) : merged.added;
            const changed = added.concat(merged.updated);
            if (!changed.length) {
                return;     // 分组 / 空文档，或只是没改到形态
            }
            const onlyNew = hasCreate && !merged.updated.length && changed.length === added.length;
            pending = {garden: g, result, merged, at: Date.now()};
            newHint = {
                count: changed.length,
                words: changed.map((id) => merged.cards[id] && merged.cards[id].word).filter(Boolean),
                label: onlyNew ? "新单词" : "词卡变化",
                unit: onlyNew ? "棵" : "处",
            };
            renderStatus();
            showMessage("词林：发现 " + changed.length + (onlyNew ? " 棵新树" : " 处词卡变化")
                + "，点侧栏提示查看并种下", 6000, "info");
        } catch (e) {
            console.error("[word-forest] 词卡变化后台重扫失败：", e);
        } finally {
            autoScanning = false;
        }
    };

    const renderPreview = () => {
        const {garden, result, merged} = pending;
        const stats = result.stats || {};
        /* 预览与按钮都只算「待种下」的新卡，已种下的树不重复计入。
           诊断组（引用 / 漂移 / 缺栏）仍展示整园解析情况，那是解析器体检，不是种树清单。 */
        const toPlant = merged.added.length;
        const freshStats = pendingStats(result.cards, merged.added);
        previewEl.replaceChildren();
        previewEl.appendChild(h("div", "wf-preview-title", "扫描结果预览 · " + garden.name));
        previewEl.appendChild(h("div", "wf-preview-note", "确认之前不会写入任何数据。"));

        const gridOf = (rows) => {
            const grid = h("div", "wf-preview-grid");
            rows.forEach(([k, v]) => {
                const cell = h("div", "wf-preview-cell");
                cell.appendChild(h("span", "wf-preview-k", k));
                cell.appendChild(h("span", "wf-preview-v", String(v)));
                grid.appendChild(cell);
            });
            return grid;
        };

        const groups = previewGroups(stats);
        /* 第一组换成「待种下」口径：只数这次要点确认才新增的卡。
           后面的诊断组（跳过 / 引用 / 漂移 / 缺栏）仍用全园 stats —— 那是解析器体检表。 */
        groups[0] = {
            key: "cards",
            title: "待种下的新词卡",
            rows: [
                ["文档", freshStats.docs],
                ["词卡", freshStats.cards],
                ["单词", freshStats.words],
                ["短语", freshStats.phrases],
                ["专有名词", freshStats.properNouns],
            ],
            note: "只统计这次要点确认才新增的卡；已种下的 " + Object.keys(store.data.cards || {}).length + " 棵树不计入。",
        };
        groups.forEach((g) => {
            const box = h("div", "wf-preview-group");
            box.appendChild(h("div", "wf-preview-gtitle", g.title));
            box.appendChild(gridOf(g.rows));
            if (g.note) {
                box.appendChild(h("div", "wf-preview-note", g.note));
            }
            previewEl.appendChild(box);
        });

        /* 与已种下的卡合并的预演 —— 重扫不该丢复习进度 */
        const have = Object.keys(store.data.cards || {}).length;
        if (have) {
            const box = h("div", "wf-preview-group");
            box.appendChild(h("div", "wf-preview-gtitle", "与已种下的 " + have + " 棵合并"));
            box.appendChild(gridOf([
                ["新增", merged.added.length],
                ["形态有变", merged.updated.length],
                ["原样保留", merged.kept.length],
                ["园里已删（树将移除）", merged.removed.length],
            ]));
            box.appendChild(h("div", "wf-preview-note",
                "复习进度（阶段 / 叶量 / 逾期 / 已摘果）保留，只更新形态参数；园里删掉的文档，其树会一并移除。"));
            previewEl.appendChild(box);
        }

        /* 抽样只看这次要新种的卡 —— 已种下的树不该混进来。 */
        const newCards = {};
        merged.added.forEach((id) => {
            if (result.cards[id]) {
                newCards[id] = result.cards[id];
            }
        });
        const sample = sampleOf(newCards, 6);
        if (sample.length) {
            const box = h("div", "wf-preview-group");
            box.appendChild(h("div", "wf-preview-gtitle", "新词抽样：看看认得对不对"));
            sample.forEach((s) => {
                const row = h("div", "wf-preview-sample");
                row.appendChild(h("span", "wf-preview-word", s.word));
                row.appendChild(h("span", "wf-preview-pos", s.pos));
                row.appendChild(h("span", "wf-preview-sense", [s.ipa, s.sense].filter(Boolean).join("  ")));
                box.appendChild(row);
            });
            previewEl.appendChild(box);
        }

        const actions = h("div", "wf-actions");
        /* 主数字只报未播种的新卡。没有新卡但形态有变 / 有删卡时仍要能确认（否则变更落不了盘），
           这时文案写明「只更新 / 移除、不新种」，按钮文案仍以「确认种下 0 棵」开头保持可预期。 */
        const changes = merged.updated.length + merged.removed.length;
        let okLabel;
        if (toPlant > 0) {
            okLabel = "确认种下 " + toPlant + " 棵";
        } else if (changes > 0) {
            okLabel = "确认种下 0 棵（只更新 / 移除 " + changes + " 处）";
        } else {
            okLabel = "没有新词可种";
        }
        const ok = h("button", "wf-btn wf-btn--primary", okLabel);
        ok.type = "button";
        ok.disabled = toPlant <= 0 && changes <= 0;
        ok.addEventListener("click", confirmPlant);
        const cancel = h("button", "wf-btn", "取消");
        cancel.type = "button";
        cancel.addEventListener("click", cancelPreview);
        actions.appendChild(ok);
        actions.appendChild(cancel);
        previewEl.appendChild(actions);
    };

    /* ---------- 选园目录 ---------- */

    const openPicker = async () => {
        let notebooks = [];
        try {
            const d = await api.lsNotebooks();
            notebooks = ((d && d.notebooks) || []).filter((n) => !n.closed);
        } catch (e) {
            showMessage("读取笔记本失败：" + e.message, 6000, "error");
            return;
        }
        if (!notebooks.length) {
            showMessage("没有可用的笔记本", 4000, "error");
            return;
        }

        const dialog = new Dialog({
            title: "选择园目录（词卡所在的目录）",
            content: '<div class="wf-picker" data-role="picker"></div>',
            width: "560px",
            height: "480px",
        });
        const box = dialog.element.querySelector('[data-role="picker"]');
        const side = h("div", "wf-picker-side");
        const main = h("div", "wf-picker-main");
        box.appendChild(side);
        box.appendChild(main);

        let notebook = notebooks[0];
        let path = "/";
        let trail = [];

        const choose = async () => {
            const name = trail.length ? trail[trail.length - 1].name : notebook.name;
            store.data.garden = {
                notebook: notebook.id,
                notebookName: notebook.name,
                path,
                name,
            };
            try {
                await store.save();
            } catch (e) {
                showMessage("保存失败：" + e.message, 6000, "error");
                return;
            }
            dialog.destroy();
            pending = null;
            newHint = null;
            page = 1;
            mode = "stand";
            render();
            showMessage("已选园目录：" + name + " —— 点「扫描预览」看解析结果，确认后种下", 4000, "info");
        };

        const drawMain = async () => {
            main.replaceChildren();
            main.appendChild(h("div", "wf-picker-path",
                notebook.name + (trail.length ? " / " + trail.map((t) => t.name).join(" / ") : "")));
            const bar = h("div", "wf-actions");
            const here = h("button", "wf-btn wf-btn--primary", "就选这里");
            here.type = "button";
            here.addEventListener("click", choose);
            bar.appendChild(here);
            if (trail.length) {
                const up = h("button", "wf-btn", "上一级");
                up.type = "button";
                up.addEventListener("click", () => {
                    trail.pop();
                    path = trail.length ? trail[trail.length - 1].path : "/";
                    drawMain();
                });
                bar.appendChild(up);
            }
            main.appendChild(bar);

            const list = h("div", "wf-picker-list");
            main.appendChild(list);
            let docs = [];
            try {
                docs = await listDocs(notebook.id, path);
            } catch (e) {
                list.appendChild(h("div", "wf-empty", "读取文档失败：" + e.message));
                return;
            }
            const here2 = docs.filter((d) => d.depth === (trail.length ? trail.length : 0));
            if (!here2.length) {
                list.appendChild(h("div", "wf-empty", "这里没有文档"));
                return;
            }
            here2.forEach((d) => {
                const row = h("button", "wf-picker-row");
                row.type = "button";
                row.appendChild(h("span", "wf-picker-name", d.name));
                row.addEventListener("click", () => {
                    trail.push({name: d.name, path: d.path});
                    path = d.path;
                    drawMain();
                });
                list.appendChild(row);
            });
        };

        const drawSide = () => {
            side.replaceChildren();
            side.appendChild(h("div", "wf-picker-title", "笔记本"));
            notebooks.forEach((n) => {
                const row = h("button", "wf-picker-row" + (n.id === notebook.id ? " wf-on" : ""));
                row.type = "button";
                row.appendChild(h("span", "wf-picker-name", n.name));
                row.addEventListener("click", () => {
                    notebook = n;
                    path = "/";
                    trail = [];
                    drawSide();
                    drawMain();
                });
                side.appendChild(row);
            });
        };

        drawSide();
        await drawMain();
    };

    /* ---------- 挂载 / 卸载 ---------- */

    const mount = (element) => {
        root = h("div", "wf-panel");

        const head = h("div", "wf-head");
        head.appendChild(h("div", "wf-title", "词林"));
        const actions = h("div", "wf-actions");
        const pick = h("button", "wf-btn", "选择园目录");
        pick.type = "button";
        pick.addEventListener("click", openPicker);
        actions.appendChild(pick);
        scanBtn = h("button", "wf-btn wf-btn--primary", "扫描预览");
        scanBtn.type = "button";
        scanBtn.addEventListener("click", scan);
        actions.appendChild(scanBtn);
        reviewAllBtn = h("button", "wf-btn", "复习全部闪卡");
        reviewAllBtn.type = "button";
        reviewAllBtn.addEventListener("click", reviewAllFlashcards);
        actions.appendChild(reviewAllBtn);
        head.appendChild(actions);
        headEl = head;
        root.appendChild(head);

        statusEl = h("div", "wf-status");
        root.appendChild(statusEl);

        stage = h("div", "wf-stage");
        canvas = h("div", "wf-canvas");
        fxLayer = h("div", "wf-fx-layer");
        hotLayer = h("div", "wf-hot-layer");
        labelLayer = h("div", "wf-label-layer");
        tip = h("div", "wf-tip");
        tip.hidden = true;
        stage.appendChild(canvas);
        stage.appendChild(fxLayer);
        stage.appendChild(hotLayer);
        stage.appendChild(labelLayer);
        stage.appendChild(tip);
        root.appendChild(stage);

        infoEl = h("div", "wf-info");
        infoEl.hidden = true;
        root.appendChild(infoEl);

        previewEl = h("div", "wf-preview");
        previewEl.hidden = true;
        root.appendChild(previewEl);

        footEl = h("div", "wf-foot");
        careBarEl = h("div", "wf-care-bar");
        pagerEl = h("div", "wf-pager");
        metricsEl = h("div", "wf-metrics");
        footEl.appendChild(careBarEl);
        footEl.appendChild(pagerEl);
        footEl.appendChild(metricsEl);
        root.appendChild(footEl);

        element.replaceChildren(root);
        render();

        /* 首帧：能读到高度就直接铺满；读不到就交给 ResizeObserver 在布局就绪那一刻补绘。
           两条路都走 ensureStandFits 的去重，不会重复渲染。 */
        ensureStandFits();
        if (typeof ResizeObserver !== "undefined") {
            /* 回调里不能同步重排：改 DOM 会让 ResizeObserver 在同一帧再次收到通知，
               浏览器报 "ResizeObserver loop completed with undelivered notifications"，
               在临界宽度下还可能来回抖。甩到下一帧再量、再画。 */
            ro = new ResizeObserver(() => {
                if (roRaf) {
                    return;
                }
                roRaf = (typeof requestAnimationFrame === "function")
                    ? requestAnimationFrame(() => {
                        roRaf = 0;
                        ensureStandFits();
                    })
                    : setTimeout(() => {
                        roRaf = 0;
                        ensureStandFits();
                    }, 16);
            });
            ro.observe(root);
        }
        /* 昼夜切换不靠定时重排，只在「主题真的变了」的那一刻重画一次林分 */
        if (typeof setInterval === "function") {
            nightTimer = setInterval(() => {
                if (root && mode === "stand" && currentTimeOfDay() !== lastTimeOfDay) {
                    render();
                }
            }, 30000);
            if (nightTimer && typeof nightTimer.unref === "function") {
                nightTimer.unref();
            }
        }
        return root;
    };

    /**
     * 面板高度一就绪就按真实高度重绘林分。
     * mount 那一刻 root.clientHeight 常为 0（dock 还没量好），stageHeight() 退回 0，
     * 求解器只能画自然高度的几行。这里等到布局稳定再绘一次，用户看到的「第一帧」
     * 就是铺满整块面板的版本，而不是先薄薄几行再跳变。
     */
    const ensureStandFits = () => {
        if (!root || mode !== "stand") {
            return;
        }
        const h = Math.round(root.offsetHeight || 0);
        const w = gardenWidth();
        const changed = h !== lastFittedH || !gardenSize || w !== gardenSize.width;
        if (!h || !changed) {
            return;
        }
        lastFittedH = h;
        /* 面板真的变了尺寸（首次就绪 / 用户拖 dock）：丢弃旧园区尺寸，下一次绘制重测。
           翻页与详情往返不会走到这里（h 没变），园区缓存保持不动。 */
        gardenSize = null;
        clearTimeout(resizeTimer);
        render();
    };

    const resize = () => {
        if (!root || mode !== "stand") {
            return;
        }
        /* dock 报尺寸变化时给浏览器一帧完成布局；但首次拿到高度要立刻铺满 */
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(ensureStandFits, 20);
    };

    const destroy = () => {
        clearTimeout(resizeTimer);
        if (nightTimer) {
            clearInterval(nightTimer);
            nightTimer = null;
        }
        if (roRaf) {
            clearTimeout(roRaf);
            if (typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(roRaf);
            }
            roRaf = 0;
        }
        if (ro) {
            ro.disconnect();
            ro = null;
        }
        lastFittedH = 0;
        gardenSize = null;
        pending = null;
        review = null;
        reviewAllBusy = false;
        if (root && root.parentNode) {
            root.parentNode.removeChild(root);
        }
        root = null;
    };

    return {mount, render, resize, destroy, flashFx, onProjection, onGardenChange};
};

module.exports = {createPanel, DOC_ID_RE};
