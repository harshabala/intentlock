// drift-decision.js — three-outcome drift decision: silent, check-in or lock.
// Pure module (no Chrome APIs). Used by the service worker and by scripts/score-drift.mjs.
// A lock is reserved for clear drift; anything the rules cannot judge becomes a check-in,
// a small prompt that asks the user. Page title/snippet are used transiently and never stored.
import {
  INTENT_CATEGORIES, CATEGORY_ALIGNMENT, buildDefaultPolicy, customRuleDecision,
  addressHasTerm, canonicalHost, getSiteCategory, intentTerms, isTechnicalQaHost, matchesRelatedHostname,
  termMatches, topicTerms,
} from './heuristic-policy.js';

export const WARN_DWELL_MS = 60_000;
export const SHORT_STAY_MS = 30_000; // relaxed preset: social and streaming ask after this short a stay
const DISTRACTION_CATEGORIES = ['social_media', 'streaming', 'short_video', 'memes', 'gaming', 'gambling']; // watched (warn) category without topic overlap: ask after this
const EVENT_WINDOW_MS = 2 * 60 * 1000;

// Sites where one host serves both work and play, so a block-category match alone is not clear drift.
const WORK_CAPABLE = ['youtube.com', 'vimeo.com', 'reddit.com', 'linkedin.com', 'x.com', 'twitter.com',
  'facebook.com', 'instagram.com', 'pinterest.com', 'tiktok.com', 'discord.com', 'tumblr.com'];
// Hubs host unrelated pages side by side, so a "yes" covers only the page, not the whole site.
const HUB_HOSTS = ['wikipedia.org', 'medium.com', 'substack.com', 'news.ycombinator.com', 'quora.com'];
const SEARCH_HOSTS = ['google.com', 'bing.com', 'duckduckgo.com', 'search.yahoo.com', 'scholar.google.com', 'ecosia.org', 'brave.com'];
const FEED_SEGMENTS = new Set(['', 'home', 'feed', 'explore', 'foryou', 'shorts', 'reels', 'watch', 'trending',
  'news', 'discover', 'fyp', 'stories', 'marketplace']);
// Looked up in seconds and part of any working day.
const QUICK_LOOKUP = /\b(?:weather|time (?:in|now)|time zone|translate|translation|meaning|definition|define|synonyms?|spelling|convert|converter|calculator|to (?:inr|usd|eur|gbp))\b/i;
// Intent categories that make extra site categories part of the task.
const EXTRA_ALIGNMENT = { entertainment_allowed: ['forums', 'sports', 'news', 'gaming', 'streaming', 'social_media', 'short_video', 'memes'] };

// Sign-in, SSO and MFA hops are transit pages, not browsing.
const AUTH_HOST = /^(?:login|signin|accounts|auth|id|sso|secure|oauth)\./i;
const AUTH_PATH = /\/(?:log-?in|sign-?in|sso|oauth2?|authorize|two-factor|mfa|session\/new|auth)\b/i;

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how', 'who', 'are', 'was', 'near',
  'best', 'tonight', 'today', 'free', 'new', 'top']);

function words(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
}

// A title can name a different activity even when the topic word is also in it.
// The phrase comes from the tuning set, not from a site name.
function titleNamesDifferentActivity(title) {
  return /\bin popular culture\b/i.test(title || '');
}

/** How many distinct intent terms appear in the text (stem-tolerant). */
export function topicHits(terms, text) {
  const tokens = words(text).filter(t => t.length > 2);
  return terms.filter(term => tokens.some(token => termMatches(token, term))).length;
}

function normalizeHost(h) {
  return canonicalHost(h);
}

function parse(url) {
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return { host: normalizeHost(u.hostname), path: u.pathname, search: u.search, params: u.searchParams, origin: u.origin };
  } catch {
    return null;
  }
}

/** What a "yes, this is for my task" answer covers this session: a whole site, or one page on a hub. */
export function sessionAlignKey(url) {
  const p = parse(url);
  if (!p) return null;
  return hostMatches(p.host, [...WORK_CAPABLE, ...SEARCH_HOSTS, ...HUB_HOSTS]) ? `page:${p.origin}${p.path}${p.search}` : `host:${p.host}`;
}

function hostMatches(host, list) {
  return list.some(d => host === d || host.endsWith(`.${d}`));
}

/** Site category with inheritance: a subdomain follows its nearest listed parent. */
export function inheritedSiteCategory(host) {
  const labels = normalizeHost(host).split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const hit = getSiteCategory(labels.slice(i).join('.'));
    if (hit) return hit;
  }
  return null;
}

