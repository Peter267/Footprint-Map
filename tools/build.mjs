#!/usr/bin/env node
/**
 * 部署构建：注入令牌，并把静态文件整理到 public/。
 *
 * 用法（Vercel 构建命令）：node tools/build.mjs
 * 本地不需要执行，直接 python serve.py 预览仓库根目录即可。
 *
 * 令牌来自环境变量 MAPBOX_TOKEN，由 gen-token 逻辑写入 token.js 并复制进 public/。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public');
const tokenFile = join(root, 'token.js');

// ---- 1. 令牌 ----
// 优先级：环境变量 → 命令行参数 → 已存在的 token.js（本地重复构建时不会把令牌抹掉）
let token = (process.env.MAPBOX_TOKEN || process.argv[2] || '').trim();
if (!token && existsSync(tokenFile)) {
    const m = readFileSync(tokenFile, 'utf8').match(/pk\.[A-Za-z0-9._-]{8,}/);
    if (m) token = m[0];
}
if (!token) {
    // 生产构建缺少令牌时直接失败，避免把「需要填写令牌」的页面发布上线
    if (process.env.VERCEL_ENV === 'production') {
        console.error('[build] 生产构建缺少 MAPBOX_TOKEN，已中止。请在 Vercel 项目环境变量中配置后重新部署。');
        process.exit(1);
    }
    console.warn('[build] 未提供 MAPBOX_TOKEN，将发布空令牌，页面会显示配置引导。');
} else if (!/^pk\.[A-Za-z0-9._-]{8,}$/.test(token)) {
    console.error('[build] MAPBOX_TOKEN 格式不正确，应为 pk. 开头的 Mapbox 公开令牌。');
    process.exit(1);
}
writeFileSync(
    tokenFile,
    '// 由 tools/build.mjs 生成，请勿提交（已加入 .gitignore）\n' +
        "window.FOOTPRINT_TOKEN = '" + token + "';\n",
    'utf8'
);

// ---- 2. 复制静态文件 ----
const FILES = ['index.html', 'style.css', 'config.js', 'script.js', 'token.js'];
const DIRS = ['assets', 'data'];

// 不清空 public/：Vercel 每次构建都是全新检出，本地重复构建直接覆盖即可
mkdirSync(outDir, { recursive: true });

let count = 0;

// 逐个 copyFileSync（不用 cpSync：部分环境对 cpSync 的覆盖路径有拦截）
function copyFile(src, dest) {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    count++;
}

for (const f of FILES) {
    const src = join(root, f);
    if (!existsSync(src)) {
        console.error('[build] 缺少文件：' + f);
        process.exit(1);
    }
    copyFile(src, join(outDir, f));
}

// 递归复制目录（assets/terrain 为地球地形瓦片）
function copyDir(srcDir, destDir) {
    mkdirSync(destDir, { recursive: true });
    for (const name of readdirSync(srcDir)) {
        if (name.startsWith('.')) continue;
        const src = join(srcDir, name);
        if (statSync(src).isDirectory()) copyDir(src, join(destDir, name));
        else copyFile(src, join(destDir, name));
    }
}

for (const d of DIRS) {
    const base = join(root, d);
    if (!existsSync(base)) continue;
    copyDir(base, join(outDir, d));
}

console.log('[build] 已生成 public/，共 ' + count + ' 个文件，令牌' + (token ? '已注入' : '为空'));
