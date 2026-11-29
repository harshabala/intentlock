import {
  assertStorageCommit,
  getStorageGeneration,
  isStorageDeletionActive,
  runStorageMutation,
} from '../storage-queue.js';

export function installChrome(s) {
  s.storageGet = function storageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (result) => resolve(result || {}));
    });
  };

  s.storageSet = function storageSet(values) {
    assertStorageCommit();
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(values, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  };

  s.storageRemove = function storageRemove(keys) {
    assertStorageCommit();
    return new Promise((resolve, reject) => {
      chrome.storage.local.remove(keys, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  };

  s.enqueueSessionMutation = function enqueueSessionMutation(operation, epoch = getStorageGeneration()) {
    const pending = runStorageMutation(operation, epoch);
    // Event listeners may intentionally ignore results; request handlers still
    // receive the original rejection and must not announce success.
    pending.catch(() => {});
    return pending;
  };

  s.createNonce = function createNonce() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  };

  s.sendTabMessage = function sendTabMessage(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        const error = chrome.runtime.lastError;
        resolve({ response, error: error ? new Error(error.message) : null });
      });
    });
  };

  s.getTab = function getTab(tabId) {
    return new Promise((resolve) => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(tab || null);
      });
    });
  };

  s.queryTabs = function queryTabs(queryInfo) {
    return new Promise((resolve) => chrome.tabs.query(queryInfo, (tabs) => resolve(tabs || [])));
  };

  s.updateTab = function updateTab(tabId, updateProperties) {
    return new Promise((resolve, reject) => {
      chrome.tabs.update(tabId, updateProperties, (tab) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(tab || null);
      });
    });
  };

  s.removeTab = function removeTab(tabId) {
    return new Promise((resolve, reject) => {
      if (typeof chrome.tabs.remove !== 'function') {
        reject(new Error('Chrome tabs.remove is unavailable.'));
        return;
      }
      chrome.tabs.remove(tabId, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  };

  s.createTab = function createTab(createProperties) {
    return new Promise((resolve, reject) => {
      chrome.tabs.create(createProperties, (tab) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(tab || null);
      });
    });
  };

  s.goBackTab = function goBackTab(tabId) {
    return new Promise((resolve, reject) => {
      if (typeof chrome.tabs.goBack !== 'function') { reject(new Error('unavailable')); return; }
      chrome.tabs.goBack(tabId, () => (chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve()));
    });
  };

  s.getLocalIfCurrent = function getLocalIfCurrent(keys, epoch, onResult) {
    chrome.storage.local.get(keys, (result) => {
      if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
      onResult(result);
    });
  };
}
