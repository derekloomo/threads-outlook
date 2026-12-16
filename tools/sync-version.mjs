import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const MANIFEST_JSON_PATH = path.join(ROOT_DIR, 'manifest.json');
const CONFIG_JS_PATH = path.join(ROOT_DIR, 'app/config.js');
const EXTENSION_VERSION_RE = /^\d+(\.\d+){0,3}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const escapeRegExp = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function formatLocalStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${mm}${dd}-${hh}${min}`;
}

function syncConfigVersion(version, versionDisplay) {
  if (!fs.existsSync(CONFIG_JS_PATH)) return false;
  const orig = fs.readFileSync(CONFIG_JS_PATH, 'utf8');
  const safeVer = String(version || '').replace(/'/g, "\\'");
  const safeDisp = String(versionDisplay || version || '').replace(/'/g, "\\'");
  let next = orig.replace(
    /TCO\.VERSION\s*=\s*'[^']*';/,
    `TCO.VERSION = '${safeVer}';`
  );
  next = next.replace(
    /TCO\.VERSION_DISPLAY\s*=\s*'[^']*';/,
    `TCO.VERSION_DISPLAY = '${safeDisp}';`
  );
  if (next !== orig) {
    fs.writeFileSync(CONFIG_JS_PATH, next, 'utf8');
    return true;
  }
  return false;
}

function writeManifestWithKeyOrder(manifest, nextVersion, nextVersionName) {
  const ordered = {};
  let insertedVersionName = false;
  for (const [k, v] of Object.entries(manifest)) {
    if (k === 'version_name') continue;
    if (k === 'version') {
      ordered.version = nextVersion;
      if (nextVersionName) {
        ordered.version_name = nextVersionName;
        insertedVersionName = true;
      }
      continue;
    }
    ordered[k] = v;
  }
  if (nextVersionName && !insertedVersionName) {
    ordered.version_name = nextVersionName;
  }
  fs.writeFileSync(MANIFEST_JSON_PATH, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8');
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

export function syncVersion({ dev = false, explicitVersion = '' } = {}) {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  const cleanExplicit = String(explicitVersion || '').trim();
  if (!dev && cleanExplicit) {
    if (!SEMVER_RE.test(cleanExplicit)) {
      throw new Error(
        `Invalid explicit version "${cleanExplicit}": expected 3-part SemVer X.Y.Z`
      );
    }
    if (pkg.version !== cleanExplicit) {
      pkg.version = cleanExplicit;
      fs.writeFileSync(PACKAGE_JSON_PATH, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    }
  }

  const base = typeof pkg.version === 'string' ? pkg.version.trim() : '';
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_JSON_PATH, 'utf8'));
  const previousVersion = manifest.version;

  if (dev) {
    if (!SEMVER_RE.test(base)) {
      throw new Error(
        `Invalid package.json version "${pkg.version}" for --dev stamp: expected 3-part SemVer X.Y.Z`
      );
    }
    const devMatch = typeof previousVersion === 'string'
      ? previousVersion.match(new RegExp(`^${escapeRegExp(base)}\\.(\\d+)$`))
      : null;
    const prevBuild = devMatch ? Number.parseInt(devMatch[1], 10) : 0;
    const nextBuild = (Number.isFinite(prevBuild) && prevBuild >= 0 ? prevBuild : 0) + 1;
    const nextVersion = `${base}.${nextBuild}`;
    const nextVersionName = `${base}-dev.${nextBuild} (${formatLocalStamp()})`;

    writeManifestWithKeyOrder(manifest, nextVersion, nextVersionName);
    syncConfigVersion(nextVersion, nextVersionName);
    return {
      changed: true,
      dev: true,
      version: nextVersion,
      versionName: nextVersionName,
      previousVersion
    };
  }

  if (!EXTENSION_VERSION_RE.test(base)) {
    throw new Error(
      `Invalid package.json version "${pkg.version}": expected 1 to 4 dot-separated integers (e.g. 1.0.0)`
    );
  }

  const hadVersionName = Object.prototype.hasOwnProperty.call(manifest, 'version_name');
  const configChanged = syncConfigVersion(base, base);
  if (previousVersion === base && !hadVersionName) {
    return { changed: configChanged, dev: false, version: base, versionName: null, previousVersion };
  }

  writeManifestWithKeyOrder(manifest, base, null);
  return { changed: true, dev: false, version: base, versionName: null, previousVersion };
}

if (isDirectRun(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const dev = args.includes('--dev');
    const explicitVersion = args.find((a) => !a.startsWith('-')) || '';
    const result = syncVersion({ dev, explicitVersion });
    if (result.dev) {
      console.log(
        `[sync-version] Stamped dev build: ${result.previousVersion} -> ${result.version} (${result.versionName})`
      );
    } else if (result.changed) {
      console.log(
        `[sync-version] Updated manifest.json version: ${result.previousVersion} -> ${result.version}`
      );
    } else {
      console.log(`[sync-version] manifest.json is already at v${result.version}`);
    }
  } catch (err) {
    console.error(`[sync-version] FAILED: ${err?.message || String(err)}`);
    process.exit(1);
  }
}
