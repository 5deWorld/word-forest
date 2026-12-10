/**
 * 思源内核接口的薄封装。
 *
 * 只包「读」接口 —— 插件对用户笔记**只读不写**（方案 §15、规范第 118 行）。
 * 要加写接口时先回方案里确认一遍，别顺手就写。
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
};
