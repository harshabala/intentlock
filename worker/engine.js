// worker/engine.js — what decides page checks right now, and the connection test.
import { clearLlmBackoff, getBackoffKind, getQuotaBackoffUntil, isLlmBackedOff } from '../llm-backoff.js';
import { getLlmConfig, isLlmConfigured, isLocalConfig, listProviderModels, providerLabel, testProviderConnection } from '../providers.js';
import { apiMessage } from './trace.js';
import { assertStorageEpoch } from '../storage-queue.js';

function hostOf(url) {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

export function engineOf(config) {
  if (!isLlmConfigured(config)) return 'rules';
  return isLocalConfig(config) ? 'local' : 'cloud';
}

export function installEngine(s) {
  s.getEngineStatus = async function getEngineStatus() {
    const config = await getLlmConfig();
    const { activeSession } = await s.storageGet(['activeSession']);
    const engine = engineOf(config);
    const paused = engine !== 'rules' && isLlmBackedOff();
    return {
      status: 'ok',
      engine,
      providerId: config.providerId || null,
      providerLabel: providerLabel(config),
      model: config.model || null,
      endpoint: hostOf(config.baseUrl),
      state: config.disabled ? 'ready' : engine === 'rules' ? 'unconfigured' : paused ? getBackoffKind() : 'ready',
      backoffUntil: paused ? getQuotaBackoffUntil() : null,
      tokensUsed: Number.isFinite(activeSession?.tokensUsed) ? activeSession.tokensUsed : null,
    };
  };

  s.listModels = async function listModels(config, epoch) {
    const result = await listProviderModels(config);
    assertStorageEpoch(epoch);
    return { status: 'ok', ...result };
  };

  s.testEngine = async function testEngine(config, epoch) {
    const result = await testProviderConnection(config);
    assertStorageEpoch(epoch);
    // Reaching the engine in use ends the pause after an earlier failure.
    if (result.ok && result.inUse && isLlmBackedOff()) {
      clearLlmBackoff();
      await s.enqueueSessionMutation(() => s.storageRemove(['llmBackoffUntil', 'llmBackoffKind']), epoch);
    }
    if (result.inUse && Number.isFinite(result.tokens)) {
      const { activeSession } = await s.storageGet(['activeSession']);
      if (activeSession?.isActive) await s.recordCheck({ session: activeSession, tokens: result.tokens }, epoch);
    }
    if (result.requested) {
      void s.trace({
        type: 'api', engine: result.engine, model: result.model, ms: result.ms,
        message: result.ok ? 'Connection test succeeded.' : `Connection test failed. ${apiMessage(result.message)}`,
        payload: result.code ? { code: result.code } : null,
      }, epoch);
    }
    return { status: 'ok', ok: result.ok, ms: result.ms, message: result.message, ...(result.code ? { code: result.code } : {}) };
  };
}
