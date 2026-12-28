import { cloneTemplate } from '../ui.js';
import { onPlainClick } from './session-parts.js';

// ERR_TAB_RESTRICTED uses the template's own words.
const PROBLEMS = {
  ERR_TRACKING_OFF: {
    title: 'Tracking is turned off',
    text: 'IntentLock is not checking any pages, so the lock cannot run. Your session timer is still running.',
    hint: 'Turn tracking on in Settings, then retry the check.',
    still: 'Tracking is still off. Turn it on in Settings to test the lock.',
  },
  ERR_TAB_RESTRICTED: {
    still: 'Still on a restricted browser page. Open any web tab to test the lock.',
  },
};

// data: { error?: { code, message } }. With an error this is the failed lock check; without one, no session is running.
export function render(ctx, data = {}) {
  const root = cloneTemplate('view-session-empty');
  const find = (id) => root.querySelector(`#${id}`);
  const restricted = {
    title: find('lock-error-title').textContent.trim(),
    text: find('lock-error-text').textContent.trim(),
    hint: find('lock-error-hint').textContent.trim(),
  };
  let failed = false;

  function draw(error) {
    failed = Boolean(error) && error.code !== 'ERR_NO_SESSION';
    find('panel-empty').hidden = failed;
    find('panel-error').hidden = !failed;
    if (!failed) return;
    const known = error.code === 'ERR_TAB_RESTRICTED' ? restricted : PROBLEMS[error.code];
    find('lock-error-code').textContent = error.code || '';
    find('lock-error-title').textContent = known?.title || 'The lock check did not finish';
    find('lock-error-text').textContent = known?.text || error.message;
    find('lock-error-hint').textContent = known?.hint || 'Retry the check. If it keeps failing, reload the extension.';
  }

  const retry = find('retry-lock-btn');
  const feedback = find('retry-feedback');
  retry.addEventListener('click', () => {
    if (retry.disabled) return;
    retry.disabled = true;
    feedback.hidden = false;
    feedback.textContent = 'Checking active tab permissions...';
    ctx.testLock((error) => {
      retry.disabled = false;
      if (!error) {
        feedback.textContent = 'Lock check passed. The test lock is showing on your web tab.';
        return;
      }
      draw(error);
      feedback.textContent = PROBLEMS[error.code]?.still || 'The check failed again.';
    });
  });
  onPlainClick(find('back-to-session'), () => ctx.openSession());

  draw(data.error);
  return { el: root, update: () => failed };
}
