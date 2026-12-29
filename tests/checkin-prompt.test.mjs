import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createClassicContext, runClassicScript } from './helpers/load-classic-script.mjs';
import { createOverlayDocument } from './helpers/overlay-dom.mjs';

async function mount(onAnswer, shown = {}) {
  const { document, matchMedia } = createOverlayDocument();
  const context = createClassicContext({
    document, matchMedia, history: { length: 2 }, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
  });
  for (const file of ['intervention-overlay.js', 'checkin-prompt.js']) await runClassicScript(new URL('../' + file, import.meta.url), context);
  const answers = [];
  const prompt = context.IntentLock.checkinPrompt.createCheckinPrompt({ onAnswer: onAnswer || (a => { answers.push(a); }) });
  prompt.show({ id: 'c1', intent: 'Write the tests', why: 'This page is off topic.', ...shown });
  const host = document.getElementById('intentlock-checkin-host');
  const press = (key, extra = {}) => {
    const event = { type: 'keydown', key, target: document.body, isTrusted: true, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    document.dispatchEvent(event);
    return event;
  };
  return { document, host, prompt, answers, press, find: selector => host.__shadow.querySelector(selector) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const field = (tagName, extra = {}) => ({ tagName, closest: () => (tagName === 'P' ? null : {}), ...extra });

test('1, 2 and 3 answer with the existing values', async () => {
  for (const [key, answer] of [['1', 'yes'], ['2', 'quick'], ['3', 'drifted']]) {
    const c = await mount();
    assert.equal(c.press(key).prevented, true);
    assert.deepEqual(c.answers.map(a => [a.id, a.answer]), [['c1', answer]]);
  }
});

test('digits are left to the page while the user types, uses a shortcut, or a script fakes the key', async () => {
  const c = await mount();
  const typing = [
    { target: field('INPUT') }, { target: field('TEXTAREA') }, { target: field('DIV') },
    { target: field('P', { isContentEditable: true }) }, { target: field('FANCY-EDITOR', { closest: () => null }) },
    { target: field('P'), composedPath: () => [field('INPUT')] },
    { isTrusted: false }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true },
  ];
  for (const extra of typing) assert.equal(c.press('1', extra).prevented, false, JSON.stringify(extra));
  c.document.activeElement = field('INPUT');
  c.press('1');
  assert.deepEqual(c.answers, []);
});

test('the card says what the answer did; the reason goes only with "yes"', async () => {
  const c = await mount();
  c.find('#intentlock-checkin-reason').value = ' a tutorial ';
  c.find('#intentlock-checkin-yes').click();
  await settle();
  assert.equal(c.answers[0].reason, 'a tutorial');
  assert.equal(c.find('#intentlock-checkin-title').textContent, 'Intent confirmed');
  assert.equal(c.find('[data-role="body"]').hidden, true);
  c.press('2');
  assert.equal(c.answers.length, 1, 'a resolved card takes no second answer');

  const d = await mount();
  d.find('#intentlock-checkin-reason').value = 'private';
  d.find('#intentlock-checkin-quick').click();
  assert.equal(d.answers[0].reason, '');
});

test('a failed answer is shown and can be given again; hiding removes the card', async () => {
  const c = await mount(() => Promise.reject(new Error('This check-in is stale.')));
  c.find('#intentlock-checkin-close').click();
  assert.equal(c.find('#intentlock-checkin-yes').disabled, true);
  await settle();
  assert.equal(c.find('[data-role="error"]').textContent, 'This check-in is stale.');
  assert.equal(c.find('#intentlock-checkin-yes').disabled, false);
  c.prompt.hide();
  assert.equal(c.prompt.isVisible(), false);
  assert.equal(c.document.getElementById('intentlock-checkin-host'), null);
});

test('the inline mark is the packaged dark icon', async () => {
  const source = await readFile(new URL('../checkin-prompt.js', import.meta.url), 'utf8');
  const icon = await readFile(new URL('../images/intentlock-icon-dark.svg', import.meta.url), 'utf8');
  const shapes = icon.replace(/<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><').trim().replace(/^<svg[^>]*>/, '');
  assert.ok(source.includes(shapes));
});

test('a warning counts down to the lock, apart from the session time', async () => {
  const session = { startTime: Date.now() - 18 * 60_000, timeBudget: 45 };
  const c = await mount(null, { session, lockAt: Date.now() + 30_000 });
  const text = role => c.find(`[data-role="${role}"]`).textContent;
  assert.equal(c.find('[data-role="countdown"]').hidden, false);
  assert.equal(c.find('[data-role="check-row"]').hidden, true);
  assert.equal(text('countdown-label'), 'Page locks in');
  assert.equal(text('countdown-value'), '00:30');
  assert.equal(c.find('[data-role="countdown-bar"]').style.width, '100%');
  assert.match(text('session-text'), /^Session 2[67]:\d\d left$/);
  assert.equal(c.find('[data-role="still"]').hidden, false, 'reduced motion gets the still version');
  assert.equal(c.find('[data-role="countdown"]').getAttribute('aria-live'), null);

  c.prompt.show({ id: 'c2', lockAt: Date.now() + 4000 });
  assert.equal(text('countdown-label'), 'Locking in');
  assert.equal(c.find('[data-role="countdown-bar"]').style.width, '13%');
  assert.equal(c.find('[data-role="countdown"]').classList.contains('border-signal'), true);
  assert.equal(c.find('[data-role="session"]').hidden, true);

  c.prompt.show({ id: 'c3' });
  assert.equal(c.find('[data-role="countdown"]').hidden, true);
  assert.equal(c.find('[data-role="check-row"]').hidden, false);
});

test('a warning keeps counting while saving, and Retry resends the same answer', async () => {
  const sent = [];
  let fail = true;
  const c = await mount(a => { sent.push(a); return fail ? Promise.reject(new Error('no')) : Promise.resolve(); }, { lockAt: Date.now() + 20_000 });
  c.find('#intentlock-checkin-reason').value = 'a tutorial';
  c.find('#intentlock-checkin-yes').click();
  assert.equal(c.find('[data-role="saving"]').hidden, false);
  assert.equal(c.find('[data-role="countdown-label"]').textContent, 'Page locks in');
  await settle();
  assert.equal(c.find('[data-role="warn-error"]').hidden, false);
  assert.equal(c.find('[data-role="saving"]').hidden, true);
  fail = false;
  c.find('#intentlock-checkin-retry').click();
  await settle();
  assert.deepEqual(sent.map(a => [a.answer, a.reason]), [['yes', 'a tutorial'], ['yes', 'a tutorial']]);
  assert.equal(c.find('[data-role="countdown"]').hidden, true);
});

test('the warning length is the worker\'s', async () => {
  const { LOCK_WARNING_MS } = await import('../worker/constants.js');
  const source = await readFile(new URL('../checkin-prompt.js', import.meta.url), 'utf8');
  assert.equal(Number(source.match(/WARNING_MS = ([\d_]+)/)[1].replaceAll('_', '')), LOCK_WARNING_MS);
});
