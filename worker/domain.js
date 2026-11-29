import { evaluatePolicyDrift, isUrlAligned } from '../heuristic-policy.js';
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

  s.extractDomain = extractDomain;
  s.isTrackableUrl = isTrackableUrl;
  s.isDomainOnCooldown = isDomainOnCooldown;
  s.pruneExpiredCooldowns = pruneExpiredCooldowns;
  s.relatedHostnamesList = relatedHostnamesList;
  s.sessionEvents = sessionEvents;
  s.isOnIntent = isOnIntent;
}