function categoryAligned(host, intentCategoryId) {
  if (!intentCategoryId) return false;
  if ((intentCategoryId === 'coding' || intentCategoryId === 'learning') && isTechnicalQaHost(host)) return true;
  const cat = inheritedSiteCategory(host);
  if (!cat) return false;
  return (CATEGORY_ALIGNMENT[intentCategoryId] || []).includes(cat.categoryId)
    || (EXTRA_ALIGNMENT[intentCategoryId] || []).includes(cat.categoryId);
}

function originOf(url) {
  return parse(url)?.origin || null;
}

/** Dwell on the current page: deltas since the last navigation to this origin, not summed per origin. */
export function pageDwellMs(events, url) {
  const origin = originOf(url);
  if (!origin) return 0;
  let start = 0;
  events.forEach((e, i) => {
    if ((e.actionType === 'PAGE_LOAD' || e.actionType === 'SPA_NAVIGATION') && originOf(e.url) === origin) start = i + 1;
  });
  let delta = 0;
  let legacy = 0;
  for (const e of events.slice(start)) {
    if (e.actionType !== 'PAGE_DWELL' || originOf(e.url) !== origin) continue;
    if (Number.isFinite(e.dwellDeltaMs)) delta += Math.max(0, e.dwellDeltaMs);
    else if (Number.isFinite(e.dwellMs)) legacy = Math.max(legacy, e.dwellMs);
  }
  return delta + legacy;
}

function searchQuery(p) {
  const isSearchHost = hostMatches(p.host, SEARCH_HOSTS);
  if (!isSearchHost || !(/\/(search|scholar)\b/.test(p.path) || p.host.includes('duckduckgo') || p.params.has('q'))) return null;
  return p.params.get('q') || p.params.get('query') || p.params.get('p') || '';
}

function categoryLexicon(intentCategoryId) {
  return INTENT_CATEGORIES.find(c => c.id === intentCategoryId)?.keywords || [];
}

const silent = (reason, extra = {}) => ({ outcome: 'silent', reason, reasonLabel: '', score: 0, signals: [], ...extra });

/**
 * @returns {{outcome:'silent'|'checkin'|'lock', reason:string, reasonLabel:string, score:number,
 *   signals:string[], explicit?:true, checkinKind?:string, clear?:boolean}} clear: a feed, where waiting to ask only costs time
 */
export function decideDrift({
  intent, url, title = '', snippet = '', signals: pageSignals = {}, events = [], policy, now = Date.now(),
  relatedHostnames = [], sessionAligned = [], driftedHosts = [],
}) {
  const r = decideInner({
    intent, url, title, snippet, signals: pageSignals, events, policy, now, relatedHostnames, sessionAligned,
  });
  const p = parse(url);
  if (!p) return r;
  const relaxed = policy?.strictness === 'relaxed';
  // The user already said this site was a drift; coming back to a page that is still unrelated is a lock
  // (relaxed never locks from inference, and nobody is asked twice about a site).
  if (r.outcome === 'checkin' && matchesRelatedHostname(p.host, driftedHosts)) {
    if (relaxed) return silent('relaxed_no_lock');
    return {
      ...r, outcome: 'lock', reason: 'repeat_drift', score: 0.9,
      reasonLabel: 'You told me earlier that this site was a drift, and this page still feels far from your goal.',
    };
  }
  // The relaxed preset is gentle: it may ask, but it never locks from inference.
  if (relaxed && r.outcome === 'lock' && !r.explicit) {
    return { ...r, outcome: 'checkin', checkinKind: 'relaxed_ask', score: 0.5 };
  }
  return r;
}

