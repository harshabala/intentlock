// The session cannot be shown: its data did not load, or it is being deleted.
import { cloneTemplate } from '../ui.js';

const STATES = {
  'load-error': {
    status: 'Load error', heading: 'Session unavailable', icon: 'ph-warning-circle',
    title: 'Session data could not load.', text: 'Local storage did not respond. Retry to restore your session.',
  },
  deleting: {
    status: 'Deleting data', heading: 'Clearing local records', icon: 'ph-trash',
    title: 'Deleting session data...',
    text: 'Removing saved sessions and trace logs from this browser. Controls are locked until complete.',
  },
};

export function render(_ctx, { kind = 'load-error' } = {}) {
  const el = cloneTemplate('view-system');
  const state = STATES[kind];
  for (const name of ['status', 'heading', 'title', 'text']) el.querySelector(`#system-${name}`).textContent = state[name];
  el.querySelector('#system-icon').className = `ph ${state.icon} text-[22px] text-light-on-surface`;
  const retry = el.querySelector('#system-retry');
  retry.hidden = kind !== 'load-error';
  retry.addEventListener('click', () => location.reload());
  el.querySelector('#system-progress').hidden = kind !== 'deleting';
  return { el };
}
