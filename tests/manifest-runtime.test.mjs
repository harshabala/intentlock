import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { RUNTIME_FILES } from '../scripts/package-release.mjs';

const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);

const pages = ['console.html', 'diagnostics.html', 'history.html', 'intervention.html', 'newtab.html', 'options.html', 'popup.html'];
const isFile = (path) => access(new URL(path, root), constants.R_OK).then(() => true, () => false);

// Follows every reference out of the manifest: html src/href, css url(), js imports, and the file names in js strings.
// The first three must resolve; a string counts as a reference only when it names a file of the extension.
async function reachableFiles() {
  const manifest = JSON.parse(await readRoot('manifest.json'));
  const found = new Set();
  const missing = [];
  const queue = [['manifest.json', '-']];
  const add = (from, value, base = 'x:/') => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(value)) return;
    queue.push([new URL(value.split(/[?#]/)[0], base).pathname.slice(1), from]);
  };
  for (const value of [
    ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon), manifest.action.default_popup,
    manifest.chrome_url_overrides.newtab, manifest.background.service_worker, manifest.options_ui.page,
    ...manifest.content_scripts.flatMap((entry) => [...(entry.js || []), ...(entry.css || [])]),
    ...manifest.web_accessible_resources.flatMap((entry) => entry.resources),
  ]) add('manifest.json', value);

  while (queue.length) {
    const [path, from] = queue.pop();
    if (found.has(path)) continue;
    if (!await isFile(path)) { missing.push(`${path} (from ${from})`); continue; }
    found.add(path);
    if (!/\.(html|css|js)$/.test(path)) continue;
    const source = await readRoot(path);
    const base = `x:/${path}`;
    if (path.endsWith('.html')) for (const [, value] of source.matchAll(/(?:src|href)=["']([^"']+)["']/g)) add(path, value, base);
    if (path.endsWith('.css')) for (const [, value] of source.matchAll(/url\((?:"([^"]+)"|'[^']+'|[^"')]+)\)/g)) if (value) add(path, value, base);
    if (!path.endsWith('.js')) continue;
    const code = source.replace(/^\s*\/\/.*$/gm, '');
    for (const [, value] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g)) add(path, value, base);
    for (const [, value] of code.matchAll(/["'`/]([\w-]+(?:\/[\w-]+)*\.(?:html|png|svg|woff2|css))\b/g)) {
      if (await isFile(value)) add(path, value);
    }
  }
  return { found, missing };
}

async function readRoot(relativePath) {
  return readFile(new URL(relativePath, root), 'utf8');
}

function runNodeScript(script, args = []) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: rootPath,
    encoding: 'utf8',
  });
}

function zipEntries(zipPath) {
  const result = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, `unable to inspect ZIP:\n${result.stderr}`);
  return result.stdout.trim().split('\n').filter(Boolean);
}

function sha256(path) {
  const result = spawnSync('shasum', ['-a', '256', path], { encoding: 'utf8' });
  assert.equal(result.status, 0, `unable to hash ZIP:\n${result.stderr}`);
  return result.stdout.split(/\s+/)[0];
}

test('manifest declares alarms and a supported ordered classic content script', async () => {
  const manifest = JSON.parse(await readRoot('manifest.json'));
  const contentScript = manifest.content_scripts?.[0];

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('alarms'));
  assert.equal(manifest.background.type, 'module');
  assert.deepEqual(contentScript.js, [
    'overlay-design.js',
    'dither-engine.js',
    'page-tracker.js',
    'intervention-overlay.js',
    'checkin-prompt.js',
    'content.js',
  ]);
  assert.equal('type' in contentScript, false);
  assert.equal(contentScript.run_at, 'document_idle');

  const contentCode = await readRoot('content.js');
  assert.doesNotMatch(contentCode, /^\s*import\s/m);
  assert.match(contentCode, /IntentLock\.pageTracker/);
  assert.match(contentCode, /IntentLock\.interventionOverlay/);
});

