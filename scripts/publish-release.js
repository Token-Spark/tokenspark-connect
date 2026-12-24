'use strict';
/**
 * 发布 GitHub Release 并上传本地安装包资产（幂等：已存在的 Release / 资产会跳过）。
 *
 * 用法：
 *   GITHUB_TOKEN=ghp_xxx node scripts/publish-release.js
 *   node scripts/publish-release.js --tag v0.1.4 --dry-run
 *
 * 环境变量：
 *   GITHUB_TOKEN       必填（classic: repo；fine-grained: Contents Read and write）
 *   GITHUB_REPOSITORY  默认 Token-Spark/tokenspark-connect
 *
 * 可选参数：
 *   --target <commitish>  新建 Release 时 tag 指向的提交（默认 main；补发历史版本时指定对应提交）
 *
 * 资产来源目录（按文件名去重，仅收 .exe / .dmg / .zip）：
 *   release/  release-mac-<version>/  release-mac/  release-nsis/
 */
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_REPO = 'Token-Spark/tokenspark-connect';
const ASSET_PATTERN = /\.(exe|dmg|zip)$/i;

function fail(message, hint) {
  console.error(`[publish-release] ${message}\n  修复建议：${hint}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { tag: '', dryRun: false, target: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') options.dryRun = true;
    else if (argv[i] === '--tag' && argv[i + 1]) options.tag = argv[++i];
    else if (argv[i] === '--target' && argv[i + 1]) options.target = argv[++i];
    else fail(`未知参数：${argv[i]}`, '支持 --tag <vX.Y.Z>、--target <commit> 与 --dry-run。');
  }
  return options;
}

function resolveVersion(tag) {
  if (tag) return { tag, version: tag.replace(/^v/i, '') };
  const latestYml = path.join(ROOT, 'release', 'latest.yml');
  if (!fs.existsSync(latestYml)) {
    fail('未找到 release/latest.yml，无法推断版本号', '用 --tag vX.Y.Z 显式指定版本，或先执行 npm run dist:win。');
  }
  const match = fs.readFileSync(latestYml, 'utf8').match(/^version:\s*(.+)$/m);
  if (!match) fail('release/latest.yml 缺少 version 字段', '检查 latest.yml 或使用 --tag 指定。');
  const version = match[1].trim();
  return { tag: tag || `v${version}`, version };
}

function collectAssets(version) {
  const dirs = ['release', `release-mac-${version}`, 'release-mac', 'release-nsis'];
  const byName = new Map();
  for (const dirName of dirs) {
    const dir = path.join(ROOT, dirName);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!ASSET_PATTERN.test(entry) || byName.has(entry)) continue;
      if (!entry.includes(`-${version}-`)) continue;
      byName.set(entry, path.join(dir, entry));
    }
  }
  if (byName.size === 0) {
    fail(`在 release 目录中未找到版本 ${version} 的安装包（.exe/.dmg/.zip）`,
      '先执行 npm run dist:win / dist:mac 生成对应版本产物。');
  }
  return [...byName.entries()].map(([name, filePath]) => ({ name, filePath, size: fs.statSync(filePath).size }));
}

function requestJson(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const payload = body ? JSON.stringify(body) : null;
    const request = https.request({
      method,
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: Object.assign({
        'User-Agent': 'tokenspark-connect-publish-release',
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`
      }, payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
    }, (response) => {
      let raw = '';
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => {
        let parsed = null;
        try { parsed = raw ? JSON.parse(raw) : null; } catch (error) { /* 保留原始文本 */ }
        resolve({ status: response.statusCode, data: parsed, raw });
      });
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

function uploadAsset(uploadUrl, token, asset) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(String(uploadUrl).replace(/\{[^}]*\}/g, ''));
    urlObj.searchParams.set('name', asset.name);
    const request = https.request({
      method: 'POST',
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: {
        'User-Agent': 'tokenspark-connect-publish-release',
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': asset.size
      }
    }, (response) => {
      let raw = '';
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (error) { /* 忽略 */ }
        resolve({ status: response.statusCode, data: parsed, raw });
      });
    });
    request.on('error', reject);
    fs.createReadStream(asset.filePath).on('error', reject).pipe(request);
  });
}

function releaseBody(version) {
  return [
    `Token Spark Connect ${version}`,
    '',
    '- Windows x64：NSIS 安装包（`.exe`）',
    '- macOS：Apple Silicon 与 Intel 的 zip 包',
    '',
    '详细说明与校验值见项目主页：https://token-spark.github.io/tokenspark-connect/'
  ].join('\n');
}

async function ensureRelease(repo, tag, token, target) {
  const existing = await requestJson('GET', `https://api.github.com/repos/${repo}/releases/tags/${tag}`, token);
  if (existing.status === 200) return { release: existing.data, created: false };
  if (existing.status !== 404) {
    fail(`查询 Release 失败：HTTP ${existing.status}`, existing.raw.slice(0, 200) || '检查网络与 Token 权限。');
  }
  const body = {
    tag_name: tag,
    name: tag,
    body: releaseBody(tag.replace(/^v/i, '')),
    draft: false,
    prerelease: false
  };
  if (target) body.target_commitish = target;
  const created = await requestJson('POST', `https://api.github.com/repos/${repo}/releases`, token, body);
  if (created.status !== 201) {
    fail(`创建 Release 失败：HTTP ${created.status}`, created.raw.slice(0, 300) || '确认 Token 具备 Contents 写入权限。');
  }
  return { release: created.data, created: true };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const token = process.env.GITHUB_TOKEN || '';
  const { tag, version } = resolveVersion(args.tag);
  const assets = collectAssets(version);

  console.log(`[publish-release] 仓库 ${repo} · 版本 ${tag} · ${assets.length} 个安装包`);
  for (const asset of assets) {
    console.log(`  - ${asset.name} (${(asset.size / 1024 / 1024).toFixed(1)} MB)`);
  }
  if (args.dryRun) {
    console.log('[publish-release] --dry-run 模式，未调用 GitHub API。');
    return;
  }
  if (!token) {
    fail('缺少 GITHUB_TOKEN', '设置环境变量 GITHUB_TOKEN 后重试；Token 需具备仓库 Contents 写入权限。');
  }

  const { release, created } = await ensureRelease(repo, tag, token, args.target);
  console.log(`[publish-release] Release ${created ? '已创建' : '已存在'}：${release.html_url}`);

  const existingNames = new Set((release.assets || []).map((item) => item.name));
  for (const asset of assets) {
    if (existingNames.has(asset.name)) {
      console.log(`  = 跳过已上传：${asset.name}`);
      continue;
    }
    const uploaded = await uploadAsset(release.upload_url, token, asset);
    if (uploaded.status !== 201) {
      fail(`上传失败：${asset.name}（HTTP ${uploaded.status}）`, uploaded.raw.slice(0, 300) || '检查文件大小与网络。');
    }
    console.log(`  + 已上传：${asset.name} -> ${uploaded.data.browser_download_url}`);
  }
  console.log(`[publish-release] 完成：${release.html_url}`);
}

main().catch((error) => fail(`执行失败：${error.message}`, '检查网络连接与 GITHUB_TOKEN 权限。'));
