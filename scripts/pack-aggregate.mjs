// Aggregate the ohdev split packages into ONE self-contained HAR
// (`@ylong-rs/ohrs-ability`), the ylong-rs packaging layout.
//
// Source of truth is still the ohdev tree:
//   - `native_ability/` is the core package (`@ohos-rs/ability`)
//   - `plugins/<name>/` are the per-plugin packages
// This script stages everything into `package/` and tars it to `ability.har`:
//   - core metadata, `index.ets`, `BuildProfile.ets`, rules, licenses and
//     `src/main/{module.json5,ets,resources}` are copied from `native_ability/`
//   - staged `oh-package.json5` is renamed to `@ylong-rs/ohrs-ability` with the
//     Eulogizethesun repository URL (version follows `native_ability/`)
//   - every plugin's `.ets` files are copied under
//     `package/src/main/ets/plugins/<name>/` with imports rewritten:
//       `@ohos-rs/ability`                -> `../../ability_exports`
//       `@ohos-rs/ability-plugin-<other>` -> `../<other>/index`
//   - `package/src/main/ets/ability_exports.ets` is generated from
//     `native_ability/index.ets` (paths stripped to `./...`) so plugins resolve
//     core symbols without a module-name cycle
//   - each plugin's `index.ets` exports are appended to `package/index.ets`
//   - `package/src/main/ets/plugins/all.ets` exports `allBridgePlugins:
//     LazyPlugin[]`, a factory for every bridge plugin class in the HAR
//
// Plugins stay standalone-buildable: their source keeps
// `from "@ohos-rs/ability"`; only the staged copies are rewritten.
//
// Run from anywhere: `node scripts/pack-aggregate.mjs` (or `pnpm run pack`,
// or `pack.bat`). Keep the PLUGINS table in sync when adding/removing plugins;
// the script throws if a plugin directory with `src/main/ets` is unlisted.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_CORE = path.join(ROOT, 'native_ability');
const STAGE = path.join(ROOT, 'package');
const OUTPUT = path.join(ROOT, 'ability.har');

const AGGREGATE_NAME = '@ylong-rs/ohrs-ability';
const AGGREGATE_REPO = 'https://github.com/Eulogizethesun/openharmony-ability.git';

// (plugin dir, bridge plugin classes in factory order)
const PLUGINS = [
  { name: 'accessibility', classes: ['AccessibilityPlugin'] },
  { name: 'account', classes: ['AccountPlugin'] },
  { name: 'app-control', classes: ['AppControlPlugin'] },
  { name: 'audio', classes: ['AudioPlugin'] },
  { name: 'autostart', classes: ['AutostartPlugin'] },
  { name: 'clipboard', classes: ['ClipboardPlugin'] },
  { name: 'deep-link', classes: ['DeepLinkPlugin'] },
  { name: 'fault-injection', classes: ['FaultInjectionPlugin'] },
  { name: 'files', classes: ['FilesPlugin'] },
  { name: 'menu', classes: ['MenuPlugin'] },
  { name: 'navigation', classes: ['NavigationPlugin'] },
  { name: 'notification', classes: ['NotificationPlugin'] },
  { name: 'permission', classes: ['PermissionPlugin'] },
  { name: 'resource', classes: ['ResourcePlugin'] },
  { name: 'statusbar', classes: ['StatusbarPlugin'] },
  { name: 'system-state', classes: ['SystemStatePlugin'] },
  { name: 'updater', classes: ['UpdaterPlugin'] },
  { name: 'url', classes: ['UrlPlugin'] },
  { name: 'webview', classes: ['WebviewPlugin', 'WebviewSyncPlugin'] },
  { name: 'window', classes: ['WindowPlugin'] },
];

const CORE_METADATA = [
  'oh-package.json5',
  'index.ets',
  'build-profile.json5',
  'BuildProfile.ets',
  'hvigorfile.ts',
  'obfuscation-rules.txt',
  'consumer-rules.txt',
  'CHANGELOG.md',
  'README.md',
  'README.zh-CN.md',
];

// `native_ability/LICENSE*` are `../` symlinks that Windows checkouts
// materialize as broken reference text; take the real license texts from the
// repository root instead (same rule as the OHPM publish flow).
const ROOT_LICENSES = [
  { file: 'LICENSE', minBytes: 100 },
  { file: 'LICENSE-APACHE', minBytes: 1000 },
  { file: 'LICENSE-MIT', minBytes: 500 },
];

// Package-name references in the staged READMEs follow the aggregate identity,
// while `@ohos-rs/ability-plugin-*` references are deliberately left alone.
const PACKAGE_NAME_REWRITE = /@ohos-rs\/ability(?!-)/g;

function fail(message) {
  console.error(`[pack] ${message}`);
  process.exit(1);
}

function walkFiles(dir, filter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, filter));
    } else if (!filter || filter(full)) {
      out.push(full);
    }
  }
  return out;
}

