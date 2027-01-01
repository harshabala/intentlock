import { expect } from './fixtures.mjs';

// Production-UI steps shared by browser journeys.
export const intent = 'Draft quarterly report';
export const lockHost = '#intentlock-intervention-host';

export async function onboard(journey) {
  const page = await journey.context.newPage();
  await page.goto(journey.extensionUrl('newtab.html'));
  await expect(page.getByRole('heading', { name: 'How IntentLock works' })).toBeVisible();
  await page.getByRole('button', { name: 'Rehearse lock' }).click();
  await expect(page.getByRole('heading', { name: 'This feels like a drift from your goal.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue 5 min' })).toBeDisabled();
  await page.getByRole('button', { name: 'Close this tab' }).click();
  await page.getByRole('button', { name: 'Return to setup' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set your first intent' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pick your work mode' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Save & continue' }).click();
  await expect(page.getByRole('heading', { name: "I'm ready when you are" })).toBeVisible();
  await page.getByRole('button', { name: 'Start first session' }).click();
  return page;
}

export async function configure(journey) {
  const options = await journey.context.newPage();
  await options.goto(journey.extensionUrl('options.html'));
  await expect(options.locator('#api-key')).toHaveValue('');
  await options.locator('#policies-disclosure-btn').click();
  await options.locator('#custom-block-domains').fill('distraction.localhost\nother.localhost');
  await options.getByRole('button', { name: 'Save domains' }).click();
  await expect(options.locator('#sites-status')).toHaveText('Site policies saved.');
  await expect.poll(async () => (await journey.storage()).heuristicPolicy.customBlockDomains)
    .toEqual(['distraction.localhost', 'other.localhost']);
  return options;
}

export async function start(page, journey) {
  await page.locator('#intent-input').fill(intent);
  await page.getByRole('button', { name: 'No limit' }).click();
  await expect(page.locator('#time-budget')).toHaveValue('');
  await page.locator('#start-btn').click();
  await expect(page.getByRole('button', { name: 'End session', exact: true })).toBeVisible();
  const state = await journey.storage();
  expect(state.activeSession.timeBudget).toBeNull();
  expect(state.activeSession.intent).toBe(intent);
  expect(state.llmApiKey || state.openaiApiKey).toBeFalsy();
  expect(await journey.worker.evaluate(() => chrome.storage.session.get(null)))
    .not.toHaveProperty('llmApiKey');
  return state.activeSession.id;
}

export async function visit(journey, host, path) {
  const page = await journey.context.newPage();
  await page.goto(journey.fixtureUrl(host, path));
  await page.bringToFront();
  return page;
}

export async function locked(page, journey) {
  await expect(page.locator(lockHost)).toBeVisible();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect.poll(async () => Object.values((await journey.storage()).interventionStates || {})
    .some(state => state.originalUrl === page.url())).toBe(true);
}


// A session with a score stops at its result first; one without goes straight to the report.
export async function endToReport(home) {
  await home.getByRole('button', { name: 'End session', exact: true }).click();
  await home.getByRole('dialog').getByRole('button', { name: 'End session', exact: true }).click();
  const report = home.getByRole('heading', { name: 'Session report', exact: true });
  const result = home.getByRole('link', { name: 'View full report' });
  await expect(report.or(result)).toBeVisible();
  if (await result.isVisible()) await result.click();
  await expect(report).toBeVisible();
}
