import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const MANIFEST_JSON_PATH = path.join(ROOT_DIR, 'extension', 'manifest.json');
const EXTENSION_VERSION_RE = /^\d+(\.\d+){0,3}$/;

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(metaUrl));
  const entryPath = path.resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === entryPath.toLowerCase();
  }
  return selfPath === entryPath;
}

export function syncVersion() {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';

  if (!EXTENSION_VERSION_RE.test(version)) {
    throw new Error(
      `Invalid package.json version "${pkg.version}": expected 1 to 4 dot-separated integers (e.g. 1.0.0)`
    );
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_JSON_PATH, 'utf8'));
  const previousVersion = manifest.version;

  if (previousVersion === version) {
    return { changed: false, version, previousVersion };
  }

  manifest.version = version;
  fs.writeFileSync(MANIFEST_JSON_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { changed: true, version, previousVersion };
}

if (isDirectRun(import.meta.url)) {
  try {
    const result = syncVersion();
    if (result.changed) {
      console.log(
        `[sync-version] Updated extension/manifest.json version: ${result.previousVersion} -> ${result.version}`
      );
    } else {
      console.log(`[sync-version] extension/manifest.json is already at v${result.version}`);
    }
  } catch (err) {
    console.error(`[sync-version] FAILED: ${err?.message || String(err)}`);
    process.exit(1);
  }
}
