import { decideDrift, inheritedSiteCategory } from '../drift-decision.js';
import { customRuleDecision, evaluatePolicyDrift, getSiteCategory, isUrlAligned } from '../heuristic-policy.js';
import { sanitizeUrl } from '../privacy-utils.js';

export function installDomain(s) {
  function extractDomain(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return null;
    }
  }

  function isTrackableUrl(url) {
    return sanitizeUrl(url) != null;
  }

  function domainsShareCooldown(evaluatedDomain, cooldownDomain) {
    return evaluatedDomain === cooldownDomain ||
      evaluatedDomain.endsWith(`.${cooldownDomain}`) ||
      cooldownDomain.endsWith(`.${evaluatedDomain}`);
  }

  function isDomainOnCooldown(evaluatedDomain, cooldowns, now = Date.now()) {
    if (!evaluatedDomain) return false;
    for (const [cooldownDomain, expiresAt] of cooldowns.entries()) {
      if (now < expiresAt && domainsShareCooldown(evaluatedDomain, cooldownDomain)) {
        return true;
      }
    }
    return false;
  }

  function pruneExpiredCooldowns(now = Date.now()) {
    let mapChanged = false;
    for (const [cooldownDomain, expiresAt] of s.overrideCooldowns.entries()) {
      if (now >= expiresAt) {
        s.overrideCooldowns.delete(cooldownDomain);
        mapChanged = true;
      }
    }
    return mapChanged;
  }

  function relatedHostnamesList() {
    return Object.keys(s.relatedDomainMarks || {});
  }

  // Stored events may predate validation or be corrupted; only objects count.
  function sessionEvents(session) {
    return Array.isArray(session?.events)
      ? session.events.filter(event => event && typeof event === 'object' && !Array.isArray(event))
      : [];
  }

  // Explicit allows, related corrections and aligned sites all count as on-intent.
  function isOnIntent(session, url) {
    const policy = session.heuristicPolicy || s.heuristicPolicy;
    const relatedHostnames = relatedHostnamesList();
    if (isUrlAligned(session.intent, url, policy, relatedHostnames)) return true;
    return evaluatePolicyDrift({ intent: session.intent, url, policy, relatedHostnames }).explicit === true;
  }

  /** The rules block this site for this session, whatever was browsed before. */
  function isBlocked(session, url) {
    const policy = session.heuristicPolicy || s.heuristicPolicy;
    const { outcome, reason } = decideDrift({ intent: session.intent, url, policy, relatedHostnames: relatedHostnamesList() });
    return outcome === 'lock' && reason === 'blocked_category';
  }

  /** The user's rule that blocks this host: their own domain rule, or the listed site of a blocked category. */
  function blockRule(host, policy) {
    const covers = (domain) => host === domain || host.endsWith(`.${domain}`);
    if (customRuleDecision(host, policy) === 'block') {
      const pattern = policy.customBlockDomains
        .map(domain => String(domain || '').replace(/^www\./, '').toLowerCase())
        .filter(domain => domain && covers(domain))
        .sort((a, b) => b.length - a.length)[0];
      return { source: 'custom', pattern, action: 'block' };
    }
    let pattern = host;
    while (pattern.includes('.') && !getSiteCategory(pattern)) pattern = pattern.slice(pattern.indexOf('.') + 1);
    return { source: 'category', pattern: getSiteCategory(pattern) ? pattern : host, action: 'block' };
  }

  function siteCategoryLabel(host) {
    return (host && inheritedSiteCategory(host)?.label) || null;
  }

  /** A bare hostname as the user would write it, or null. A lone label would cover every site under it. */
  function cleanHost(value) {
    if (typeof value !== 'string' || value.length > 253) return null;
    const host = value.trim().toLowerCase().replace(/^www\./, '');
    if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) || (!host.includes('.') && host !== 'localhost')) return null;
    const hostname = extractDomain(`https://${host}`);
    return hostname === host ? host : null;
  }

  s.blockRule = blockRule;
  s.siteCategoryLabel = siteCategoryLabel;
  s.cleanHost = cleanHost;
  s.extractDomain = extractDomain;
  // While a tab changes page, `url` is still the page it is leaving. Judge it by where it is going.
  s.tabHost = (tab) => extractDomain(tab?.pendingUrl || tab?.url) || null;
  s.isTrackableUrl = isTrackableUrl;
  s.isDomainOnCooldown = isDomainOnCooldown;
  s.pruneExpiredCooldowns = pruneExpiredCooldowns;
  s.relatedHostnamesList = relatedHostnamesList;
  s.sessionEvents = sessionEvents;
  s.isOnIntent = isOnIntent;
  s.isBlocked = isBlocked;
}