test('manifest exposes only the packaged overlay fonts to http and https pages', async () => {
  const manifest = JSON.parse(await readRoot('manifest.json'));
  const entries = manifest.web_accessible_resources || [];
  const fontEntry = entries.find((entry) =>
    (entry.resources || []).includes('fonts/IBMPlexMono-Regular.woff2'),
  );

  assert.ok(fontEntry, "web_accessible_resources must list the overlay's font files");
  assert.deepEqual(fontEntry.resources, [
    'fonts/IBMPlexMono-Regular.woff2',
    'fonts/IBMPlexMono-Medium.woff2',
    'fonts/IBMPlexMono-SemiBold.woff2',
  ]);
  assert.equal(entries.length, 1, 'nothing else is exposed to web pages');
  assert.deepEqual(fontEntry.matches, ['http://*/*', 'https://*/*']);
});

test('every page is reachable and every runtime reference resolves', async () => {
  const { found, missing } = await reachableFiles();
  assert.deepEqual(missing, []);
  for (const page of pages) assert.ok(found.has(page), `nothing links to ${page}`);
});

test('the package holds exactly the files the extension references', async () => {
  const { found } = await reachableFiles();
  assert.equal(new Set(RUNTIME_FILES).size, RUNTIME_FILES.length, 'no file is listed twice');
  // Loaded by a computed path (the toolbar icon), or kept for its licence terms.
  const indirect = new Set([...[16, 32, 48, 128].map((size) => `icons/dark/${size}.png`), 'fonts/OFL-IBMPlexMono.txt']);
  assert.deepEqual([...found].filter((file) => !RUNTIME_FILES.includes(file)), [], 'referenced but not packaged');
  assert.deepEqual(RUNTIME_FILES.filter((file) => !found.has(file) && !indirect.has(file)), [], 'packaged but never referenced');
  for (const file of RUNTIME_FILES) assert.ok(await isFile(file), `${file} is listed but missing`);
});

test('toolbar icons are PNGs of the declared size with an alpha channel, in both themes', async () => {
  const manifest = JSON.parse(await readRoot('manifest.json'));
  assert.deepEqual(manifest.action.default_icon, manifest.icons);
  assert.deepEqual(Object.keys(manifest.icons), ['16', '32', '48', '128']);
  for (const theme of ['light', 'dark']) {
    for (const [size, path] of Object.entries(manifest.icons)) {
      const png = await readFile(new URL(path.replace('/light/', `/${theme}/`), root));
      assert.equal(png.toString('latin1', 1, 4), 'PNG');
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], `${theme} ${size}`);
      assert.equal(png[25], 6, `${theme} ${size} must have an alpha channel`);
    }
  }
});

test('package scripts provide test, static verification, packaging, and version validation', async () => {
  const packageJson = JSON.parse(await readRoot('package.json'));

  assert.equal(packageJson.type, 'module');
  assert.match(packageJson.scripts?.test || '', /node --test tests\/\*\.test\.mjs/);
  assert.match(packageJson.scripts?.['verify:static'] || '', /node --test/);
  assert.match(packageJson.scripts?.package || '', /package-release\.mjs/);
  assert.match(packageJson.scripts?.['validate:version'] || '', /validate-version\.mjs/);
});

