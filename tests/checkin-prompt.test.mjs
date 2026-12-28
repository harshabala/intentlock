import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createClassicContext, runClassicScript } from './helpers/load-classic-script.mjs';
import { createOverlayDocument } from './helpers/overlay-dom.mjs';

async function mount(onAnswer) {
  const { document, matchMedia } = createOverlayDocument();
  const context = createClassicContext({
    document, matchMedia, history: { length: 2 }, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
  });
  for (const file of ['intervention-overlay.js', 'checkin-prompt.js']) await runClassicScript(new URL('../' + file, import.meta.url), context);
  const answers = [];
  const prompt = context.IntentLock.checkinPrompt.createCheckinPrompt({ onAnswer: onAnswer || (a => { answers.push(a); }) });
  prompt.show({ id: 'c1', intent: 'Write the tests', why: 'This page is off topic.' });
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
