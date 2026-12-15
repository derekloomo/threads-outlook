import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const EXTENSION_DIR = path.join(ROOT_DIR, 'extension');
const MANIFEST_JSON_PATH = path.join(EXTENSION_DIR, 'manifest.json');
const EXTENSION_VERSION_RE = /^\d+(\.\d+){0,3}$/;
const EXTERNAL_URL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const HTML_ASSET_ATTR_RE = /<(?:link|script|img)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(metaUrl));
  const entryPath = path.resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === entryPath.toLowerCase();
  }
  return selfPath === entryPath;
}

function readJsonFile(filePath, label, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing ${label}: ${path.relative(ROOT_DIR, filePath)}`);
    return null;
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    errors.push(`Failed to read ${label}: ${err.message}`);
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${label}: ${err.message}`);
    return null;
  }
}

function isInsideExtension(absPath) {
  const rel = path.relative(EXTENSION_DIR, absPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function normalizePosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function checkReferencedFile(relPath, sourceLabel, baseDir, checkedFiles, errors) {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    errors.push(`Invalid empty path in ${sourceLabel}`);
    return null;
  }

  const cleanRel = relPath.trim();
  const absPath = path.resolve(baseDir, cleanRel);
  if (!isInsideExtension(absPath)) {
    errors.push(`Path escapes extension/ in ${sourceLabel}: ${cleanRel}`);
    return null;
  }

  const extRel = normalizePosix(path.relative(EXTENSION_DIR, absPath));
  if (!fs.existsSync(absPath)) {
    errors.push(`Missing file referenced by ${sourceLabel}: ${extRel}`);
    return null;
  }

  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch (err) {
    errors.push(`Unable to stat ${extRel} (from ${sourceLabel}): ${err.message}`);
    return null;
  }

  if (!stat.isFile()) {
    errors.push(`Expected a file for ${sourceLabel}, found non-file: ${extRel}`);
    return null;
  }

  if (stat.size === 0) {
    errors.push(`Referenced file is empty (${sourceLabel}): ${extRel}`);
  }

  checkedFiles.add(extRel);
  return absPath;
}

function collectJsFiles(dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.js')) {
      out.push(fullPath);
    }
  }
  return out;
}

function validateIconMap(iconValue, sourceLabel, checkedFiles, errors) {
  if (typeof iconValue === 'string') {
    checkReferencedFile(iconValue, sourceLabel, EXTENSION_DIR, checkedFiles, errors);
    return;
  }

  if (iconValue && typeof iconValue === 'object' && !Array.isArray(iconValue)) {
    const entries = Object.entries(iconValue);
    if (entries.length === 0) {
      errors.push(`${sourceLabel} must not be empty`);
      return;
    }
    for (const [size, iconPath] of entries) {
      checkReferencedFile(iconPath, `${sourceLabel}["${size}"]`, EXTENSION_DIR, checkedFiles, errors);
    }
    return;
  }

  errors.push(`${sourceLabel} must be a file path string or size-to-path object`);
}

