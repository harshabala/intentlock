import assert from 'node:assert/strict';
import test from 'node:test';
import { installSession } from '../worker/session.js';

test('a page joins the session tab group only when it is in no group yet', async () => {
  const grouped = [];
  const tabs = { 1: { id: 1, groupId: -1 }, 2: { id: 2, groupId: 77 }, 3: { id: 3, groupId: 5 } };
  globalThis.chrome = {
    tabGroups: { get: async () => ({ id: 5 }) },
    tabs: { group: async ({ tabIds, groupId }) => { grouped.push([...tabIds, groupId]); } },
  };
  const s = {};
  installSession(s);
  s.getTab = async (id) => tabs[id] || null;
  s.sessionTabGroupId = 5;
  for (const id of [1, 2, 3, 4]) await s.addTabToGroup(id);
  assert.deepEqual(grouped, [[1, 5]]);
});
