'use strict';
/**
 * 生成 docs/assets/releases.json（标准规范的 Release 清单）。
 *
 * 两种模式：
 *   node scripts/sync-releases.js --local   # 从本地 release 目录扫描产物（离线/私有仓库兜底）
 *   node scripts/sync-releases.js           # 从 GitHub Releases API 拉取
 *
 * 可选环境变量：
 *   GITHUB_TOKEN        私有仓库或提高 API 限额时提供
 *   GITHUB_REPOSITORY   默认 Token-Spark/tokenspark-connect
 *   OUTPUT              默认 docs/assets/releases.json
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_REPO = 'Token-Spark/tokenspark-connect';
const SCHEMA_VERSION = 1;

function fail(message, hint) {
  throw new Error(`[sync-releases] ${message}\n  修复建议：${hint}`);
}

function parseSimpleYaml(text) {
  const result = { version: '', releaseDate: '', sha512: '', size: '', files: [] };
  let inFiles = false;
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '');
    if (!line.trim()) continue;
    const match = line.match(/^(\s*)(-\s+)?([a-zA-Z0-9_]+):\s*(.*)$/);
    if (!match) continue;
    const [, indent, dash, key, value] = match;
    const clean = value.trim().replace(/^['"]|['"]$/g, '');
    if (key === 'files') {
      inFiles = true;
      continue;
    }
    if (inFiles && indent.length >= 2) {
      if (dash) {
        current = {};
        result.files.push(current);
      }
      if (current) current[key] = clean;
      continue;
    }
    inFiles = false;
    if (key in result && typeof result[key] === 'string') result[key] = clean;
  }
  return result;
}

function classifyAsset(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.blockmap') || lower.endsWith('.yml') || lower.endsWith('.json')) return null;
  const platform = /win|\.exe$/.test(lower) ? 'windows'
    : /mac|darwin|\.dmg$/.test(lower) ? 'macos' : null;
  if (!platform) return null;
  const arch = /arm64|aarch64/.test(lower) ? 'arm64' : /x64|x86_64/.test(lower) ? 'x64' : 'universal';
  return { platform, arch, kind: /\.exe$/.test(lower) ? 'installer' : 'archive' };
}

function fileSha512Base64(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

function buildDownloadUrl(repo, tag, name, explicitUrl) {
  if (explicitUrl) return explicitUrl;
  return `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;
}

async function collectLocal() {
  const entries = fs.readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^release/.test(entry.name))
    .map((entry) => entry.name);

  const assetsByVersion = new Map();
  const releaseDateByVersion = new Map();

  for (const dirName of entries) {
    const dir = path.join(ROOT, dirName);
    const ymlPath = path.join(dir, 'latest.yml');
    const dirMeta = fs.existsSync(ymlPath)
      ? parseSimpleYaml(fs.readFileSync(ymlPath, 'utf8'))
      : { version: '', releaseDate: '', files: [] };
    if (dirMeta.version && dirMeta.releaseDate && !releaseDateByVersion.has(dirMeta.version)) {
      releaseDateByVersion.set(dirMeta.version, dirMeta.releaseDate);
    }
    for (const fileName of fs.readdirSync(dir)) {
      const kind = classifyAsset(fileName);
      if (!kind) continue;
      const version = fileName.match(/(\d+\.\d+\.\d+)/)?.[1];
      if (!version) continue;
      const filePath = path.join(dir, fileName);
      const stat = fs.statSync(filePath);
      const fileMeta = dirMeta.files.find((item) => item.url === fileName);
      if (!assetsByVersion.has(version)) assetsByVersion.set(version, new Map());
      const bucket = assetsByVersion.get(version);
      if (!bucket.has(fileName)) {
        bucket.set(fileName, {
          name: fileName,
          ...kind,
          size: fileMeta?.size ? Number(fileMeta.size) : stat.size,
          sha512: fileMeta?.sha512 || await fileSha512Base64(filePath)
        });
      }
    }
  }

  const versions = [...assetsByVersion.keys()].sort(compareVersionDesc);
  return versions.map((version) => {
    const tag = `v${version}`;
    return {
      tag,
      name: tag,
      version,
      publishedAt: releaseDateByVersion.get(version) || null,
      prerelease: false,
      draft: false,
      notes: '',
      url: `https://github.com/${DEFAULT_REPO}/releases/tag/${tag}`,
      assets: [...assetsByVersion.get(version).values()].map((asset) => ({
        ...asset,
        downloadCount: 0,
        downloadUrl: buildDownloadUrl(DEFAULT_REPO, tag, asset.name)
      }))
    };
  });
}

function buildLocalFileIndex() {
  const index = new Map();
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^release/.test(entry.name)) continue;
    const dir = path.join(ROOT, entry.name);
    for (const fileName of fs.readdirSync(dir)) {
      if (classifyAsset(fileName) && !index.has(fileName)) index.set(fileName, path.join(dir, fileName));
    }
  }
  return index;
}

function compareVersionDesc(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((b[i] || 0) !== (a[i] || 0)) return (b[i] || 0) - (a[i] || 0);
  }
  return 0;
}

async function collectFromGithub(repo, token) {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=50`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'tokenspark-connect-pages-sync'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { headers });
  if (!response.ok) {
    fail(`GitHub API 返回 HTTP ${response.status}（${repo}）`,
      '确认仓库已公开或设置 GITHUB_TOKEN；若为私有仓库，Token 需具备 Contents 只读权限。');
  }
  const data = await response.json();
  if (!Array.isArray(data)) fail('GitHub API 响应格式不符合预期', '检查仓库地址与 API 返回内容。');
  const localFiles = buildLocalFileIndex();
  const hashCache = new Map();
  const localSha512 = async (name) => {
    if (hashCache.has(name)) return hashCache.get(name);
    const filePath = localFiles.get(name);
    const value = filePath ? await fileSha512Base64(filePath) : '';
    hashCache.set(name, value);
    return value;
  };
  const releases = data
    .filter((item) => !item.draft)
    .map((item) => ({
      tag: item.tag_name,
      name: item.name || item.tag_name,
      version: (item.tag_name || '').replace(/^v/i, ''),
      publishedAt: item.published_at,
      prerelease: Boolean(item.prerelease),
      draft: false,
      notes: item.body || '',
      url: item.html_url,
      assets: item.assets
        .map((asset) => {
          const kind = classifyAsset(asset.name);
          if (!kind) return null;
          return {
            name: asset.name,
            ...kind,
            size: asset.size,
            sha512: '',
            downloadCount: asset.download_count,
            downloadUrl: asset.browser_download_url
          };
        })
        .filter(Boolean)
    }))
    .filter((item) => item.assets.length > 0);
  for (const release of releases) {
    for (const asset of release.assets) {
      asset.sha512 = await localSha512(asset.name);
    }
  }
  return releases;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const token = process.env.GITHUB_TOKEN || '';
  const localMode = args.has('--local');
  const releases = localMode ? await collectLocal() : await collectFromGithub(repo, token);
  if (releases.length === 0) {
    fail('未找到任何可下载的安装包资产',
      '先执行 npm run dist:win / dist:mac 生成产物，或在 GitHub Releases 上传安装包。');
  }
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    repository: repo,
    source: localMode ? 'local' : 'github',
    generatedAt: new Date().toISOString(),
    releases
  };
  const output = path.resolve(ROOT, process.env.OUTPUT || 'docs/assets/releases.json');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  const totalAssets = releases.reduce((sum, item) => sum + item.assets.length, 0);
  console.log(`[sync-releases] 已写入 ${path.relative(ROOT, output)}：${releases.length} 个版本，${totalAssets} 个安装包（来源：${payload.source}）`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