function validatePopupHtml(popupAbsPath, checkedFiles, errors) {
  let html;
  try {
    html = fs.readFileSync(popupAbsPath, 'utf8');
  } catch (err) {
    errors.push(`Failed to read popup HTML: ${err.message}`);
    return;
  }

  const popupDir = path.dirname(popupAbsPath);
  const popupRel = normalizePosix(path.relative(EXTENSION_DIR, popupAbsPath));
  const referencedLocalAssets = new Set();

  HTML_ASSET_ATTR_RE.lastIndex = 0;
  let match;
  while ((match = HTML_ASSET_ATTR_RE.exec(html)) !== null) {
    const rawRef = match[1].trim();
    if (!rawRef || EXTERNAL_URL_RE.test(rawRef)) {
      continue;
    }
    const assetPath = rawRef.split(/[?#]/)[0];
    if (!assetPath) {
      continue;
    }
    referencedLocalAssets.add(path.basename(assetPath));
    checkReferencedFile(assetPath, `${popupRel} reference "${rawRef}"`, popupDir, checkedFiles, errors);
  }

  for (const requiredAsset of ['popup.css', 'popup.js']) {
    if (!referencedLocalAssets.has(requiredAsset)) {
      errors.push(`${popupRel} must reference ${requiredAsset}`);
    }
    checkReferencedFile(requiredAsset, `${popupRel} required asset`, popupDir, checkedFiles, errors);
  }
}

export function verify({ throwOnError = true } = {}) {
  const errors = [];
  const checkedFiles = new Set();

  const pkg = readJsonFile(PACKAGE_JSON_PATH, 'package.json', errors);
  const manifest = readJsonFile(MANIFEST_JSON_PATH, 'extension/manifest.json', errors);

  if (pkg) {
    if (typeof pkg.version !== 'string' || pkg.version.trim() === '') {
      errors.push('package.json must define a non-empty string "version"');
    }
  }

  if (manifest) {
    if (manifest.manifest_version !== 3) {
      errors.push(
        `extension/manifest.json must set manifest_version to 3 (found ${JSON.stringify(manifest.manifest_version)})`
      );
    }

    if (typeof manifest.name !== 'string' || manifest.name.trim() === '') {
      errors.push('extension/manifest.json must define a non-empty string "name"');
    }

    if (typeof manifest.version !== 'string' || !EXTENSION_VERSION_RE.test(manifest.version)) {
      errors.push(
        `extension/manifest.json has invalid version ${JSON.stringify(manifest.version)} (expected 1 to 4 dot-separated integers)`
      );
    } else if (pkg && typeof pkg.version === 'string' && manifest.version !== pkg.version) {
      errors.push(
        `Version mismatch: extension/manifest.json is "${manifest.version}" but package.json is "${pkg.version}"`
      );
    }

    if (manifest.icons !== undefined) {
      validateIconMap(manifest.icons, 'manifest.icons', checkedFiles, errors);
    } else {
      errors.push('extension/manifest.json must define "icons"');
    }

    if (manifest.action && typeof manifest.action === 'object') {
      if (manifest.action.default_icon !== undefined) {
        validateIconMap(manifest.action.default_icon, 'manifest.action.default_icon', checkedFiles, errors);
      }
      if (typeof manifest.action.default_popup === 'string') {
        const popupAbsPath = checkReferencedFile(
          manifest.action.default_popup,
          'manifest.action.default_popup',
          EXTENSION_DIR,
          checkedFiles,
          errors
        );
        if (popupAbsPath) {
          validatePopupHtml(popupAbsPath, checkedFiles, errors);
        }
      } else {
        errors.push('extension/manifest.json must define "action.default_popup"');
      }
    } else {
      errors.push('extension/manifest.json must define "action"');
    }

    if (manifest.background && typeof manifest.background === 'object') {
      if (typeof manifest.background.service_worker === 'string') {
        checkReferencedFile(
          manifest.background.service_worker,
          'manifest.background.service_worker',
          EXTENSION_DIR,
          checkedFiles,
          errors
        );
      } else {
        errors.push('extension/manifest.json must define "background.service_worker"');
      }
    } else {
      errors.push('extension/manifest.json must define "background"');
    }

    if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
      manifest.content_scripts.forEach((group, idx) => {
        if (!group || typeof group !== 'object') {
          errors.push(`manifest.content_scripts[${idx}] must be an object`);
          return;
        }
        if (group.css !== undefined) {
          if (!Array.isArray(group.css)) {
            errors.push(`manifest.content_scripts[${idx}].css must be an array`);
          } else {
            group.css.forEach((cssPath, cssIdx) => {
              checkReferencedFile(
                cssPath,
                `manifest.content_scripts[${idx}].css[${cssIdx}]`,
                EXTENSION_DIR,
                checkedFiles,
                errors
              );
            });
          }
        }
        if (group.js !== undefined) {
          if (!Array.isArray(group.js)) {
            errors.push(`manifest.content_scripts[${idx}].js must be an array`);
          } else {
            group.js.forEach((jsPath, jsIdx) => {
              checkReferencedFile(
                jsPath,
                `manifest.content_scripts[${idx}].js[${jsIdx}]`,
                EXTENSION_DIR,
                checkedFiles,
                errors
              );
            });
          }
        }
      });
    } else {
      errors.push('extension/manifest.json must define a non-empty "content_scripts" array');
    }
  }

  let jsFiles = [];
  if (fs.existsSync(EXTENSION_DIR) && fs.statSync(EXTENSION_DIR).isDirectory()) {
    jsFiles = collectJsFiles(EXTENSION_DIR);
    if (jsFiles.length === 0) {
      errors.push('No .js files found under extension/');
    }

    for (const jsFile of jsFiles) {
      const relPath = normalizePosix(path.relative(ROOT_DIR, jsFile));
      const check = spawnSync(process.execPath, ['--check', jsFile], {
        encoding: 'utf8',
      });
      if (check.error) {
        errors.push(`Failed to run node --check on ${relPath}: ${check.error.message}`);
      } else if (check.status !== 0) {
        const detail = (check.stderr || check.stdout || `exit code ${check.status}`).trim();
        errors.push(`Syntax error in ${relPath}:\n${detail}`);
      }
    }
  } else {
    errors.push('Missing extension/ directory');
  }

  const result = {
    ok: errors.length === 0,
    version: manifest?.version ?? null,
    manifest,
    checkedFiles: Array.from(checkedFiles).sort(),
    jsFiles: jsFiles.map((filePath) => normalizePosix(path.relative(EXTENSION_DIR, filePath))),
    errors,
  };

  if (!result.ok && throwOnError) {
    const err = new Error(`Verification failed with ${errors.length} error(s):\n- ${errors.join('\n- ')}`);
    err.errors = errors;
    throw err;
  }

  return result;
}

if (isDirectRun(import.meta.url)) {
  try {
    const result = verify();
    console.log(
      `[verify] OK — v${result.version} (${result.checkedFiles.length} referenced files verified, ${result.jsFiles.length} JS files passed node --check)`
    );
  } catch (err) {
    console.error('[verify] FAILED:');
    const list = Array.isArray(err?.errors) ? err.errors : [err?.message || String(err)];
    for (const message of list) {
      console.error(`  - ${message}`);
    }
    process.exit(1);
  }
}