function decideInner({
  intent, url, title = '', snippet = '', signals: pageSignals = {}, events = [], policy, now = Date.now(),
  relatedHostnames = [], sessionAligned = [],
}) {
  const p = parse(url);
  if (!p) return silent('invalid_url');
  const safePolicy = (policy && typeof policy === 'object' && policy.version === 1)
    ? policy : buildDefaultPolicy('deep_work', 'balanced');
  const intentCategoryId = safePolicy.intentCategoryId || null;
  const terms = intentTerms(intent);
  const signals = [];

  // 1. Explicit user authority, in order: related correction, custom allow, custom block.
  if (matchesRelatedHostname(p.host, relatedHostnames)) return silent('related_correction', { explicit: true });
  const custom = customRuleDecision(p.host, safePolicy);
  if (custom === 'allow') return silent('explicit_allow', { explicit: true });
  if (custom === 'block') {
    return {
      outcome: 'lock', reason: 'blocked_category', score: 0.95, explicit: true, signals: ['custom_block'],
      reasonLabel: 'You asked me to keep this site closed while you work.',
    };
  }
  const cat = inheritedSiteCategory(p.host);
  const isAuth = AUTH_HOST.test(p.host) || AUTH_PATH.test(p.path) || /[?&]authMode=/i.test(p.search);
  const hostPolicy = cat ? (safePolicy.categoryPolicies?.[cat.categoryId] || 'neutral') : 'neutral';
  const workCapable = hostMatches(p.host, WORK_CAPABLE);
  const classified = Boolean(intentCategoryId) && safePolicy.intentCategoryAssumed !== true && terms.length > 0;
  const pathText = `${p.path} ${p.search}`.toLowerCase();

  // 3. Alignment evidence.
  const topic = topicTerms(intent);
  const pathMatch = topic.terms.filter(t => addressHasTerm(pathText, t)).length >= topic.needed;
  const hostMatch = topic.terms.some(t => t.length >= 4 && p.host.includes(t));
  const label = p.host.split('.').slice(-2, -1)[0] || '';
  const named = hostMatch || (label.length <= 3 && words(intent).includes(label));
  // Only sites built around a feed have one; a company's home page is not a feed.
  const feedSite = cat && ['social_media', 'short_video', 'streaming', 'forums', 'memes', 'news', 'professional_network'].includes(cat.categoryId);
  // For someone taking a break the feed is the task.
  const feed = feedSite && intentCategoryId !== 'entertainment_allowed' && FEED_SEGMENTS.has((p.path.split('/')[1] || '').toLowerCase()) && !p.search.includes('q=');
  const query = searchQuery(p);
  // Words typed into a site's own search box are the user's, so every word of the task counts.
  const typed = p.params.get('q') || p.params.get('k') || p.params.get('search_query') || '';
  // Words that only name the site do not count as topic evidence.
  // One topic word in the title is enough. In the description of a site that is usually a distraction,
  // one shared word is often a coincidence, so there it takes two.
  const topicWords = topic.terms.filter(t => !p.host.includes(t));
  const distracting = ['block', 'warn'].includes(hostPolicy);
  const onTopic = topicHits(topicWords, title) >= topic.needed
    || topicHits(topicWords, `${title} ${snippet}`) >= (distracting ? Math.max(2, topic.needed) : topic.needed);

  const kind = (k, why, reason, extra = {}) => ({
    outcome: 'checkin', reason, reasonLabel: why, score: 0.5, signals: [...signals, `checkin:${k}`], checkinKind: k, ...extra,
  });
  const recent = events.filter(e => e && Number.isFinite(e.timestamp) && e.timestamp <= now && now - e.timestamp <= EVENT_WINDOW_MS);
  const dwell = pageDwellMs(recent, url);
  if (dwell > 0) signals.push(`dwell:${Math.round(dwell / 1000)}s`);

  // 2. A "yes, this is for my task" answer covers the site (or one page on a hub) for this session only.
  const alignKey = sessionAlignKey(url);
  if (alignKey && sessionAligned.includes(alignKey)) return silent('session_aligned', { explicit: true });

  if (titleNamesDifferentActivity(title)) {
    return kind('side_topic', 'This feels like a side road from your goal.', 'side_topic');
  }
  if (pathMatch || (query === null && topicHits(terms, typed) > 0)) return silent('aligned');
  if (named && !feed) return silent('aligned');
  if (onTopic) return silent('topic_aligned');
  // A feed is not the task even when the site's category matches the intent.
  if (categoryAligned(p.host, intentCategoryId) && !feed) return silent('aligned');
  if (isAuth && !(cat && safePolicy.categoryPolicies?.[cat.categoryId] === 'block')) return silent('sign_in');


  // 4. Named site, but a feed page: the intent mentions the site, the feed is not the task.
  if (named && feed) return kind('feed', 'You came here for something specific, and this feels like the feed.', 'named_site_feed');

  // 5. Vague or unclassified intent: never lock. Ask only on sites that are usually off-task.
  if (!classified) {
    if (hostPolicy === 'block' || (hostPolicy === 'warn' && pageDwellMs(events, url) >= (safePolicy.strictness === 'relaxed' && cat && DISTRACTION_CATEGORIES.includes(cat.categoryId) ? SHORT_STAY_MS : WARN_DWELL_MS))) {
      return kind('vague', `${p.host} is often a detour, and your goal is too broad for me to be sure.`, 'vague_intent');
    }
    return silent('vague_intent');
  }

  // 6. Clear drift: a block-category site that is not work-capable and shows no link to the task.
  if (hostPolicy === 'block' && !workCapable) {
    return {
      outcome: 'lock', reason: 'blocked_category', score: 0.95, signals: [`blocked_category:${cat?.categoryId}`],
      reasonLabel: `This feels like a drift. ${p.host} doesn't match your goal.`,
    };
  }
  // 7. Block-category host that people also use for work: ask.
  if (hostPolicy === 'block') {
    const video = cat?.categoryId === 'short_video' || pageSignals.video;
    return kind(video ? 'video' : 'social',
      video ? 'This video feels like a drift from your goal.' : `${p.host} feels like a drift from your goal.`,
      'work_capable_site', { clear: feed && !p.params.has('v') });
  }
  // 8. Searches: does the query relate to the task?
  if (query !== null) {
    if (p.host.includes('scholar.google') && ['research', 'learning', 'writing'].includes(intentCategoryId)) {
      return silent('scholar_research');
    }
    if (QUICK_LOOKUP.test(query)) return silent('quick_lookup');
    const qTokens = words(query).filter(t => t.length > 2 && !STOP.has(t));
    const lexicon = [...terms, ...categoryLexicon(intentCategoryId)];
    const related = qTokens.some(q => lexicon.some(t => termMatches(q, t)));
    if (qTokens.length > 0 && !related) return kind('search', 'This search feels like a step away from your goal.', 'off_topic_search');
    return silent('search');
  }
  // 9. The user's own policy allows the site: no drift enforcement.
  if (hostPolicy === 'allow' && feed && dwell >= WARN_DWELL_MS) {
    return kind('feed', 'This feels like the feed, not your goal.', 'allowed_site_feed');
  }
  if (hostPolicy === 'allow') return silent('allowed_category');

  // 10. Watched category (news, shopping, forums...) with no topic overlap.
  if (hostPolicy === 'warn') {
    const watchAfter = safePolicy.strictness === 'relaxed' && cat && DISTRACTION_CATEGORIES.includes(cat.categoryId) ? SHORT_STAY_MS : WARN_DWELL_MS;
    if (dwell >= watchAfter) return kind('watched', `You've been on ${p.host} for a while, and it doesn't seem to match your goal.`, 'warn_category_dwell');
    return silent('warn_category');
  }
  // 11. Video playing on an unlisted host. A long stay alone is no reason to ask: it is usually reading.
  if (pageSignals.video) return kind('video', 'This video feels like a drift from your goal.', 'video_unrelated');
  return silent('low_confidence');
}

