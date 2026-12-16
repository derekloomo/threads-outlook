import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { verify } from './verify.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSION_DIR = ROOT_DIR;
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const RUNTIME_DIRS = ['app', 'assets', 'popup'];

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_VERSION_MADE_BY_UNIX = 0x0314;
const ZIP_VERSION_NEEDED = 20;
const ZIP_FLAG_UTF8 = 0x0800;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_UNIX_FILE_ATTR = 0x81a40000;

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let bit = 0; bit < 8; bit += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(metaUrl));
  const entryPath = path.resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === entryPath.toLowerCase();
  }
  return selfPath === entryPath;
}

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function shouldSkipEntry(name) {
  if (name.startsWith('.')) return true;
  const lower = name.toLowerCase();
  if (lower === 'thumbs.db') return true;
  if (lower.endsWith('.old')) return true;
  if (lower.endsWith('.md')) return true;
  return false;
}

function collectExtensionFiles(dir = EXTENSION_DIR, baseDir = EXTENSION_DIR, out = []) {
  if (dir === baseDir) {
    const manifestPath = path.join(baseDir, 'manifest.json');
    if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).isFile()) {
      const stat = fs.statSync(manifestPath);
      out.push({
        zipPath: 'manifest.json',
        data: fs.readFileSync(manifestPath),
        mtime: stat.mtime,
      });
    }
    for (const sub of RUNTIME_DIRS) {
      const subDir = path.join(baseDir, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        collectExtensionFiles(subDir, baseDir, out);
      }
    }
    out.sort((a, b) => (a.zipPath < b.zipPath ? -1 : a.zipPath > b.zipPath ? 1 : 0));
    return out;
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (shouldSkipEntry(entry.name)) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectExtensionFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      const zipPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      const data = fs.readFileSync(fullPath);
      const stat = fs.statSync(fullPath);
      out.push({
        zipPath,
        data,
        mtime: stat.mtime,
      });
    }
  }
  return out;
}

export function createZipBuffer(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Cannot build ZIP archive: no files collected');
  }
  if (files.length > 0xffff) {
    throw new Error(`Cannot build ZIP archive: too many files (${files.length})`);
  }

  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  let centralDirSize = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.zipPath, 'utf8');
    const rawData = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const method = useDeflate ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORE;
    const compressedData = useDeflate ? deflated : rawData;
    const checksum = crc32(rawData);
    const { dosTime, dosDate } = toDosDateTime(file.mtime instanceof Date ? file.mtime : new Date());

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(ZIP_LOCAL_HEADER_SIG, 0);
    localHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const localHeaderOffset = offset;
    localChunks.push(localHeader, nameBuf, compressedData);
    offset += localHeader.length + nameBuf.length + compressedData.length;

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(ZIP_CENTRAL_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY_UNIX, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(ZIP_UNIX_FILE_ATTR, 38);
    centralHeader.writeUInt32LE(localHeaderOffset, 42);

    centralChunks.push(centralHeader, nameBuf);
    centralDirSize += centralHeader.length + nameBuf.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

export function pack() {
  const verification = verify();
  const version = verification.version;
  const files = collectExtensionFiles(EXTENSION_DIR);
  const zipBuffer = createZipBuffer(files);

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const versionedPath = path.join(DIST_DIR, `threads-outlook-v${version}.zip`);
  const latestPath = path.join(DIST_DIR, 'threads-outlook.zip');

  fs.writeFileSync(versionedPath, zipBuffer);
  fs.writeFileSync(latestPath, zipBuffer);

  return {
    version,
    fileCount: files.length,
    bytes: zipBuffer.length,
    files: files.map((item) => item.zipPath),
    outputs: [versionedPath, latestPath],
  };
}

if (isDirectRun(import.meta.url)) {
  try {
    const result = pack();
    console.log(
      `[pack] OK — packaged ${result.fileCount} files (${result.bytes} bytes) for v${result.version}:`
    );
    for (const outPath of result.outputs) {
      console.log(`  - ${path.relative(ROOT_DIR, outPath)}`);
    }
  } catch (err) {
    console.error('[pack] FAILED:');
    const list = Array.isArray(err?.errors) ? err.errors : [err?.message || String(err)];
    for (const message of list) {
      console.error(`  - ${message}`);
    }
    process.exit(1);
  }
}
