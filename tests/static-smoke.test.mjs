import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);

async function text(path) {
  return readFile(new URL(path, root), 'utf8');
}

const SESSION_SCREENS = ['declare', 'active', 'paused', 'budget-exceeded', 'session-empty', 'session-parts'];

async function workerText() {
  const names = (await readdir(new URL('worker/', root))).filter((name) => name.endsWith('.js')).sort();
  const parts = [await text('background.js')];
  for (const name of names) parts.push(await text(`worker/${name}`));
  return parts.join('\n');
}

test('manifest version is 2.0.0', async () => {
  const manifest = JSON.parse(await text('manifest.json'));
  assert.equal(manifest.version, '2.0.0');
});

test('manifest references only present extension assets and minimum V1 permissions', async () => {
  const manifest = JSON.parse(await text('manifest.json'));

  for (const iconPath of Object.values(manifest.icons || {})) {
    await assert.doesNotReject(
      access(new URL(iconPath, root), constants.R_OK),
      `missing icon asset: ${iconPath}`,
    );
  }

  assert.deepEqual(
    manifest.permissions,
    ['tabs', 'storage', 'idle', 'tabGroups', 'alarms'],
  );

  assert.deepEqual(
    [...manifest.host_permissions].sort(),
    ['http://*/*', 'https://*/*'],
  );

  assert.deepEqual(
    [...manifest.content_scripts[0].matches].sort(),
    ['http://*/*', 'https://*/*'],
  );

  assert.equal(manifest.minimum_chrome_version, '127', 'chrome.action.openPopup needs Chrome 127');
  assert.deepEqual(
    manifest.content_scripts[0].js,
    ['overlay-design.js', 'dither-engine.js', 'page-tracker.js', 'intervention-overlay.js', 'checkin-prompt.js', 'content.js'],
  );
  assert.equal('type' in manifest.content_scripts[0], false);
});

test('popup is a compact summary and the retired stats page is not shipped', async () => {
  const popupHtml = await text('popup.html');
  const popupJs = await text('popup.js');
  const packager = await text('scripts/package-release.mjs');

  assert.match(popupHtml, /<article id="popup" hidden class="w-\[380px\]/);
  assert.match(popupHtml, /Confirm end/);
  assert.match(popupHtml, /Confirm pause/);
  assert.match(popupHtml, /Start new session/);
  assert.match(popupJs, /Local lock still active\./);
  assert.doesNotMatch(popupJs, /Heuristics still active/);
  assert.match(popupJs, /chrome\.runtime\.getURL\('newtab\.html\?report=last'\)/);
  assert.doesNotMatch(popupHtml + popupJs, /analytics\.html|week-glance|summarizeWeek|formatWeekExport/);
  for (const page of ['newtab.html', 'console.html', 'history.html', 'options.html']) {
    assert.match(popupHtml, new RegExp(`href="${page.replace('.', '\\.')}"\\s+target="_blank"\\s+rel="noopener noreferrer"`), `popup links to ${page} in a tab`);
  }

  const providersJs = await text('providers.js');
  assert.match(providersJs, /Local lock still active\./);
  assert.doesNotMatch(providersJs, /Heuristic drift still works/);
  assert.doesNotMatch(packager, /analytics\.(?:html|js)/);
});

test('popup ships without sample data', async () => {
  const html = await text('popup.html');
  assert.doesNotMatch(html, /Q3 planning|docs\.google\.com|94%|0\.94|26:51|11%/);
  for (const id of ['popup-align-readout', 'popup-intent-title', 'popup-host-readout', 'popup-vec-readout', 'popup-elapsed-pct']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*></`), `${id} must start empty`);
  }
});

test('all extension javascript files parse', async () => {
  for (const file of [
    'background.js',
    'content.js',
    'page-tracker.js',
    'intervention-overlay.js',
    'checkin-prompt.js',
    'drift.js',
    'history.js',
    'intervention.js',
    'llm.js',
    'providers.js',
    'error-log.js',
    'diagnostics.js',
    'newtab.js',
    'onboarding.js',
    ...SESSION_SCREENS.map((name) => `views/${name}.js`),
    'options.js',
    'popup.js',
    'dither-engine.js',
    'shell.js',
    'storage-client.js',
    'storage-queue.js',
    'ui.js',
    'theme.js',
    'worker/chrome.js',
    'worker/config.js',
    'worker/constants.js',
    'worker/content-events.js',
    'worker/domain.js',
    'worker/drift.js',
    'worker/history.js',
    'worker/intervention-present.js',
    'worker/intervention-state.js',
    'worker/listeners.js',
    'worker/messages.js',
    'worker/retention.js',
    'worker/lock-clock.js',
    'worker/lock-warning.js',
    'worker/session.js',
    'worker/state.js',
  ]) {
    const result = spawnSync(process.execPath, ['--check', file], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${file} failed to parse:\n${result.stderr}`);
  }
});

