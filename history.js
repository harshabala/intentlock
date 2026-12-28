import './theme.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { sessionLine } from './ui.js';

let dataDeletionInProgress = false;
let privacyRevision = 0;

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'DATA_DELETION_STARTED') { dataDeletionInProgress = true; privacyRevision++; }
  if (message?.type === 'DATA_DELETED') { dataDeletionInProgress = false; privacyRevision++; }
});

document.addEventListener('DOMContentLoaded', () => {
  const historyList = document.getElementById('history-list');
  const emptyState = document.getElementById('empty-state');
  const searchInput = document.getElementById('history-search');

  let allSessions = [];
  let currentFilter = 'all';
  let searchQuery = '';
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') {
      allSessions = [];
      historyList.textContent = '';
      showEmpty();
    }
  });

  function showEmpty(title = 'No sessions recorded yet.', hint = 'Complete a session to see it here.') {
    emptyState.querySelector('.empty-title').textContent = title;
    emptyState.querySelector('.no-session').textContent = hint;
    emptyState.classList.remove('hidden');
  }

  function dayName(time) {
    const day = new Date(time);
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (day.toDateString() === today.toDateString()) return 'Today';
    if (day.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return day.toLocaleDateString('en-US', {
      weekday: 'long', month: 'long', day: 'numeric',
      ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
    });
  }

  function loadSessionHistory(callback) {
    const revision = privacyRevision;
    chrome.storage.local.get(['sessionHistory', 'privacyMutationState'], (result) => {
      if (dataDeletionInProgress || revision !== privacyRevision || result.privacyMutationState?.deleting) { callback([]); return; }
      const rawHistory = Array.isArray(result.sessionHistory) ? result.sessionHistory : [];
      callback(sanitizeSessionHistory(rawHistory));
    });
  }

  // Load and sanitize for display; pruning here is in-memory only (not written back).
  loadSessionHistory((sessions) => {
    allSessions = sessions;

    if (allSessions.length === 0) {
      showEmpty();
      document.querySelector('.history-controls').classList.add('hidden');
      return;
    }

    // Setup filter buttons
    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        currentFilter = btn.dataset.filter;
        renderSessions();
      });
    });

    // Setup search
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      renderSessions();
    });

    renderSessions();
  });

  function filterSessions(sessions) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

    let filtered = sessions;

    // Apply time filter
    switch (currentFilter) {
      case 'today':
        filtered = filtered.filter(s => new Date(s.startTime) >= today);
        break;
      case 'week':
        filtered = filtered.filter(s => new Date(s.startTime) >= weekAgo);
        break;
      case 'month':
        filtered = filtered.filter(s => new Date(s.startTime) >= monthAgo);
        break;
    }

    // Apply search filter
    if (searchQuery) {
      filtered = filtered.filter(s => s.intent.toLowerCase().includes(searchQuery));
    }

    return filtered;
  }

  function renderSessions() {
    historyList.textContent = '';

    const filtered = filterSessions(allSessions);

    if (filtered.length === 0) {
      showEmpty('No sessions match.', 'Try other words or a longer period.');
      return;
    }
    emptyState.classList.add('hidden');

    // Render sessions (newest first)
    let shownDay = '';
    let dayGroup = null;
    [...filtered].reverse().forEach(session => {
      const day = dayName(session.startTime);
      if (day !== shownDay) {
        shownDay = day;
        dayGroup = document.createElement('section');
        dayGroup.className = 'history-day';
        const dayHeading = document.createElement('h2');
        dayHeading.textContent = day;
        dayGroup.appendChild(dayHeading);
        historyList.appendChild(dayGroup);
      }

      const card = document.createElement('article');
      card.className = 'history-card';

      const intent = document.createElement('p');
      intent.className = 'history-intent';
      intent.textContent = session.intent;
      card.append(intent, sessionLine(session));

      // Meta row
      const meta = document.createElement('div');
      meta.className = 'history-meta';

      const duration = Math.round((session.endTime - session.startTime) / 60000);

      const items = [
        new Date(session.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        `${duration} min`
      ];
      if (session.onIntentRatio != null) {
        items.push(`${Math.round(session.onIntentRatio * 100)}% on intent`);
      }
      items.push(`${session.driftCount || 0} drift${(session.driftCount || 0) !== 1 ? 's' : ''}`);

      if (session.timeBudget) {
        const diff = duration - session.timeBudget;
        items.push(diff <= 0 ? 'Under budget' : `${diff} min over`);
      }

      items.forEach((item) => {
        const span = document.createElement('span');
        span.textContent = item;
        meta.appendChild(span);
      });

      card.appendChild(meta);

      const overrides = Array.isArray(session.overrides) ? session.overrides : [];
      const reflections = overrides.filter(o => o.reflection);
      if (reflections.length > 0) {
        const reflSection = document.createElement('div');
        reflSection.className = 'history-reflections';

        reflections.forEach(o => {
          const item = document.createElement('div');
          item.className = 'reflection-item';

          const quote = document.createElement('p');
          quote.className = 'reflection-text';
          quote.textContent = `“${o.reflection}”`;

          item.appendChild(quote);

          if (o.hostname || o.url) {
            const urlNote = document.createElement('p');
            urlNote.className = 'reflection-url';
            if (o.hostname) {
              urlNote.textContent = o.hostname.replace(/^www\./, '');
            } else {
              try {
                urlNote.textContent = new URL(o.url).hostname.replace(/^www\./, '');
              } catch {
                urlNote.textContent = o.url;
              }
            }
            item.appendChild(urlNote);
          }

          reflSection.appendChild(item);
        });

        card.appendChild(reflSection);
      }

      dayGroup.appendChild(card);
    });
  }
});
