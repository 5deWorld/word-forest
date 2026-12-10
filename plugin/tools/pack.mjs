/**
 * 零依赖打包：生成思源要求的 package.zip。
 *
 * 官方规范（siyuan-note/plugin-sample「打包」一节）要求 package.zip 至少包含：
 *   plugin.json、index.js、index.css、README*.md，
 *   以及 plugin.json 的 icon / preview 字段声明的图片（可选）、i18n/*（可选）。
 * 文件必须平铺在压缩包根目录，不能套一层文件夹。
 *
 * 这里不引入任何依赖：zip 格式本身很简单（本地头 + 中央目录 + 结束记录），
 * 压缩用 Node 自带的 zlib deflateRaw，CRC32 自己算一张表就够。
 *
 * 导出的是纯函数，测试直接拿它生成再读回来校验，不碰文件系统。
 */
import {readFileSync, existsSync, readdirSync, statSync} from "node:fs";
import {join, posix} from "node:path";
import {deflateRawSync, inflateRawSync} from "node:zlib";

/** 固定时间戳：同样的输入产出逐字节相同的 package.zip，`build.mjs --check` 才有的比。 */
export const FIXED_TIME = new Date(1980, 0, 1, 0, 0, 0);

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        t[i] = c >>> 0;
    }
    return t;
})();

/** 标准 CRC-32（zip 用的就是这个，多项式 0xEDB88320）。 */
export const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
};

/** Date → DOS 时间 / 日期字段（zip 的时间精度只有 2 秒，年份从 1980 起）。 */
const toDos = (d) => ({
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF,
    date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF,
});

/**
 * 把 [{name, data}] 写成 zip（Buffer）。
 *
 * @param {{name: string, data: Buffer}[]} entries 文件名必须用 "/" 分隔，且不含 ".."
 * @param {Date} [when] 时间戳，默认当前时间
 * @returns {Buffer}
 */
export const createZip = (entries, when) => {
    const stamp = toDos(when || new Date());
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const e of entries) {
        const name = Buffer.from(e.name, "utf8");
        const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
        const packed = deflateRawSync(raw, {level: 9});
        const crc = crc32(raw);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034B50, 0);
        local.writeUInt16LE(20, 4);          // 解压所需版本
        local.writeUInt16LE(0, 6);           // 标志位（文件名都是 ASCII，不开 UTF-8 标志）
        local.writeUInt16LE(8, 8);           // 压缩方法：deflate
        local.writeUInt16LE(stamp.time, 10);
        local.writeUInt16LE(stamp.date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);          // 扩展字段长度
        locals.push(local, name, packed);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014B50, 0);
        central.writeUInt16LE(20, 4);        // 生成方版本
        central.writeUInt16LE(20, 6);        // 解压所需版本
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(stamp.time, 12);
        central.writeUInt16LE(stamp.date, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(packed.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30);        // 扩展字段
        central.writeUInt16LE(0, 32);        // 注释
        central.writeUInt16LE(0, 34);        // 起始磁盘
        central.writeUInt16LE(0, 36);        // 内部属性
        central.writeUInt32LE(0, 38);        // 外部属性
        central.writeUInt32LE(offset, 42);   // 本地头偏移
        centrals.push(central, name);

        offset += local.length + name.length + packed.length;
    }

    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...locals, cd, eocd]);
};

/**
 * 读回 zip（只支持本文件写出来的那种：deflate、无扩展字段）。
 * 校验签名、长度与 CRC，任何一项对不上就抛错 —— 打包结果的唯一验收标准就是
 * 「能被按标准 zip 解出来」，所以测试必须真的读回来。
 *
 * @param {Buffer} buf
 * @returns {{name: string, data: Buffer}[]}
 */
export const readZip = (buf) => {
    let eocdAt = -1;
    for (let i = buf.length - 22; i >= 0; i--) {
        if (buf.readUInt32LE(i) === 0x06054B50) {
            eocdAt = i;
            break;
        }
    }
    if (eocdAt < 0) {
        throw new Error("zip：找不到结束记录");
    }
    const count = buf.readUInt16LE(eocdAt + 10);
    const cdAt = buf.readUInt32LE(eocdAt + 16);

    const out = [];
    let p = cdAt;
    for (let i = 0; i < count; i++) {
        if (buf.readUInt32LE(p) !== 0x02014B50) {
            throw new Error("zip：中央目录签名不对（第 " + i + " 项）");
        }
        const method = buf.readUInt16LE(p + 10);
        const crc = buf.readUInt32LE(p + 16);
        const csize = buf.readUInt32LE(p + 20);
        const usize = buf.readUInt32LE(p + 24);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const localAt = buf.readUInt32LE(p + 42);
        const name = buf.toString("utf8", p + 46, p + 46 + nameLen);

        if (buf.readUInt32LE(localAt) !== 0x04034B50) {
            throw new Error("zip：本地头签名不对（" + name + "）");
        }
        const lNameLen = buf.readUInt16LE(localAt + 26);
        const lExtraLen = buf.readUInt16LE(localAt + 28);
        const dataAt = localAt + 30 + lNameLen + lExtraLen;
        const packed = buf.subarray(dataAt, dataAt + csize);
        const data = method === 0 ? Buffer.from(packed) : inflateRawSync(packed);
        if (data.length !== usize) {
            throw new Error("zip：长度对不上（" + name + "）");
        }
        if (crc32(data) !== crc) {
            throw new Error("zip：CRC 对不上（" + name + "）");
        }
        out.push({name, data});

        p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
};

/**
 * 按思源规范挑出该进包的文件（相对插件根目录，平铺）。
 *
 * - 必备：plugin.json、index.js、index.css
 * - readme 字段声明的文件（README*.md）—— 缺了集市详情页会空
 * - icon / preview 字段声明的图片（可选）
 * - i18n/ 下的语言文件（可选，递归）
 */
export const collectFiles = (root) => {
    const manifest = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8"));
    const names = ["plugin.json", "index.js", "index.css"];

    const add = (rel) => {
        if (typeof rel === "string" && rel && !names.includes(rel)) {
            names.push(rel);
        }
    };
    Object.values(manifest.readme || {}).forEach(add);
    add(manifest.icon);
    add(manifest.preview);

    const i18nDir = join(root, "i18n");
    if (existsSync(i18nDir) && statSync(i18nDir).isDirectory()) {
        const walk = (dir, prefix) => {
            for (const e of readdirSync(dir, {withFileTypes: true})) {
                const rel = prefix ? posix.join(prefix, e.name) : e.name;
                if (e.isDirectory()) {
                    walk(join(dir, e.name), rel);
                } else {
                    add(rel);
                }
            }
        };
        walk(i18nDir, "i18n");
    }

    const missing = names.filter((n) => !existsSync(join(root, n)));
    if (missing.length) {
        throw new Error("打包缺文件：" + missing.join("、") + "（先跑 node build.mjs）");
    }
    return {manifest, names};
};

/**
 * 读盘 → 生成 package.zip 的字节。
 *
 * @param {string} root 插件根目录
 * @param {Date} [when] 固定时间戳可让同样的输入产出逐字节相同的 zip（--check 才有的比）
 */
export const packDir = (root, when) => {
    const {names} = collectFiles(root);
    const entries = names.map((name) => ({
        name,
        data: readFileSync(join(root, name)),
    }));
    return createZip(entries, when || FIXED_TIME);
};
