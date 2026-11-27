#!/usr/bin/env node
/**
 * 生成 token.js（Mapbox 公开令牌），令牌不进入版本库。
 *
 * 用法：
 *   MAPBOX_TOKEN=pk.xxxx node tools/gen-token.mjs
 *   node tools/gen-token.mjs pk.xxxx          # 直接传参，便于本地一次性生成
 *
 * 部署（Vercel）：在项目环境变量中配置 MAPBOX_TOKEN，构建命令设为
 *   node tools/gen-token.mjs
 *
 * 未提供令牌时写出空文件并给出提示：页面会显示「需要填写 Mapbox 令牌」引导，
 * 而不是因缺少 token.js 报 404。
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'token.js');

const fromEnv = process.env.MAPBOX_TOKEN || '';
const fromArg = process.argv[2] || '';
const token = (fromArg || fromEnv).trim();

const header = '// 由 tools/gen-token.mjs 生成，请勿提交（已加入 .gitignore）\n';

if (!token) {
    writeFileSync(outFile, header + "window.FOOTPRINT_TOKEN = '';\n", 'utf8');
    console.warn('[gen-token] 未提供 MAPBOX_TOKEN，已写入空令牌：页面会显示配置引导。');
    process.exit(0);
}

if (!/^pk\.[A-Za-z0-9._-]{8,}$/.test(token)) {
    console.error('[gen-token] 令牌格式不正确，应为 pk. 开头的 Mapbox 公开令牌。');
    process.exit(1);
}

writeFileSync(outFile, header + "window.FOOTPRINT_TOKEN = '" + token + "';\n", 'utf8');
console.log('[gen-token] 已写入 token.js（' + token.slice(0, 10) + '…，长度 ' + token.length + '）');
