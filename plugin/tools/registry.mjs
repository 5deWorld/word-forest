/**
 * 模块注册表：把 src/ 下的 CommonJS 模块包成「一个文件里的多模块」。
 *
 * 思源只加载 index.js 这一个文件，且插件里的 require 只认 "siyuan"，
 * 相对 require 不可用 —— 所以多文件开发必须自己拼。build.mjs（出插件产物）
 * 与 preview.mjs（出开发预览页）共用这一份，避免两处逻辑各走各的。
 */
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

/**
 * @param {Object} opt
 * @param {string} opt.srcDir  源码目录
 * @param {string} opt.entry   入口文件名（相对 srcDir，如 "main.js"）
 * @param {string} [opt.banner] 文件头注释
 * @param {boolean} [opt.exportEntry] 是否把入口的导出写到外层 module.exports（插件产物要）
 * @param {boolean} [opt.exposeRequire] 是否把 require 挂到 window.__require（开发预览页要）
 * @returns {{code: string, files: string[]}}
 */
export const wrapModules = ({srcDir, entry, banner, exportEntry, exposeRequire}) => {
    const files = readdirSync(srcDir).filter((f) => f.endsWith(".js")).sort();
    if (!files.includes(entry)) {
        throw new Error("缺少入口 src/" + entry);
    }

    const parts = [];
    if (banner) {
        parts.push(banner);
    }
    parts.push(`(function () {
    "use strict";
    var __mods = Object.create(null);
    var __cache = Object.create(null);
    var __outerRequire = typeof require === "function" ? require : null;

    function __require(id) {
        if (id === "siyuan") {
            if (!__outerRequire) {
                throw new Error("[word-forest] 当前环境没有思源插件 API（require('siyuan') 不可用）");
            }
            return __outerRequire("siyuan");
        }
        var key = String(id).replace(/^\\.\\//, "");
        if (!(key in __mods)) {
            throw new Error("[word-forest] 模块未找到：" + id);
        }
        if (key in __cache) {
            return __cache[key].exports;
        }
        var module = {exports: {}};
        __cache[key] = module;
        __mods[key](module, module.exports, __require);
        return module.exports;
    }
`);

    for (const f of files) {
        const code = readFileSync(join(srcDir, f), "utf8");
        parts.push(`    /* ==================== src/${f} ==================== */`);
        parts.push(`    __mods[${JSON.stringify(f)}] = function (module, exports, require) {`);
        parts.push(code.replace(/^/gm, "        ").replace(/\s+$/, ""));
        parts.push("    };");
        parts.push("");
    }

    parts.push(`    var __entry = __require("./${entry}");
    if (${exportEntry ? "true" : "false"} && typeof module !== "undefined") {
        /* 插件入口要把类交给思源：module.exports = 插件类 */
        module.exports = __entry;
    }
    if (${exposeRequire ? "true" : "false"} && typeof window !== "undefined") {
        /* 开发预览页要用：把 require 暴露给页面上的驱动脚本 */
        window.__require = __require;
    }
})();`);
    parts.push("");

    return {code: parts.join("\n"), files};
};