function rewritePluginSpecifiers(source, corePath, siblingPrefix) {
  return source
    .replace(
      /from\s+(['"])@ohos-rs\/ability-plugin-([a-z0-9-]+)\1/g,
      (_match, quote, other) => `from ${quote}${siblingPrefix}${other}/index${quote}`,
    )
    .replace(
      /from\s+(['"])@ohos-rs\/ability\1/g,
      (_match, quote) => `from ${quote}${corePath}${quote}`,
    );
}

function assertPluginsTableComplete() {
  const listed = new Set(PLUGINS.map((plugin) => plugin.name));
  const pluginsRoot = path.join(ROOT, 'plugins');
  for (const entry of fs.readdirSync(pluginsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!fs.existsSync(path.join(pluginsRoot, entry.name, 'src', 'main', 'ets'))) continue;
    if (!listed.has(entry.name)) {
      fail(`plugins/${entry.name} has src/main/ets but is missing from PLUGINS in scripts/pack-aggregate.mjs`);
    }
  }
}

function stageCore() {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.rmSync(OUTPUT, { force: true });
  fs.mkdirSync(STAGE, { recursive: true });

  for (const file of CORE_METADATA) {
    const src = path.join(SRC_CORE, file);
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, path.join(STAGE, file));
  }

  for (const { file, minBytes } of ROOT_LICENSES) {
    const src = path.join(ROOT, file);
    if (!fs.existsSync(src) || fs.statSync(src).size < minBytes) {
      fail(`repository-root ${file} is missing or suspiciously small (expected real license text)`);
    }
    fs.copyFileSync(src, path.join(STAGE, file));
  }

  for (const readme of ['README.md', 'README.zh-CN.md']) {
    const staged = path.join(STAGE, readme);
    if (!fs.existsSync(staged)) continue;
    const source = fs.readFileSync(staged, 'utf8');
    fs.writeFileSync(staged, source.replace(PACKAGE_NAME_REWRITE, AGGREGATE_NAME));
  }

  const srcMain = path.join(SRC_CORE, 'src', 'main');
  const stageMain = path.join(STAGE, 'src', 'main');
  fs.mkdirSync(stageMain, { recursive: true });
  fs.copyFileSync(path.join(srcMain, 'module.json5'), path.join(stageMain, 'module.json5'));
  fs.cpSync(path.join(srcMain, 'ets'), path.join(stageMain, 'ets'), { recursive: true });
  fs.cpSync(path.join(srcMain, 'resources'), path.join(stageMain, 'resources'), { recursive: true });

  const manifestPath = path.join(STAGE, 'oh-package.json5');
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const before = manifest;
  manifest = manifest.replace(
    /("name"\s*:\s*)"@ohos-rs\/ability"/,
    `$1"${AGGREGATE_NAME}"`,
  );
  manifest = manifest.replace(
    /("repository"\s*:\s*)"[^"]*"/,
    `$1"${AGGREGATE_REPO}"`,
  );
  if (manifest === before || !manifest.includes(AGGREGATE_NAME) || !manifest.includes(AGGREGATE_REPO)) {
    fail('failed to rename staged oh-package.json5 to the aggregate package identity');
  }
  fs.writeFileSync(manifestPath, manifest);
  return manifest;
}

function stagePlugins() {
  const stageEts = path.join(STAGE, 'src', 'main', 'ets');
  const stagePlugins = path.join(stageEts, 'plugins');
  fs.rmSync(stagePlugins, { recursive: true, force: true });
  fs.mkdirSync(stagePlugins, { recursive: true });

  for (const plugin of PLUGINS) {
    const pluginRoot = path.join(ROOT, 'plugins', plugin.name);
    const srcEts = path.join(pluginRoot, 'src', 'main', 'ets');
    if (!fs.existsSync(srcEts)) {
      fail(`plugin ets dir not found: ${srcEts}`);
    }
    const dstDir = path.join(stagePlugins, plugin.name);
    const files = walkFiles(srcEts, (file) => file.endsWith('.ets'));
    for (const file of files) {
      const rel = path.relative(srcEts, file).split(path.sep).join('/');
      const dst = path.join(dstDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const depth = path.posix.dirname(rel) === '.' ? 0 : path.posix.dirname(rel).split('/').length;
      const corePath = `${'../'.repeat(depth + 2)}ability_exports`;
      const siblingPrefix = '../'.repeat(depth + 1);
      const source = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(dst, rewritePluginSpecifiers(source, corePath, siblingPrefix));
    }
    for (const cls of plugin.classes) {
      const clsFile = path.join(dstDir, `${cls}.ets`);
      if (!fs.existsSync(clsFile)) {
        fail(`plugin class file missing after copy: ${clsFile}`);
      }
    }

    // Copy the plugin barrel as plugins/<name>/index.ets so sibling plugins
    // can import `../<other>/index` (e.g. statusbar -> menu helpers).
    const pluginIndex = path.join(pluginRoot, 'index.ets');
    if (fs.existsSync(pluginIndex)) {
      const source = fs.readFileSync(pluginIndex, 'utf8');
      const rewritten = rewritePluginSpecifiers(source, '../../ability_exports', '../').replace(
        /from\s+(['"])\.\/src\/main\/ets\//g,
        (_match, quote) => `from ${quote}./`,
      );
      fs.writeFileSync(path.join(dstDir, 'index.ets'), rewritten);
    }
    console.log(`  plugin: ${plugin.name} (${files.length} file(s)) -> plugins/${plugin.name}/`);
  }
}

function writeBarrel() {
  const barrelPath = path.join(STAGE, 'src', 'main', 'ets', 'ability_exports.ets');
  const source = fs.readFileSync(path.join(SRC_CORE, 'index.ets'), 'utf8');
  fs.writeFileSync(barrelPath, source.replaceAll('./src/main/ets/', './'));
  console.log('  barrel: package/src/main/ets/ability_exports.ets');
}

function appendPluginExports() {
  const pkgIndex = path.join(STAGE, 'index.ets');
  let appended = '\n// === Bridge plugins (aggregated from plugins/ - see scripts/pack-aggregate.mjs) ===\n';
  for (const plugin of PLUGINS) {
    const pluginIndex = path.join(ROOT, 'plugins', plugin.name, 'index.ets');
    if (!fs.existsSync(pluginIndex)) {
      fail(`plugin index.ets not found: ${pluginIndex}`);
    }
    const source = fs.readFileSync(pluginIndex, 'utf8').trimEnd();
    const rewritten = rewritePluginSpecifiers(
      source,
      './src/main/ets/ability_exports',
      './src/main/ets/plugins/',
    ).replace(
      /from\s+(['"])\.\/src\/main\/ets\//g,
      (_match, quote) => `from ${quote}./src/main/ets/plugins/${plugin.name}/`,
    );
    appended += `\n// --- plugins/${plugin.name} ---\n${rewritten}\n`;
  }
  appended += '\nexport { allBridgePlugins } from "./src/main/ets/plugins/all";\n';
  fs.appendFileSync(pkgIndex, appended);
  console.log(`  index: appended ${PLUGINS.length} plugin export groups + allBridgePlugins to package/index.ets`);
}

function writeAllBridgePlugins() {
  const allEts = [];
  allEts.push("import { LazyPlugin } from '../ability/type';", '');
  for (const plugin of PLUGINS) {
    for (const cls of plugin.classes) {
      allEts.push(`import { ${cls} } from './${plugin.name}/${cls}';`);
    }
  }
  allEts.push(
    '',
    '// Ready-made factory array for NativeAbility#bridgePlugins (see scripts/pack-aggregate.mjs).',
    'export const allBridgePlugins: LazyPlugin[] = [',
  );
  for (const plugin of PLUGINS) {
    for (const cls of plugin.classes) {
      allEts.push(`  new LazyPlugin(() => new ${cls}()),`);
    }
  }
  allEts.push(']');
  const allPath = path.join(STAGE, 'src', 'main', 'ets', 'plugins', 'all.ets');
  fs.writeFileSync(allPath, `${allEts.join('\n')}\n`);
  console.log(`  all:    ${allPath} (${PLUGINS.reduce((n, p) => n + p.classes.length, 0)} factories)`);
}

// The aggregate HAR must be self-contained: no `@ohos-rs/*` package specifier
// may survive under package/, and every relative import must resolve inside
// the staged tree.
function assertSelfContained() {
  const problems = [];
  const etsFiles = walkFiles(path.join(STAGE, 'src'), (file) => file.endsWith('.ets'));
  const pkgIndex = path.join(STAGE, 'index.ets');
  if (fs.existsSync(pkgIndex)) etsFiles.push(pkgIndex);

  for (const file of etsFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const lines = source.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/^\s*\/\//.test(line)) return;
      if (/\bfrom\s+['"]@ohos-rs\//.test(line)) {
        problems.push(`${path.relative(ROOT, file)}:${index + 1}: unrewritten @ohos-rs specifier: ${line.trim()}`);
      }
    });
    const importRe = /\bfrom\s+['"](\.\.?\/[^'"]+)['"]/g;
    for (const match of source.matchAll(importRe)) {
      const spec = match[1];
      const base = path.resolve(path.dirname(file), spec);
      const candidates = [base, `${base}.ets`, path.join(base, 'index.ets')];
      if (!candidates.some((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())) {
        problems.push(`${path.relative(ROOT, file)}: unresolved relative import: ${spec}`);
      }
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`  [pack] ${problem}`);
    fail('aggregate HAR is not self-contained');
  }
  console.log('  guard:  no residual @ohos-rs specifiers, all relative imports resolve');
}

function packHar() {
  const result = spawnSync('tar', ['-czf', 'ability.har', 'package'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.error) fail(`failed to run tar: ${result.error.message}`);
  if (result.status !== 0) fail(`tar exited with code ${result.status}`);
}

function main() {
  assertPluginsTableComplete();
  console.log('[pack] staging aggregate HAR from native_ability + plugins');
  const manifest = stageCore();
  const version = /"version"\s*:\s*"([^"]+)"/.exec(manifest)?.[1] ?? 'unknown';
  stagePlugins();
  writeBarrel();
  appendPluginExports();
  writeAllBridgePlugins();
  assertSelfContained();
  packHar();
  console.log(`[pack] ${AGGREGATE_NAME}@${version} -> ${OUTPUT}`);
}

main();
