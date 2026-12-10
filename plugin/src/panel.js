/**
 * 侧栏面板：园目录状态 + 扫描预览 / 确认种下 + 林分视图 + 单树详情。
 *
 * 原则 3「不打扰」：面板默认安静 —— 平时不标单词，指到哪棵树才高亮并浮出词形；
 * 原则 4「外观与调度解耦」：这里只读词卡与设置，不改任何记忆状态。
 *
 * 里程碑一（看见自己的词）：目录选择 → 扫描预览 → 确认种下 → 林分视图 → 悬停 / 点击详情。
 *
 * **预览不落盘**：扫描结果只停在面板的局部变量 pending 里，用户点「确认种下」之前
 * store.data.cards 一个字节都不动。没种下之前面板显示示例词表，并在状态栏明说。
 */
const core = require("./core.js");
const {buildStand} = require("./stand.js");
const {sampleCards, cardToParams} = require("./cards.js");
const {listDocs, scanGarden} = require("./parser.js");
const {mergeCards, previewGroups, sampleOf, freshCount} = require("./plant.js");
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

/**
 * @param ctx {{store: Object, app: Object}}
 */
const createPanel = (ctx) => {
    const store = ctx.store;
    const app = ctx.app;

    let root = null;
    let stage = null;
    let canvas = null;
    let hotLayer = null;
    let labelLayer = null;
    let tip = null;
    let statusEl = null;
    let pagerEl = null;
    let metricsEl = null;
    let infoEl = null;
    let footEl = null;
    let previewEl = null;
    let scanBtn = null;

    let page = 1;
    let mode = "stand";          // 'stand' 林分 | 'detail' 单树详情 | 'preview' 扫描预览
    let detailCard = null;
    let sampleCache = null;
    let lastModel = null;
    let resizeTimer = null;
    /** 扫描结果（未确认）：{garden, result, merged, at}。确认前不碰 store。 */
    let pending = null;
    let scanning = false;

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
        if (scanBtn) {
            scanBtn.disabled = scanning || !g;
            scanBtn.title = g ? "扫描园目录并预览解析结果" : "先选择园目录";
            scanBtn.textContent = scanning ? "扫描中…" : "扫描预览";
        }
    };

    /* ---------- 渲染：林分视图 ---------- */

    const renderStand = () => {
        const {list} = cards();
        const s = store.data.settings || {};
        const width = Math.max(320, Math.round(stage.clientWidth || 560));
        const model = buildStand(list, {
            width,
            autoPage: s.autoPage !== false,
            pageSize: +s.pageSize || 0,
            page,
            aerial: s.aerial !== false,
            aerialK: s.aerialK == null ? 1 : +s.aerialK,
            lod: s.lod !== false,
            mycelium: s.mycelium !== false,
        });
        lastModel = model;
        page = model.paging.page;

        canvas.replaceChildren(core.buildSVG(model, {merge: true}));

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

        /* 标签：只标最近一行（放不下的由悬停补） */
        const lf = document.createDocumentFragment();
        model.labels.forEach((l) => {
            const d = h("div", "wf-label", l.text);
            d.style.left = l.x + "px";
            d.style.top = l.y + "px";
            lf.appendChild(d);
        });
        labelLayer.replaceChildren(lf);

        renderPager(model);
        renderMetrics(model);
        infoEl.hidden = true;
        tip.hidden = true;
        stage.classList.remove("wf-dim");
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
        stage.classList.add("wf-dim");
        tip.replaceChildren();
        tip.appendChild(h("span", "wf-tip-word", t.info.word));
        tip.appendChild(h("span", "wf-tip-sub",
            [t.info.stage, t.info.pos, t.info.fam ? ("林分 " + t.info.fam) : ""].filter(Boolean).join(" · ")));
        tip.hidden = false;
    };

    /* ---------- 渲染：单树详情 ---------- */

    const openDetail = (cardId) => {
        const {list} = cards();
        const card = list.find((c) => c.id === cardId);
        if (!card) {
            return;
        }
        mode = "detail";
        detailCard = card;
        render();
    };

    const renderDetail = () => {
        const card = detailCard;
        const model = core.viewDetail(cardToParams(card));
        canvas.replaceChildren(core.buildSVG(model, {merge: false}));
        hotLayer.replaceChildren();
        labelLayer.replaceChildren();
        tip.hidden = true;
        stage.classList.remove("wf-dim");
        pagerEl.hidden = true;
        metricsEl.replaceChildren();

        infoEl.replaceChildren();
        infoEl.hidden = false;
        const rows = [
            ["词形", card.word],
            ["词性", card.pos],
            ["阶段", card.stage],
            ["叶量", card.leafTier],
            ["逾期", card.overdue > 0 ? Math.round(card.overdue * 100) + "%" : "无"],
            ["引用", card.refs + " 次（果 " + card.refs + " 颗，已摘 " + (card.pickedIdx || []).length + "）"],
            ["林分", card.fam || "—"],
            ["词根", card.root || "—"],
            ["语源", card.etym || "—"],
            ["词缀", card.affix || "—"],
        ];
        rows.forEach(([k, v]) => {
            const r = h("div", "wf-row");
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
            render();
        });
        actions.appendChild(back);
        if (DOC_ID_RE.test(card.id)) {
            const open = h("button", "wf-btn", "打开词卡文档");
            open.type = "button";
            open.addEventListener("click", () => {
                openTab({app, doc: {id: card.id}});
            });
            actions.appendChild(open);
        }
        infoEl.appendChild(actions);
    };

    /* ---------- 总渲染 ---------- */

    const render = () => {
        if (!root) {
            return;
        }
        renderStatus();
        const isPreview = mode === "preview" && pending;
        previewEl.hidden = !isPreview;
        stage.hidden = !!isPreview;
        footEl.hidden = !!isPreview;
        if (isPreview) {
            infoEl.hidden = true;
            renderPreview();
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
            mode = "preview";
            detailCard = null;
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
        mode = "stand";
        page = 1;
        detailCard = null;
        render();
        showMessage("已种下 " + n + " 棵树（新增 " + merged.added.length
            + " · 形态有变 " + merged.updated.length + " · 移除 " + merged.removed.length + "）", 5000, "info");
    };

    const cancelPreview = () => {
        pending = null;
        mode = "stand";
        render();
    };

    const renderPreview = () => {
        const {garden, result, merged} = pending;
        const stats = result.stats || {};
        const total = Object.keys(merged.cards).length;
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

        previewGroups(stats).forEach((g) => {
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
                ["移除", merged.removed.length],
            ]));
            box.appendChild(h("div", "wf-preview-note",
                "复习进度（阶段 / 叶量 / 逾期 / 已摘果）保留，只更新形态参数；园里删掉的卡会移除。"));
            previewEl.appendChild(box);
        }

        const sample = sampleOf(merged.cards, 6);
        if (sample.length) {
            const box = h("div", "wf-preview-group");
            box.appendChild(h("div", "wf-preview-gtitle", "抽样看看认得对不对"));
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
        const ok = h("button", "wf-btn wf-btn--primary", total > 0 ? "确认种下 " + total + " 棵" : "没有可种的词卡");
        ok.type = "button";
        ok.disabled = total <= 0;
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
        head.appendChild(actions);
        root.appendChild(head);

        statusEl = h("div", "wf-status");
        root.appendChild(statusEl);

        stage = h("div", "wf-stage");
        canvas = h("div", "wf-canvas");
        hotLayer = h("div", "wf-hot-layer");
        labelLayer = h("div", "wf-label-layer");
        tip = h("div", "wf-tip");
        tip.hidden = true;
        stage.appendChild(canvas);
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
        pagerEl = h("div", "wf-pager");
        metricsEl = h("div", "wf-metrics");
        footEl.appendChild(pagerEl);
        footEl.appendChild(metricsEl);
        root.appendChild(footEl);

        element.replaceChildren(root);
        render();
        return root;
    };

    const resize = () => {
        if (!root || mode !== "stand") {
            return;
        }
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(render, 120);
    };

    const destroy = () => {
        clearTimeout(resizeTimer);
        pending = null;
        if (root && root.parentNode) {
            root.parentNode.removeChild(root);
        }
        root = null;
    };

    return {mount, render, resize, destroy};
};

module.exports = {createPanel, DOC_ID_RE};
