/**
 * 词卡解析器 —— **尚未实现，等《单词卡片规范》或样例词卡**。
 *
 * 方案 §2 / §15 定下的规矩（实现时必须照做）：
 *   · 结构关系全部来自思源原生（文档树、块引用、反向链接、标签），不猜文本；
 *   · 需要读文本的栏位按**标题关键字**定位，不依赖 emoji 精确匹配；空章节跳过；
 *   · 缺发音 / 缺英英释义 / 缺记忆方式 / 缺词源的照常导入，只是对应题型与提示不可用；
 *   · 解析结果先给**预览**（词卡 N、短语卡 N、无标签 N、缺字段 N、疑似重复 N），确认后才种下，
 *     不做静默导入；
 *   · 3 个字母及以下的词不建卡。
 *
 * 这里先把接口形状定下来，panel.js 按这个形状调用，解析器写完后面板不用改。
 */
const api = require("./api.js");

const NOT_IMPLEMENTED = "词卡解析器尚未实现：需要《单词卡片规范》或几张样例词卡才能定稿";

/**
 * 扫描园目录。
 *
 * @param {string} notebook 笔记本 ID
 * @param {string} path     园目录路径（"/" 或某个文档的 path）
 * @returns {Promise<{cards: Card[], stats: Object}>}
 *   cards —— 解析出来的词卡（cards.js 的 Card 结构）
 *   stats —— 预览用的统计：{cards, phrases, noTag, missing, duplicates}
 */
const scanGarden = async (notebook, path) => {
    throw new Error(NOT_IMPLEMENTED);
};

/**
 * 递归列出目录下的全部文档（不含内容）—— 解析器的第一步，也是「选目录」预览要用的。
 *
 * @returns {Promise<Array<{id: string, name: string, path: string, depth: number}>>}
 */
const listDocs = async (notebook, path, depth) => {
    const data = await api.listDocsByPath(notebook, path || "/");
    const files = (data && data.files) || [];
    const out = [];
    for (const f of files) {
        out.push({id: f.id, name: f.name, path: f.path, depth: depth || 0});
        if (f.subFileCount > 0) {
            const sub = await listDocs(notebook, f.path, (depth || 0) + 1);
            sub.forEach((d) => out.push(d));
        }
    }
    return out;
};

module.exports = {scanGarden, listDocs, NOT_IMPLEMENTED};
