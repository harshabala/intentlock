import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addressHasTerm, buildDefaultPolicy, getSiteCategory, mergePolicyWithIntent, topicTerms,
} from '../heuristic-policy.js';
import { decideDrift } from '../drift-decision.js';
import { canAsk, checkinState, CHECKIN_CLEAR_GAP_MS } from '../checkin-controller.js';
import { loadSet, scoreAll } from '../scripts/score-drift.mjs';

const decide = (intent, url, title = '', snippet = '', seconds = 0, strictness = 'balanced') => decideDrift({
  intent, url, title, snippet, now: 200_000, policy: mergePolicyWithIntent(intent, buildDefaultPolicy(null, strictness)),
  events: seconds ? [{ timestamp: 199_000, url, actionType: 'PAGE_DWELL', dwellDeltaMs: seconds * 1000 }] : [],
});

test('everyday words in a task are not evidence that a page belongs to it', () => {
  assert.deepEqual(topicTerms('Finish the quarterly review of the pricing page'), { terms: ['pricing'], needed: 1 });
  const shop = decide('Write the product review deck', 'https://www.amazon.com/dp/B01', 'Office chair', 'Read customer reviews.', 70);
  assert.equal(shop.outcome, 'checkin');
});

test('a task made only of everyday words still works, with two of them on the page', () => {
  assert.equal(topicTerms('Plan the week').needed, 2);
  assert.equal(topicTerms('work').needed, 1);
});

test('a topic word counts as a word, not as letters inside another one', () => {
  assert.equal(addressHasTerm('/start/articles', 'art'), false);
  assert.equal(addressHasTerm('/art/prints', 'art'), true);
  assert.equal(addressHasTerm('/r/dataengineering', 'engineering'), true);
});

test('a country version of a site has the category of the site', () => {
  assert.equal(getSiteCategory('www.amazon.in')?.categoryId, 'shopping');
  assert.equal(getSiteCategory('amazon.co.uk')?.categoryId, 'shopping');
  assert.equal(getSiteCategory('notamazon.in'), null);
  assert.equal(getSiteCategory('amazon.in.evil.example'), null);
});

test('one topic word is enough in a title, and a coincidence in the small print of a distracting site', () => {
  const intent = 'Learn how Rust ownership works';
  assert.equal(decide(intent, 'https://www.youtube.com/watch?v=a', 'Rust ownership explained').outcome, 'silent');
  assert.equal(decide(intent, 'https://www.youtube.com/watch?v=b', 'Barn find restored', 'Removing rust from a 1960 Mercedes').outcome, 'checkin');
});

test('quick lookups are part of a working day', () => {
  for (const q of ['weather+tomorrow', 'translate+invoice+to+german', 'time+in+tokyo', '200+usd+to+inr']) {
    assert.equal(decide('Fix the login bug', `https://www.google.com/search?q=${q}`).outcome, 'silent', q);
  }
});

test('a break is a break: feeds are fine when resting is the goal', () => {
  assert.equal(decide('relax and watch something fun', 'https://www.youtube.com/').outcome, 'silent');
  assert.equal(decide('relax and watch something fun', 'https://9gag.com/').outcome, 'silent');
});

test('an endless feed is asked about without the long wait between cards, but not back to back', () => {
  const feed = decide('Fix the login bug', 'https://x.com/home');
  assert.equal(feed.clear, true);
  assert.equal(decide('Fix the login bug', 'https://www.youtube.com/watch?v=a', 'Cats').clear, false);
  const state = { ...checkinState(null), lastAt: 1000 };
  assert.equal(canAsk(state, 'host:x.com', 1, 1000 + CHECKIN_CLEAR_GAP_MS, true), true);
  assert.equal(canAsk(state, 'host:x.com', 1, 999 + CHECKIN_CLEAR_GAP_MS, true), false);
  assert.equal(canAsk(state, 'host:x.com', 1, 1000 + CHECKIN_CLEAR_GAP_MS, false), false);
});

test('without AI the rules never lock a page that serves the task, and catch most drift on the real-life set', () => {
  const rows = scoreAll(loadSet(new URL('./drift-set-real/', import.meta.url).pathname)).filter(row => row.preset === 'balanced');
  const serves = rows.filter(row => row.label === 'serves-intent');
  const drift = rows.filter(row => row.label === 'drift');
  assert.ok(serves.length >= 75 && drift.length >= 50);
  assert.equal(serves.filter(row => row.outcome === 'lock').length, 0);
  assert.ok(serves.filter(row => row.outcome === 'checkin').length / serves.length <= 0.08);
  assert.ok(drift.filter(row => row.outcome === 'silent').length / drift.length <= 0.35);
});
