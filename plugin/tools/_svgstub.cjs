/* 临时：离屏渲染用的极简 document 桩，仅生成预览图时用到。 */
function El(tag) {
    return {
        tag, attrs: {}, children: [], dataset: {},
        setAttribute(k, v) { this.attrs[k] = String(v); },
        appendChild(c) { this.children.push(c); },
    };
}
global.document = {createElementNS: (ns, tag) => new El(tag)};
function ser(e) {
    if (e == null) return "";
    if (typeof e === "string" || typeof e === "number") return String(e);
    const a = Object.entries(e.attrs)
        .map(([k, v]) => " " + k + '="' + String(v).replace(/"/g, "&quot;") + '"')
        .join("");
    return "<" + e.tag + a + ">" + e.children.map(ser).join("") + "</" + e.tag + ">";
}
module.exports = {ser};