test('V1 UI avoids non-goal habit tracking and analytics surfaces', async () => {
  const files = {
    'history.html': await text('history.html'),
    'history.js': await text('history.js'),
    'newtab.js': await text('newtab.js'),
    ...Object.fromEntries(await Promise.all(SESSION_SCREENS.map(async (name) => [`views/${name}.js`, await text(`views/${name}.js`)]))),
    'options.html': await text('options.html'),
    'options.js': await text('options.js'),
  };
  // diagnostics.* intentionally excluded — uses "category" for error log typing

  const combined = Object.values(files).join('\n').toLowerCase();
  for (const forbidden of [
    'goals',
    'favorite',
    'patterns',
    'quick start',
    'build better browsing habits',
  ]) {
    assert.equal(combined.includes(forbidden), false, `found out-of-scope copy: ${forbidden}`);
  }
});

test('onboarding wizard lives in onboarding.js', async () => {
  const code = await text('onboarding.js');
  assert.match(code, /export function showOnboardingWizard/);
  const newtab = await text('newtab.js');
  assert.match(newtab, /from '\.\/onboarding\.js'/);
  assert.equal(newtab.includes('function showOnboardingWizard'), false);
});

test('newtab.html contains intent-input textarea with maxlength attribute', async () => {
  const html = await text('newtab.html');
  const match = html.match(/<textarea[^>]*id=["']intent-input["'][^>]*maxlength=["'](\d+)["']/i) ||
                html.match(/<textarea[^>]*maxlength=["'](\d+)["'][^>]*id=["']intent-input["']/i);
  assert.ok(match, 'textarea with id="intent-input" must have a maxlength attribute');
  const limit = parseInt(match[1], 10);
  assert.ok(!isNaN(limit) && limit > 0, `maxlength limit should be a valid positive integer, got ${limit}`);
});

test('options tracking toggle meets 44px minimum touch target', async () => {
  const html = await text('options.html');
  assert.match(html, /<button id="tracking-toggle"[^>]*class="[^"]*min-h-\[44px\]/);
});

test('diagnostics page exposes copyable error log UI', async () => {
  const html = await text('diagnostics.html');
  assert.match(html, /id=["']copy-log-btn["']/);
  assert.match(html, /id=["']clear-log-btn["']/);
  assert.match(html, /id=["']trace-list["']/);
  assert.match(html, /diagnostics\.js/);
});

test('options.html includes privacy note and diagnostics access', async () => {
  const html = await text('options.html');
  assert.match(html, /id="privacy-note"[^>]*>\s*Your intent, the current site's address and your last five browsing events \(what happened, and the site's address\) are sent directly to your chosen provider\. Full page addresses and page contents are never sent\./);
  assert.match(html, /id="open-diagnostics-btn" href="diagnostics\.html"/);
});

test('options.html exposes multi-provider LLM settings', async () => {
  const html = await text('options.html');
  assert.match(html, /id=["']provider-select["']/);
  assert.match(html, /id=["']model-input["']/);
  assert.match(html, /id=["']base-url-input["']/);
  assert.match(html, /id=["']custom-provider-fields["']/);
});

test('options page uses progressive disclosure for cloud LLM settings', async () => {
  const html = await text('options.html');
  const js = await text('options.js');

  assert.match(html, /id=["']provider-advanced-disclosure["']/);
  assert.match(html, /id=["']provider-advanced-toggle["']/);
  assert.match(html, /id=["']provider-model-fields["']/);
  assert.match(html, /aria-controls=["']provider-model-fields["']/);
  assert.match(html, /aria-expanded=["']false["']/);

  const providerIdx = html.indexOf('id="provider-select"');
  const apiKeyIdx = html.indexOf('id="api-key-group"');
  const advancedIdx = html.indexOf('id="provider-advanced-disclosure"');
  const modelFieldsIdx = html.indexOf('id="provider-model-fields"');
  assert.ok(providerIdx < apiKeyIdx, 'provider select should precede API key for cloud defaults');
  assert.ok(apiKeyIdx < advancedIdx, 'API key should precede advanced disclosure');
  assert.ok(advancedIdx < modelFieldsIdx, 'advanced toggle should precede model fields');

  assert.match(js, /function\s+isCloudProvider/);
  assert.match(js, /bindDisclosure\(advancedToggle\)/);
});

test('delete-all-data flow does not recreate provider configuration', async () => {
  const options = await text('options.js');
  const background = await workerText();
  assert.match(options, /type:\s*['"]DELETE_ALL_DATA['"]/);
  assert.match(background, /deleteStorageData/);
  const queue = await text('storage-queue.js');
  assert.match(queue, /key !== PRIVACY_MARKER/);
  assert.match(await text('options.html'), /Local data cleared/);
  assert.doesNotMatch(background, /if \(!localRes\?\.llmProviderConfig\)\s*\{[\s\S]*llmProviderConfig:/);
});

test('tracking-disabled paths guard content and background work', async () => {
  const content = await text('content.js');
  const background = await workerText();
  const providers = await text('providers.js');
  assert.match(content, /trackingEnabled/);
  assert.match(background, /trackingEnabled.*?false/s);
  assert.match(providers, /tracking_disabled/);
});

test('no session screen creates a textarea without a length limit', async () => {
  const html = await text('newtab.html');
  for (const [textarea] of html.matchAll(/<textarea[^>]*>/g)) assert.match(textarea, /maxlength="\d+"/);
  assert.match(html, /<textarea[^>]*maxlength="250"/);
  const code = (await Promise.all(SESSION_SCREENS.map((name) => text(`views/${name}.js`)))).join('\n') + await text('newtab.js');
  assert.doesNotMatch(code, /createElement\(['"]textarea['"]\)/);
});

test('declare form is intent plus optional minutes', async () => {
  const form = await text('views/declare.html');
  assert.match(form, /Lock in/);
  assert.match(form, /Declare your intent before browsing\./);
  assert.match(form, /data-preset=""[\s\S]*No limit/);
  assert.equal(form.includes('intent-preset'), false);
  assert.equal(form.includes('session-strictness'), false);
  const active = await text('views/active.html');
  assert.match(active, /End session/);
  for (const source of [form, active, await text('views/declare.js'), await text('views/active.js')]) {
    assert.equal(source.includes('Generating plan...'), false);
    assert.equal(source.includes('Complete session'), false);
  }
});

test('session dialogs use the shared a11y helper with a focus trap', async () => {
  const ui = await text('ui.js');
  assert.match(ui, /setAttribute\('role', 'dialog'\)/);
  assert.match(ui, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(ui, /e\.key === 'Escape'/);
  assert.match(ui, /e\.key === 'Tab' && openModal\) \{ trapTab\(e\)/);
  assert.match(await text('views/session-parts.js'), /openDialog\(modal\)/);
  assert.match(await text('views/active.js'), /openDialog\(pauseModal\)/);
  for (const [view, ids] of [['active', ['end-modal', 'pause-modal']], ['paused', ['end-modal']]]) {
    const html = await text(`views/${view}.html`);
    for (const id of ids) {
      const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))[0];
      assert.match(tag, /\shidden\b/);
      const heading = tag.match(/aria-labelledby="([^"]+)"/)[1];
      assert.ok(html.includes(`id="${heading}"`), `${id} is named by a visible heading`);
    }
  }
});

test('the shortcuts dialog is named by its heading and its close button is labelled', async () => {
  const code = await text('shell.js');
  assert.match(code, /id="shortcuts-modal" hidden aria-labelledby="shortcuts-title"/);
  assert.match(code, /data-modal-close[^>]*aria-label="Close"/);
  assert.match(code, /e\.key === '\?'/);
  assert.equal(code.includes('innerHTML'), false);
});

test('live numeric displays use tabular-nums for stable alignment', async () => {
  for (const [view, ids] of [
    ['declare', ['time-budget', 'budget-readout']],
    ['active', ['countdown-readout', 'elapsed-readout', 'budget-label']],
    ['paused', ['paused-readout', 'paused-elapsed-readout', 'paused-budget-readout']],
    ['budget-exceeded', ['overrun-timer', 'overrun-budget', 'overrun-total']],
  ]) {
    const html = await text(`views/${view}.html`);
    for (const id of ids) assert.match(html, new RegExp(`<[^>]*id="${id}"[^>]*tabular-nums`), `${view} #${id}`);
  }
});

test('repository includes an MIT LICENSE with the project copyright holder', async () => {
  const license = await text('LICENSE');
  assert.match(license, /MIT License/);
  assert.match(license, /Copyright \(c\) 2026 Harsha Balakrishnan/);
  assert.match(license, /Permission is hereby granted, free of charge/);
});

test('onboarding wizard does not collect an API key', async () => {
  const wizard = await text('onboarding.js') + await text('views/onboarding.html');
  assert.equal(wizard.includes('api-key-input'), false);
  assert.equal(wizard.includes('provider-select'), false);
  assert.doesNotMatch(wizard, /type="password"/);
  assert.doesNotMatch(wizard, /saveProvider|llmApiKey/);
  for (const step of ['1. Overview', '2. Intent', '3. Mode', '4. Lock', '5. Ready']) assert.ok(wizard.includes(step), step);
  assert.match(wizard, /unless you add a cloud AI provider in Settings/);
});

test('first-run copy drops jargon and active session has a next step', async () => {
  const wizard = await text('onboarding.js') + await text('views/onboarding.html');
  // Each strength says what the rules really do: relaxed asks, balanced locks clear drift, strict adds gaming and forums.
  assert.match(wizard, /value="relaxed"[\s\S]*Gentle[\s\S]*Gentle asks, and locks only sites you block\./);
  assert.match(wizard, /value="balanced"[\s\S]*Balanced warns, then locks after 30 seconds\./);
  assert.match(wizard, /value="strict"[\s\S]*Strict locks at once\./);
  assert.equal(wizard.includes('Heuristics work'), false);
  assert.equal(wizard.includes('Default intent type'), false);
  assert.doesNotMatch(wizard, /never leave your device/);

  const policy = await text('heuristic-policy.js');
  assert.doesNotMatch(policy, /\$\{intentCat\.label\} \(heuristic\)/);
  assert.match(policy, /This looks like \$\{siteCat\.label\} during \$\{intentCat\.label\}\./);

  const active = await text('views/active.html');
  assert.match(active, /id="next-step"/);
  assert.match(active.replace(/\s+/g, ' '), /Use the address bar to navigate to your work\. Drift locks the page automatically\./);

  const metrics = await text('session-metrics.js');
  assert.match(metrics, /It is an estimate from active-tab time and does not need an API key\./);
  assert.doesNotMatch(metrics, /heuristics don't need an API key/i);
});

test('onboarding lock rehearsal is a local preview', async () => {
  const view = await text('views/onboarding.html');
  assert.match(view, /id="lock-rehearsal" hidden/);
  assert.match(view, /You are drifting from your intent\./);
  assert.match(view, /This is a preview\. Nothing you do here is saved\./);
  const rehearsal = extractNamedFunction(await text('onboarding.js'), 'bindRehearsal');
  assert.doesNotMatch(rehearsal, /TEST_INTERVENTION|sendMessage|mutateStorage|chrome\./);
});

test('active session can try the lock', async () => {
  assert.match(await text('views/active.html'), /id="test-lock-btn"[\s\S]*Test lock/);
  assert.match(await text('views/active.js'), /ctx\.testLock\(/);
  assert.match(extractNamedFunction(await text('newtab.js'), 'testLock'), /TEST_INTERVENTION/);
});

test('lock copy avoids welcome and on-track coaching', async () => {
  const sources = [
    await text('onboarding.js'),
    await text('newtab.js'),
    await text('intervention-overlay.js'),
    await text('popup.js'),
    await text('options.html'),
  ].join('\n');
  assert.equal(sources.includes('Welcome to IntentLock'), false);
  assert.equal(sources.includes('You stayed on track'), false);
});

test('LLM provider fields remain on the options page', async () => {
  const html = await text('options.html');
  assert.match(html, /id=["']provider-select["']/);
  assert.match(html, /id=["']api-key-group["']/);
});

test('README tells a novice how to install from a release zip', async () => {
  const readme = await text('README.md');
  assert.match(readme, /Releases/);
  assert.match(readme, /Load unpacked/);
  assert.match(readme, /MIT/);
  assert.match(readme, /docs\/privacy-policy\.md/);
  assert.match(readme, /Settings/);
  assert.equal(readme.includes('**2 — LLM setup**'), false);
});

test('privacy site page exists for Chrome Web Store hosting', async () => {
  const html = await text('docs/site/privacy.html');
  assert.match(html, /<h1[^>]*>Privacy Policy<\/h1>/);
  assert.match(html, /chrome.storage/);
  assert.match(html, /Ollama/);
  assert.match(html, /does not operate an intermediary/);
  const workflow = await text('.github/workflows/pages.yml');
  assert.match(workflow, /peaceiris\/actions-gh-pages@84c30a85c19949d7eee79c4ff27748b70285e453/);
  assert.match(workflow, /docs\/site/);
});

test('store listing pack has CWS fields and a five-shot plan', async () => {
  const listing = await text('store/LISTING.md');
  assert.ok(listing.split('## Short description')[1].trim().split('\n')[0].length <= 132);
  assert.match(listing, /Local lock works with no API key/);
  assert.doesNotMatch(listing, /Heuristics work with no API key/);
  assert.match(listing, /https:\/\/harshabala\.github\.io\/intentlock\/privacy\.html/);
  assert.match(listing, /Load unpacked/);
  const shots = await text('store/screenshots/README.md');
  assert.match(shots, /1280x800/);
  assert.match(shots, /new tab intent form/);
  assert.match(shots, /intervention/);
  assert.match(shots, /settings/);
});

test('store-assets-plan blurb matches LISTING short description', async () => {
  const listing = await text('store/LISTING.md');
  const plan = await text('docs/store-assets-plan.md');
  const short = listing.split('## Short description')[1].trim().split('\n')[0].trim();
  assert.match(short, /Local lock works with no API key/);
  assert.ok(plan.includes(short), 'store-assets-plan must include LISTING short description');
  assert.equal(plan.includes('real-time local and LLM drift interventions'), false);
});

test('TASKS.md marks IL-2 vow-only declare and IL-4 week glance as done', async () => {
  const tasks = await text('docs/TASKS.md');
  assert.match(tasks, /IL-2.*Done/s);
  assert.match(tasks, /IL-2.*vow-only|vow-only declare|no presets/i);
  assert.match(tasks, /IL-4.*Done/s);
  assert.match(tasks, /IL-4.*retired in 2\.0/i);
  assert.doesNotMatch(tasks, /\| IL-2 \|[^|]*\| Pending \|/);
  assert.doesNotMatch(tasks, /\| IL-4 \|[^|]*\| Pending \|/);
});

test('architecture and development inventories list the shipped pages', async () => {
  const arch = await text('docs/architecture.md');
  const dev = await text('docs/development.md');
  assert.match(arch, /console\.js/);
  assert.doesNotMatch(arch, /analytics\.js/);
  assert.match(arch, /onboarding\.js/);
  assert.match(dev, /console\.js/);
  assert.doesNotMatch(dev, /analytics\.js/);
  assert.match(dev, /onboarding\.js/);
});

test('history.js does not claim sanitize persists pruned history', async () => {
  const history = await text('history.js');
  assert.doesNotMatch(history, /sanitize,?\s+and\s+persist/i);
  assert.doesNotMatch(history, /persist retention-pruned/i);
});

test('the fallback page shows the same lock card as the overlay', async () => {
  const html = await text('intervention.html');
  const js = await text('intervention.js');
  const order = ['dither-engine.js', 'overlay-design.js', 'intervention-overlay.js', 'intervention.js'].map(file => html.indexOf(`src="${file}"`));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), 'scripts load in dependency order');
  assert.match(js, /createLockView\(/);
  assert.match(js, /buildOverlayStyles\(\)/);
});

function extractNamedFunction(src, name) {
  const start = src.indexOf(`function ${name}`);
  assert.ok(start >= 0, `${name} must exist`);
  const brace = src.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`could not extract ${name}`);
}

test('the lock keeps Continue disabled until there is a reason', async () => {
  const sync = extractNamedFunction(await text('intervention-overlay.js'), 'syncContinueEnabled');
  assert.match(sync, /disabled = busy \|\| !reflection\(\)\.value\.trim\(\)/);
});

test('auto theme subscribes to prefers-color-scheme change', async () => {
  for (const file of ['newtab.js', 'popup.js', 'history.js', 'diagnostics.js']) {
    const src = await text(file);
    assert.match(src, /import (?:\{[^}]*\} from )?['"]\.\/theme\.js['"]/, `${file} must load the shared theme module`);
  }
  const theme = await text('theme.js');
  assert.match(
    theme,
    /matchMedia\(\s*['"]\(prefers-color-scheme:\s*dark\)['"]\s*\)/,
    'theme.js must query prefers-color-scheme',
  );
  assert.match(
    theme,
    /addEventListener\(\s*['"]change['"]/,
    'theme.js must listen for color-scheme change',
  );
});

test('fallback lock uses intervention state.intent when GET_SESSION has no intent', async () => {
  const js = await text('intervention.js');
  assert.match(js, /GET_SESSION/);
  assert.match(js, /session\?\.intent\s*\|\|\s*(?:interventionState|state)\?\.intent/);
});

test('the lock limits the reflection to 2000 characters and describes Continue', async () => {
  const js = await text('intervention-overlay.js');
  assert.match(js, /<textarea id="intentlock-reflection"[^>]*maxlength="2000"/);
  assert.match(js, /aria-describedby="intentlock-continue-hint" disabled/);
  assert.match(js, /Time budget exceeded\./);
});

test('overlay copy uses sentence-case lock language', async () => {
  const js = await text('intervention-overlay.js');
  for (const copy of ['Close this tab', 'Continue 5 min', 'Continue anyway', 'End session', 'Return to session', 'Edit site policies']) {
    assert.ok(js.includes(copy), copy);
  }
  assert.equal(js.includes('Override & continue'), false);
});

test('Lock in sends SESSION_STARTED without awaiting or calling generateIntentPlan', async () => {
  const code = await text('views/declare.js');
  assert.match(code, /ctx\.mutate\(\{ type: 'SESSION_STARTED', session \}/);
  assert.match(code, /mergePolicyWithIntent\(/);
  for (const source of [code, await text('newtab.js')]) {
    assert.doesNotMatch(source, /generateIntentPlan/);
    assert.doesNotMatch(source, /from ['"]\.{1,2}\/llm\.js['"]/);
  }
});

test('onboarding does not persist providerId none', async () => {
  const code = await text('onboarding.js');
  assert.doesNotMatch(code, /providerId:\s*['"]none['"]/);
  assert.doesNotMatch(code, /llmProviderConfig:\s*\{\s*providerId:/);
});

test('settings do not assign providerSelect to none', async () => {
  const js = await text('options.js');
  assert.doesNotMatch(js, /providerSelect\.value\s*=\s*['"]none['"]/);
  assert.match(js, /function applyStoredConfig[\s\S]*getProvider\(/);
  assert.doesNotMatch(js, /llmProviderConfig:\s*getDefaultProviderConfig\(DEFAULT_PROVIDER_ID\)/);
});

test('styles keep to flat surfaces and respect reduced motion', async () => {
  const pages = (await readdir(new URL('design/css/pages/', root))).filter((file) => file.endsWith('.css'));
  const sources = ['design/css/base.css', 'design/css/shared.css', ...pages.map((file) => `design/css/pages/${file}`)];
  const css = (await Promise.all(sources.map(text))).join('\n');
  assert.equal(/backdrop-filter/.test(css), false);
  assert.equal(/transition:\s*all/.test(css), false);
  assert.equal(/outline:\s*(?:none|0)\b/.test(css), false, 'focus outlines must stay visible');
  assert.doesNotMatch(css, /border-left(?:-width)?:\s*[2-9]px/);
  assert.match(await text('styles.css'), /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*, \*::before, \*::after\s*\{\s*animation: none !important;/);
});

test('popup idle state shows the last session, or says there is none', async () => {
  const idle = extractNamedFunction(await text('popup.js'), 'renderIdle');
  assert.match(idle, /if \(last\)[\s\S]*Last session/);
  assert.match(idle, /else[\s\S]*No active session\./);
  assert.doesNotMatch(idle, /else[\s\S]*Last session/);
});

test('popup confirmations are inline disclosures tied to their buttons', async () => {
  const html = await text('popup.html');
  for (const [button, row, label] of [
    ['popup-pause-btn', 'popup-pause-confirm-row', 'Pause this session?'],
    ['popup-end-btn', 'popup-confirm-row', 'End this session?'],
  ]) {
    const trigger = html.match(new RegExp(`<button\\s+id="${button}"[^>]*>`))[0];
    assert.match(trigger, /aria-expanded="false"/);
    assert.ok(trigger.includes(`aria-controls="${row}"`));
    assert.ok(html.includes(`id="${row}" hidden role="group" aria-label="${label}"`));
  }
});

test('override counts survive when events are missing', async () => {
  const source = extractNamedFunction(await text('views/session-parts.js'), 'overrideCount');
  const overrideCount = vm.runInNewContext(`(${source})`);
  assert.equal(overrideCount({ metrics: { overrideCount: 2 }, events: [] }), 2);
  assert.equal(overrideCount({ overrideCount: 3 }), 3);
  assert.equal(overrideCount({ events: [{ actionType: 'OVERRIDE' }, { actionType: 'VISIT' }, null] }), 1);
  assert.equal(overrideCount({ overrides: [{ reflection: 'a' }, { reflection: 'b' }] }), 2);
  assert.equal(overrideCount({}), 0);
});

test('popup controls have 44px hit areas', async () => {
  const html = await text('popup.html');
  const css = await text('design/css/pages/popup.css');
  assert.match(css, /\.popup-hit::after\s*\{[^}]*height:\s*44px/);
  for (const [control] of html.matchAll(/<(?:a|button)\b[^>]*>/g)) {
    assert.match(control, /min-h-\[44px\]|\bpopup-hit\b/, control);
  }
});

test('popup.js and newtab.js do not use #888', async () => {
  const popupJs = await text('popup.js');
  const newtabJs = await text('newtab.js') + (await Promise.all(SESSION_SCREENS.map((name) => text(`views/${name}.js`)))).join('\n');
  assert.equal(popupJs.includes('#888'), false);
  assert.equal(newtabJs.includes('#888'), false);
  assert.doesNotMatch(popupJs, /font-size:\s*0\.7rem/);
  assert.doesNotMatch(newtabJs, /color:\s*#888/);
});

test('site policy switches expose their state and give touch a 44px target', async () => {
  const js = await text('options.js');
  assert.match(js, /button\.setAttribute\('aria-pressed', String\(on\)\)/);
  assert.match(js, /group\.setAttribute\('aria-label', `\$\{label\} policy`\)/);
  const css = await text('styles.css');
  assert.match(css, /@media \(pointer: coarse\) \{\s*\.policy-seg \.seg-btn \{\s*min-height: 44px/);
});

test('extension pages include viewport meta', async () => {
  const pages = ['newtab.html', 'console.html', 'popup.html', 'options.html', 'intervention.html', 'history.html', 'diagnostics.html'];
  for (const page of pages) {
    const html = await text(page);
    assert.match(
      html,
      /<meta\s+name=["']viewport["']\s+content=["']width=device-width,\s*initial-scale=1(?:\.0)?["']\s*\/?>/i,
      `${page} needs viewport meta`,
    );
  }
});

test('history search has a for-linked label and filter buttons expose aria-pressed', async () => {
  const html = await text('history.html');
  const optionsHtml = await text('options.html');
  const optionsJs = await text('options.js');
  const historyJs = await text('history.js');
  assert.match(html, /<label[^>]*for=["']history-search["']/);
  assert.match(html, /data-filter="all" aria-pressed="true" class="history-filter-btn/);
  assert.match(optionsHtml, /data-value="strict" aria-pressed="false"/);
  assert.match(optionsJs, /setAttribute\(\s*['"]aria-pressed['"]/);
  assert.match(historyJs, /setAttribute\(\s*['"]aria-pressed['"]/);
});

test('history and diagnostics figures use tabular numbers', async () => {
  const history = await text('history.html');
  for (const id of ['week-average', 'report-score', 'report-duration', 'report-interventions', 'report-overrides', 'report-budget']) {
    assert.match(history, new RegExp(`id="${id}"[^>]*tabular-nums`), `${id} needs tabular numbers`);
  }
  assert.match(await text('history.js'), /data-score class="[^"]*tabular-nums/);
  assert.match(await text('diagnostics.js'), /data-meta class="[^"]*tabular-nums/);
});

test('every session screen balances its h1', async () => {
  for (const name of ['declare', 'active', 'paused', 'budget-exceeded']) {
    for (const [h1] of (await text(`views/${name}.html`)).matchAll(/<h1[^>]*>/g)) assert.match(h1, /text-balance/, name);
  }
});

test('theme auto follows the system, and Settings leaves applying it to theme.js', async () => {
  const options = await text('options.js');
  const theme = await text('theme.js');
  assert.match(theme, /matchMedia\(\s*['"]\(prefers-color-scheme:\s*dark\)['"]\s*\)/);
  assert.match(theme, /theme === 'auto' && media\.matches/);
  assert.match(theme, /workspace-dark/);
  assert.match(options, /const THEMES = \{ light: 'Light', dark: 'Dark', auto: 'Auto' \}/);
  assert.doesNotMatch(options, /workspace-dark|matchMedia/);
});

test('shortcuts heading is sentence case and lists the keys that work', async () => {
  const code = await text('shell.js');
  assert.match(code, />Keyboard shortcuts</);
  assert.equal(code.includes('Keyboard Shortcuts'), false);
  for (const key of ['Enter', 'Space', '?', 'Esc']) assert.ok(code.includes(`'${key}'`), key);
});

test('README first-run copy matches wizard Declare your intent', async () => {
  const readme = await text('README.md');
  assert.match(readme, /Declare your intent\./);
  assert.equal(readme.includes('Welcome to IntentLock'), false);
  assert.doesNotMatch(readme, /\|\s*\*\*1 — Welcome\*\*/);
});

test('dialogs enter and leave with the shared surface classes only', async () => {
  assert.match(await text('ui.js'), /classList\.add\('modal-enter'\)[\s\S]*classList\.add\('surface-exit'\)|classList\.add\('surface-exit'\)[\s\S]*classList\.add\('modal-enter'\)/);
  for (const name of ['active', 'paused']) {
    assert.doesNotMatch(await text(`views/${name}.html`), /-modal"[^>]*class="[^"]*(?:animate-|transition)/);
  }
});

test('buttons press down, and Settings announces its status messages', async () => {
  const options = await text('options.js');
  assert.match(options, /function say\(el, message\) \{[^}]*announce\(message\)/);
  assert.match(await text('styles.css'), /button:not\(\.seg-btn\)[^{]*:active:not\(:disabled\)[^{]*\{[^}]*transform:\s*translateY\(2px\)/);
});

test('pages use the bundled IBM Plex Mono files and one generated stylesheet', async () => {
  const base = await text('design/css/base.css');
  for (const file of ['Regular', 'Medium', 'SemiBold', 'Italic']) {
    assert.match(base, new RegExp(`fonts/IBMPlexMono-${file}\\.woff2`));
    await access(new URL(`fonts/IBMPlexMono-${file}.woff2`, root), constants.R_OK);
  }
  for (const page of ['newtab.html', 'console.html', 'popup.html', 'options.html', 'intervention.html', 'history.html', 'diagnostics.html']) {
    const sheets = [...(await text(page)).matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((match) => match[1]);
    assert.deepEqual(sheets, ['styles.css'], page);
  }
});

test('onboarding saves through the one storage command', async () => {
  const code = await text('onboarding.js');
  assert.equal((code.match(/mutateStorage\(/g) || []).length, 1);
  assert.match(code, /mutateStorage\('onboarding'/);
});

test('service worker files stay within 400 lines', async () => {
  const workerDir = new URL('worker/', root);
  let modules = [];
  try {
    modules = (await readdir(workerDir)).filter((name) => name.endsWith('.js')).map((name) => `worker/${name}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const files = ['background.js', ...modules];
  assert.ok(modules.length > 0, 'background.js must be split into worker/ modules');
  for (const file of files) {
    const lines = (await text(file)).split('\n').length;
    assert.ok(lines <= 400, `${file} is ${lines} lines; worker files must be 400 or fewer`);
  }
});
