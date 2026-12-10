/**
 * 林分视图模型：词卡列表 → 图元模型（与渲染后端无关）。
 *
 * 为什么不用 core.viewForest：它画的是原型自带的预设词表（模块级 WORDS + DYN 轮换），
 * 而插件要画的是**用户自己的词**，生长状态也来自记忆模型而不是轮换。
 * 所以这里照着 viewForest / autoPageSize 的做法重写一遍，词表换成参数传进来 ——
 * 布局求解器、单树生成器、指标、渲染器全部复用 core，不另起一套。
 *
 * 与原型的两点刻意差异：
 *   · 词表与每棵树的形态参数来自词卡（cards.js），不是 DYN；
 *   · 树多了不靠 DYN 造差异 —— 差异来自用户真实的记忆状态。
 */
const core = require("./core.js");
const {cardToParams} = require("./cards.js");

const {
    generateTree, layoutForest, forestMetrics,
    GROUND, mix, dstr, ellipse, clamp, r2, aerialPrims, stageName,
} = core;

/**
 * 量一棵树的「尺寸」：先按 scale=1 生成一次，量出冠宽 / 冠高，布局才有依据。
 *
 * 结果按词卡对象缓存（WeakMap）：自动分页要对**全部页**反复试每页树数，
 * 不缓存就是几千次 generateTree —— 683 张卡的实测从几百毫秒降到几十毫秒。
 *
 * 缓存带指纹：词卡对象是同一个但字段被改了（改词缀、改阶段、摘了果），
 * 指纹就变了，尺寸重新量 —— 否则「改一棵树只影响那棵树」会被缓存吃掉。
 */
const dimsCache = new WeakMap();

/** 参与形态 / 生长的字段（card.text 那些展示文本不影响树，不必进指纹）。 */
const SHAPE_FIELDS = [
    "id", "word", "pos", "syl", "affix", "etym", "root", "phyl", "graft", "graftLeaf",
    "refs", "pickedIdx", "fn", "fv", "fo", "stage", "leafTier", "overdue",
];
const fingerprint = (card) => JSON.stringify(SHAPE_FIELDS.map((f) => card[f]));

const dimsOf = (card) => {
    const fp = fingerprint(card);
    let d = dimsCache.get(card);
    if (!d || d.fp !== fp) {
        const p = Object.assign(cardToParams(card), {lod: "detail", withSoil: false, decor: false});
        const t = generateTree(p);
        const b = t.bounds;
        d = {
            fp, p, t,
            cw: b.maxX - b.minX, ch: -b.minY,
            vigor: 0.74 + 0.26 * clamp(p.growth, 0, 1),
            bminX: b.minX, bmaxX: b.maxX, bminY: b.minY, bmaxY: b.maxY,
        };
        dimsCache.set(card, d);
    }
    return d;
};

/**
 * 词卡 → 布局求解器要的 item。
 *
 * 注意 `t`（生成好的树）是**共享**的：谁要改它的图元，先复制（见 buildStand 里的 cloneTree）。
 */
const itemsOf = (cards) => cards.map((card, i) => Object.assign({}, dimsOf(card), {
    card, zone: "all", idx: i,
}));

/** 复制一棵树（图元数组另起一份），免得改图元时污染缓存里那棵。 */
const cloneTree = (t) => Object.assign({}, t, {prims: t.prims.slice()});

/** layoutForest 的最大缩放（与 core 一致）—— 自适应阈值要用它估「自然冠宽」。 */
const MAX_SCALE = 1.7;