test('release ZIP is deterministic and contains only the explicit runtime allowlist', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'intentlock-release-'));
  const firstZip = join(tempDir, 'first.zip');
  const secondZip = join(tempDir, 'second.zip');

  try {
    for (const output of [firstZip, secondZip]) {
      const result = runNodeScript('scripts/package-release.mjs', ['--output', output]);
      assert.equal(result.status, 0, `packaging failed:\n${result.stdout}\n${result.stderr}`);
    }

    assert.deepEqual(zipEntries(firstZip), RUNTIME_FILES);
    assert.deepEqual(zipEntries(secondZip), RUNTIME_FILES);
    assert.equal(sha256(firstZip), sha256(secondZip));
    assert.equal(RUNTIME_FILES.some((file) => /^(tests|docs|design|scripts|legacy-extension-source)\//.test(file)), false);
    assert.equal(RUNTIME_FILES.some((file) => /^views\/.*\.html$/.test(file)), false, 'view templates are build inputs');
    assert.equal(RUNTIME_FILES.includes('package.json'), false);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('version validation accepts a matching vX.Y.Z tag and rejects mismatches', async () => {
  const manifest = JSON.parse(await readRoot('manifest.json'));
  const matching = runNodeScript('scripts/validate-version.mjs', [`v${manifest.version}`]);
  assert.equal(matching.status, 0, matching.stderr);

  const mismatched = runNodeScript('scripts/validate-version.mjs', ['v0.0.0']);
  assert.notEqual(mismatched.status, 0);
});

test('Chrome version parsing enforces component bounds, shape, and tag rules', async () => {
  const { parseChromeTag, parseChromeVersion } = await import('../scripts/chrome-version.mjs');

  assert.deepEqual(parseChromeVersion('1.5.1'), [1, 5, 1]);
  assert.deepEqual(parseChromeVersion('0.1.0'), [0, 1, 0]);
  assert.deepEqual(parseChromeVersion('1.2.3.4'), [1, 2, 3, 4]);
  assert.deepEqual(parseChromeTag('v1.5.1'), {
    tag: 'v1.5.1',
    version: '1.5.1',
    components: [1, 5, 1],
  });

  for (const invalidVersion of [
    '',
    '0',
    '0.0.0',
    '1.02.3',
    '65536.1.1',
    '1.2.3.4.5',
    '1.-2.3',
    '1.2.3-beta',
  ]) {
    assert.throws(() => parseChromeVersion(invalidVersion), invalidVersion);
  }

  for (const invalidTag of [
    '',
    '1.5.1',
    'v0.0.0',
    'v01.5.1',
    'v1.2',
    'v1.2.3.4',
    'v65536.1.1',
  ]) {
    assert.throws(() => parseChromeTag(invalidTag), invalidTag);
  }
});

test('packaging validates regular in-repository sources and rejects symlinks or escapes', async () => {
  const { validateRuntimeSources } = await import('../scripts/package-release.mjs');
  const tempDir = await mkdtemp(join(tmpdir(), 'intentlock-sources-'));
  const outsideDir = await mkdtemp(join(tmpdir(), 'intentlock-outside-'));

  try {
    await writeFile(join(tempDir, 'runtime.js'), 'runtime');
    await writeFile(join(outsideDir, 'runtime.js'), 'outside');
    await symlink(join(tempDir, 'runtime.js'), join(tempDir, 'runtime-link.js'));
    await symlink(outsideDir, join(tempDir, 'linked-directory'));

    const sources = await validateRuntimeSources(tempDir, ['runtime.js']);
    const resolvedTempDir = await realpath(tempDir);
    assert.equal(sources[0].relativePath, 'runtime.js');
    assert.equal(sources[0].sourcePath, join(resolvedTempDir, 'runtime.js'));
    await assert.rejects(
      validateRuntimeSources(tempDir, ['runtime-link.js']),
      /symbolic link|symlink/i,
    );
    await assert.rejects(
      validateRuntimeSources(tempDir, ['../outside.js']),
      /repository root/i,
    );
    await assert.rejects(
      validateRuntimeSources(tempDir, ['linked-directory/runtime.js']),
      /resolved runtime asset escapes repository root/i,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  }
});

test('packaging reports spawn failures accurately and removes partial output', async () => {
  const { createReleaseZip } = await import('../scripts/package-release.mjs');
  const tempDir = await mkdtemp(join(tmpdir(), 'intentlock-package-errors-'));
  const manifestPath = join(tempDir, 'manifest.json');
  const outputPath = join(tempDir, 'release.zip');

  try {
    await writeFile(manifestPath, JSON.stringify({ version: '1.5.1' }));

    await writeFile(outputPath, 'partial');
    await assert.rejects(
      createReleaseZip(outputPath, {
        repositoryRoot: tempDir,
        runtimeFiles: ['manifest.json'],
        spawn: () => ({
          error: Object.assign(new Error('zip executable missing'), { code: 'ENOENT' }),
          status: null,
          signal: null,
          stdout: '',
          stderr: '',
        }),
      }),
      /could not start.*ENOENT.*zip executable missing/i,
    );
    await assert.rejects(access(outputPath));

    await writeFile(outputPath, 'partial');
    await assert.rejects(
      createReleaseZip(outputPath, {
        repositoryRoot: tempDir,
        runtimeFiles: ['manifest.json'],
        spawn: () => ({
          error: null,
          status: null,
          signal: 'SIGTERM',
          stdout: '',
          stderr: '',
        }),
      }),
      /terminated by signal SIGTERM/i,
    );
    await assert.rejects(access(outputPath));

    await writeFile(outputPath, 'partial');
    await assert.rejects(
      createReleaseZip(outputPath, {
        repositoryRoot: tempDir,
        runtimeFiles: ['manifest.json'],
        spawn: () => ({
          error: null,
          status: 2,
          signal: null,
          stdout: '',
          stderr: 'archive failed',
        }),
      }),
      /zip exited with status 2: archive failed/i,
    );
    await assert.rejects(access(outputPath));

    await writeFile(manifestPath, JSON.stringify({ version: '0.0.0' }));
    await writeFile(outputPath, 'partial');
    await assert.rejects(
      createReleaseZip(outputPath, {
        repositoryRoot: tempDir,
        runtimeFiles: ['manifest.json'],
      }),
      /invalid Chrome version/i,
    );
    await assert.rejects(access(outputPath));
    await assert.rejects(
      createReleaseZip(undefined, {
        repositoryRoot: tempDir,
        runtimeFiles: ['manifest.json'],
      }),
      /invalid Chrome version/i,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('GitHub Actions workflows use minimal permissions and immutable action references', async () => {
  for (const workflow of [
    '.github/workflows/test.yml',
    '.github/workflows/release.yml',
    '.github/workflows/pages.yml',
  ]) {
    const code = await readRoot(workflow);
    assert.match(code, /permissions:/);
    for (const match of code.matchAll(/uses:\s*([^\s]+)@([^\s]+)/g)) {
      assert.match(match[2], /^[0-9a-f]{40}$/, `${workflow} uses a mutable action ref: ${match[0]}`);
    }
  }

  const testWorkflow = await readRoot('.github/workflows/test.yml');
  assert.match(testWorkflow, /contents:\s*read/);
  const releaseWorkflow = await readRoot('.github/workflows/release.yml');
  assert.match(releaseWorkflow, /contents:\s*write/);
  const testBeforePackage = releaseWorkflow.indexOf('run: npm test');
  const packageStep = releaseWorkflow.indexOf('run: npm run package');
  const releaseStep = releaseWorkflow.indexOf('gh release create');
  assert.ok(testBeforePackage >= 0, 'release workflow must run npm test');
  assert.ok(testBeforePackage < packageStep, 'release tests must run before packaging');
  assert.ok(testBeforePackage < releaseStep, 'release tests must run before publication');
});

test('CI runs every Node suite, release checks and the real Chromium journeys', async () => {
  const workflow = await readRoot('.github/workflows/test.yml');
  const pkg = JSON.parse(await readRoot('package.json'));
  assert.equal(pkg.scripts.test, 'node --test tests/*.test.mjs', 'npm test must discover every Node test file');
  for (const step of ['run: npm test', 'run: npm run verify:static', 'run: npm run validate:version',
    'run: npm run package', 'run: npm ci', 'npx playwright install --with-deps chromium', 'run: npm run test:browser']) {
    assert.ok(workflow.includes(step), `test workflow must include ${step}`);
  }
  assert.match(workflow, /node-version: \[18\.x, 20\.x, 22\.x\]/);
  assert.doesNotMatch(workflow, /secrets\./, 'test workflow must not read secrets');
  assert.doesNotMatch(workflow, /chromiumSandbox:\s*false|--no-sandbox/);
  const config = await readRoot('playwright.config.mjs');
  assert.match(config, /testDir:\s*'\.\/tests\/browser'/);
  assert.match(config, /testMatch:\s*'\*\*\/\*\.spec\.mjs'/, 'every browser spec, including lifecycle, runs in CI');
});
