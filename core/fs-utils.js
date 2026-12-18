const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ConnectError } = require('./errors');

const MAX_CONFIG_BYTES = 4 * 1024 * 1024;

function sha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function lstatOrNull(filePath) {
  try { return fs.lstatSync(filePath); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function assertNotSymlink(filePath) {
  const stat = lstatOrNull(filePath);
  if (stat && stat.isSymbolicLink()) {
    throw new ConnectError('SYMLINK_REJECTED', `为避免覆盖其他文件，不写入符号链接：${filePath}`);
  }
}

function readSnapshot(filePath, { allowMissing = true } = {}) {
  const stat = lstatOrNull(filePath);
  if (!stat) {
    if (!allowMissing) throw new ConnectError('FILE_NOT_FOUND', `文件不存在：${filePath}`);
    return { path: filePath, exists: false, content: '', hash: null, mode: null };
  }
  if (stat.isSymbolicLink()) throw new ConnectError('SYMLINK_REJECTED', `不读取符号链接配置：${filePath}`);
  if (!stat.isFile()) throw new ConnectError('NOT_A_FILE', `配置路径不是普通文件：${filePath}`);
  if (stat.size > MAX_CONFIG_BYTES) throw new ConnectError('FILE_TOO_LARGE', `配置文件超过 4 MiB，已停止处理：${filePath}`);
  let content;
  try {
    const buffer = fs.readFileSync(filePath);
    content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (error) {
    throw new ConnectError('INVALID_ENCODING', `配置文件不是有效 UTF-8：${filePath}`, { cause: error.message });
  }
  return { path: filePath, exists: true, content, hash: sha256(content), mode: stat.mode & 0o777 };
}

function ensureParent(filePath) {
  const parent = path.dirname(filePath);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  return parent;
}

function atomicWrite(filePath, content, { mode = 0o600 } = {}) {
  assertNotSymlink(filePath);
  const parent = ensureParent(filePath);
  const temporary = path.join(parent, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', mode);
    fs.writeFileSync(descriptor, content, 'utf8');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, filePath);
    fs.chmodSync(filePath, mode);
    try {
      const directoryDescriptor = fs.openSync(parent, 'r');
      fs.fsyncSync(directoryDescriptor);
      fs.closeSync(directoryDescriptor);
    } catch { /* 某些 Windows 文件系统不支持目录 fsync，文件本身已 fsync。 */ }
  } catch (error) {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
    try { fs.unlinkSync(temporary); } catch {}
    throw new ConnectError('ATOMIC_WRITE_FAILED', `写入失败：${filePath}`, { cause: error.message });
  }
}

function assertUnchanged(filePath, expected) {
  const current = readSnapshot(filePath);
  if (current.exists !== expected.exists || current.hash !== expected.hash) {
    throw new ConnectError('EXTERNAL_MODIFICATION', `预览后配置已被其他程序修改，未覆盖：${filePath}`, {
      path: filePath, expectedHash: expected.hash, currentHash: current.hash
    });
  }
  return current;
}

function removeFile(filePath) {
  assertNotSymlink(filePath);
  try { fs.unlinkSync(filePath); } catch (error) {
    if (error.code !== 'ENOENT') throw new ConnectError('DELETE_FAILED', `无法删除文件：${filePath}`, { cause: error.message });
  }
}

module.exports = { sha256, readSnapshot, atomicWrite, assertUnchanged, assertNotSymlink, removeFile, ensureParent };