/**
 * 自动每页树数：给定画布宽度，求「放几棵还能保持可辨」。
 *
 * 做法与 core.autoPageSize 一致：二分试每页树数，用同一个求解器实测，
 * 测**全部页里最坏的一页**（每页的词不同，冠宽差异很大）。
 * 推算时用比验收更严的阈值 —— 不留余量会卡在边界上。
 *
 * 与原型唯一的差别是**按页的幼苗兜底**：
 * 46px 是按成树量的经验值，可一片刚种下的幼苗天生就小 —— 实测 683 张新卡
 * 即使放到最大缩放也只有 35px 冠宽，拿成树的尺子量幼苗，二分会一路退到
 * 「每页 1 棵」，683 页根本没法看。
 * 所以每一页各自定下限：整页树放到最大缩放**够得着**严格阈值就用严格阈值（成树页一步不让），
 * 够不着才放宽到「该页自然冠宽 × 0.75」（且不低于 24px）。
 * 遮挡与露出率不放松 —— 放宽的只是「树本身小」，不是「排得密」。
 */
const solvePageSize = (cards, W, opt) => {
    opt = opt || {};
    const minCrown = opt.minCrown || 46;      // 可辨下限（实测结论）
    const minVis = opt.minVis || 0.34;
    const maxOv = opt.maxOv || 0.45;
    const margin = opt.margin == null ? 0.03 : opt.margin;
    const H = +opt.height || 0;               // 目标高度：求解时按真实行数实测
    const N = cards.length;
    const avgNat = N
        ? cards.reduce((a, c) => {
            const d = dimsOf(c);
            return a + d.cw * d.vigor;
        }, 0) / N
        : 0;
    const natural = avgNat * MAX_SCALE;       // 这批树放到最大缩放时，冠宽大概多少
    const strict = minCrown + 2;
    const limVis = minVis + margin;
    const limOv = maxOv - margin;

    const measure = (per) => {
        const pages = Math.max(1, Math.ceil(N / per));
        let worstCrown = 1e9;
        let worstVis = 1;
        let worstOv = 0;
        let ok = true;
        let relaxed = false;
        for (let pg = 1; pg <= pages; pg++) {
            const items = itemsOf(cards.slice((pg - 1) * per, pg * per));
            if (!items.length) {
                continue;
            }
            const L = layoutForest(items, W, {order: "alpha", targetH: H});
            const crown = items.reduce((a, it) => a + it.cw * it.vigor * L.scale * (it.rowF || 1), 0) / items.length;
            /* 这一页的可辨下限：整页树放到最大缩放都够不着严格阈值（一片幼苗）才放宽，
               够得着就用严格阈值 —— 成树页一步都不让。 */
            const pageNat = items.reduce((a, it) => a + it.cw * it.vigor, 0) / items.length * MAX_SCALE;
            const limPage = pageNat >= strict ? strict : Math.max(24, pageNat * 0.75);
            if (limPage < strict) {
                relaxed = true;
            }
            worstCrown = Math.min(worstCrown, crown);
            worstVis = Math.min(worstVis, L.minVis);
            if (L.warn || crown < limPage) {
                ok = false;
            }
            /* 同排重叠要实测，不能只看求解器的目标值。同排判定用 row，不用包围盒底边 */
            const bs = items.map((it) => ({
                x0: it.x - it.cw * it.vigor * it.scale / 2,
                x1: it.x + it.cw * it.vigor * it.scale / 2,
                y1: it.y, row: it.row,
            }));
            for (let i = 0; i < bs.length; i++) {
                for (let j = i + 1; j < bs.length; j++) {
                    if (bs[i].row !== bs[j].row) {
                        continue;
                    }
                    const w = Math.min(bs[i].x1, bs[j].x1) - Math.max(bs[i].x0, bs[j].x0);
                    if (w > 0) {
                        worstOv = Math.max(worstOv, w / Math.min(bs[i].x1 - bs[i].x0, bs[j].x1 - bs[j].x0));
                    }
                }
            }
        }
        return {
            per, pages, worstCrown, worstVis, worstOv, relaxed,
            ok: ok && worstVis >= limVis && worstOv <= limOv,
        };
    };

    /* per 越大冠宽越小，单调，可以二分。
       上限原写死 60（按 4 行估的）；给了目标高度后行数变多，一页要放得下更多树
       才能既铺满面板又保持行内密度，所以用 N 做上限，由指标自己收敛。
       没给高度时仍守住 60 —— 保持旧的每页树数不变，不打扰没传高度的调用方。 */
    const search = () => {
        let lo = 1;
        let hi = H ? N : Math.min(N, 60);
        let best = 1;
        let info = null;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const r = measure(mid);
            if (r.ok) {
                best = mid;
                info = r;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        if (!info) {
            info = measure(best);
        }
        return {best, info};
    };

    const {best, info} = search();

    return {
        per: best, crown: info.worstCrown, pages: Math.max(1, Math.ceil(N / best)),
        relaxed: info.relaxed, natural, strict,
    };
};

/**
 * 生成林分视图模型。
 *
 * @param {Card[]} cards 词卡（任意顺序，内部按字母 A→Z 排）
 * @param {Object} opt
 * @param {number}  opt.width      画布宽度（像素）
 * @param {number}  opt.height     目标画布高度（像素）：面板可用高度，让整片林子铺满面板
 * @param {boolean} opt.autoPage   是否自动求每页树数（默认 true）
 * @param {number}  opt.pageSize   手动指定每页树数（0 = 不分页）
 * @param {number}  opt.page       第几页（从 1 起）
 * @param {boolean} opt.aerial     空气透视（林分档要认树，透视比森林档弱）
 * @param {number}  opt.aerialK    透视强度
 * @param {boolean} opt.lod        是否按落位缩放降档（园内档抽稀叶片）
 * @param {boolean} opt.mycelium   是否画地下菌丝
 */
const buildStand = (cards, opt) => {
    opt = opt || {};
    const W = +opt.width || 720;
    const Htarget = +opt.height || 0;
    const u = W / 720;
    const trees = [];
    const labels = [];
    const hot = [];
    const ground = [];
    const myc = [];

    /* 按字母 A→Z 排序：一眼能按字母找词（分页也按这个顺序切） */
    const sorted = cards.slice().sort((a, b) => {
        const x = String(a.word).toLowerCase();
        const y = String(b.word).toLowerCase();
        return x < y ? -1 : x > y ? 1 : 0;
    });
    const N = sorted.length;

    /* 分页：一屏只画得下一页。不分页时几百棵会被压到几像素冠宽，
       指标全都「达标」但完全不可辨 —— 那种达标没有意义。 */
    let per = (+opt.pageSize > 0) ? Math.min(+opt.pageSize, N) : N;
    let auto = null;
    if (opt.autoPage !== false && N > 0) {
        auto = solvePageSize(sorted, W, opt);
        per = Math.min(N, auto.per);
    }
    per = Math.max(1, per);
    const pages = Math.max(1, Math.ceil(N / per));
    const page = Math.min(pages, Math.max(1, +opt.page || 1));
    const slice = sorted.slice((page - 1) * per, page * per);

    const items = itemsOf(slice);
    const L = layoutForest(items, W, {
        aerial: opt.aerial !== false, order: "alpha", targetH: Htarget,
    });
    const H = L.H;
    const gy = L.gy;

    /* 地面：整片连续，只有一种颜色（方案 §4.2：土地统一一色） */
    ground.push({f: GROUND.top, d: dstr([["M", 0, gy], ["L", W, gy], ["L", W, H], ["L", 0, H], ["Z"]])});
    ground.push({
        f: mix(GROUND.top, "#ffffff", 0.2),
        d: dstr([["M", 0, gy], ["L", W, gy], ["L", W - 10 * u, gy + 34 * u], ["L", 10 * u, gy + 34 * u], ["Z"]]),
    });

    /* 落位：按最终缩放决定 LOD，再生成一次（园内档抽稀叶片） */
    const akF = opt.aerial === false ? 0 : clamp(opt.aerialK == null ? 1 : +opt.aerialK, 0, 2) * 0.75;
    items.forEach((it) => {
        const lod = (opt.lod !== false && it.scale * 100 < 80) ? "garden" : "detail";
        /* 缓存里的树是共享的：要么复制一份再改图元，要么按 LOD 重新生成 */
        const t = lod === "detail" ? cloneTree(it.t) : generateTree(Object.assign({}, it.p, {lod}));
        t.prims.unshift({k: "shadow", z: 1, f: "rgba(0,0,0,0.10)", d: dstr(ellipse(0, 2, 22, 4.5))});
        /* 空气透视由「颜色」承担：远排更亮更灰更冷，不用半透明（半透明会把树糊成一片） */
        const dp = L.R > 1 ? 1 - it.row / (L.R - 1) : 0;
        if (akF > 0) {
            t.prims = aerialPrims(t.prims, dp, akF);
        }
        trees.push(Object.assign(t, {
            x: it.x, y: it.y, scale: it.scale, opacity: 1,
            id: "f" + it.idx, row: it.row, depth: r2(dp),
            info: {
                cardId: it.card.id,
                word: it.card.word,
                stage: stageName(it.p),
                fam: it.card.fam || "",
                pos: it.card.pos,
                etym: it.card.etym || "",
                leaves: t.stats.visible + "/" + t.stats.leaves,
            },
        }));
    });

    /* 关键：按 y 全局排序后绘制 —— 否则会出现「远景盖住近景」的遮挡错误 */
    trees.sort((a, b) => a.y - b.y || a.x - b.x);

    /* 标签：只标最近一行，按文字实际宽度贪心避让，放不下就不放（悬停可看） */
    const near = trees.filter((t) => t.row === L.R - 1).sort((a, b) => a.x - b.x);
    let lastX = -1e9;
    near.forEach((t) => {
        const txt = t.info.word.length > 15 ? t.info.word.slice(0, 14) + "…" : t.info.word;
        const half = txt.length * 3.5 + 4;
        if (t.x - lastX < half * 2 + 6) {
            return;
        }
        lastX = t.x;
        labels.push({x: clamp(t.x, half + 2, W - half - 2), y: t.y + 11 * u, text: txt, sub: ""});
    });

    /* 地下菌丝：只连同排同族的近邻（方案 §13.1：只连水平距离 ≤ 150px 的近邻） */
    if (opt.mycelium !== false) {
        const fams = {};
        trees.forEach((t) => {
            (fams[t.info.fam] = fams[t.info.fam] || []).push(t);
        });
        Object.keys(fams).forEach((f) => {
            const arr = fams[f].sort((a, b) => a.y - b.y || a.x - b.x);
            for (let i = 1; i < arr.length; i++) {
                const a = arr[i - 1];
                const b = arr[i];
                if (Math.abs(a.y - b.y) > 6 || Math.abs(a.x - b.x) > 150 * u) {
                    continue;
                }
                const y1 = a.y + 7 * u;
                const y2 = b.y + 7 * u;
                const my = Math.max(y1, y2) + 10 * u + Math.abs(b.x - a.x) * 0.05;
                myc.push({
                    d: dstr([["M", a.x, y1], ["Q", (a.x + b.x) / 2, my, b.x, y2]]),
                    stroke: mix(GROUND.top, "#ffffff", 0.6), w: 1.5 * u, o: 0.8, fam: f,
                });
            }
        });
    }

    /* 交互热区：按树冠包围盒 */
    trees.forEach((t) => {
        const b = t.bounds;
        hot.push({
            id: t.id,
            x: t.x + b.minX * t.scale,
            y: t.y + b.minY * t.scale,
            w: (b.maxX - b.minX) * t.scale,
            h: (b.maxY - b.minY) * t.scale,
        });
    });

    const model = {
        w: W, h: H, trees, labels, hotspots: hot, ground, mycelium: myc, layout: L,
        paging: {total: N, per, pages, page, shown: slice.length, auto},
    };
    model.metrics = forestMetrics(model);
    return model;
};

module.exports = {buildStand, solvePageSize, itemsOf};