// ── The result as an alignment score ──────────────────────────────────
// Silent outcomes that rest on evidence or on the user's own word that the site belongs to the task.
const ALIGNED_REASONS = new Set(['aligned', 'topic_aligned', 'related_correction', 'explicit_allow', 'session_aligned', 'scholar_research']);

/**
 * Maps a rules decision to the stored check result: alignment is 1 - drift score.
 * A silent outcome also covers pages the rules could not judge; those have no score.
 * @returns {{verdict:'aligned'|'uncertain'|'drift'|'blocked', score:number|null}}
 */
export function alignmentOf(decision) {
  const score = Math.round((1 - decision.score) * 100) / 100;
  if (decision.outcome === 'lock' && decision.reason === 'blocked_category') return { verdict: 'blocked', score };
  if (decision.outcome === 'lock' || decision.reason === 'repeat_drift') return { verdict: 'drift', score };
  if (decision.outcome === 'checkin') return { verdict: 'uncertain', score };
  if (ALIGNED_REASONS.has(decision.reason)) return { verdict: 'aligned', score };
  // The policy permits the site, which says nothing about how close it is to the intent.
  if (decision.reason === 'allowed_category') return { verdict: 'aligned', score: null };
  return { verdict: 'uncertain', score: null };
}

/** The same for an AI answer: its confidence counts toward or against alignment. */
export function alignmentOfModel({ isAligned, confidence }, threshold) {
  const score = Math.round((isAligned ? confidence : 1 - confidence) * 100) / 100;
  if (confidence < threshold) return { verdict: 'uncertain', score };
  return { verdict: isAligned ? 'aligned' : 'drift', score };
}
