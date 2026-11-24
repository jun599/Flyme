// SPDX-License-Identifier: AGPL-3.0-only

import { ipcRenderer } from 'electron';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  getAllConversationsUnreadStats,
  getConversationLookup,
} from '../state/selectors/conversations.dom.ts';
import { getItems, getUnreadCountBadgeType } from '../state/selectors/items.dom.ts';
import { getSelectedConversationId } from '../state/selectors/nav.std.ts';
import * as Registration from '../util/registration.preload.ts';
import { getUnreadCountForBadge } from '../util/countUnreadStats.std.ts';
import { bridgeChannels, standaloneView } from './SignalBridge.std.ts';
import { bindFlymeSendPolicy } from './flymeSendPolicy.preload.ts';
import { includesRecoveryKey } from './RecoveryKey.std.ts';
import type {
  BridgeView,
  ClientReport,
  Configuration,
  TranslationRequest,
  TranslationResult,
} from './SignalBridge.std.ts';

let view: BridgeView = { ...standaloneView, phase: 'connecting' };
bindFlymeSendPolicy(() => view.phase);
const listeners = new Set<() => void>();
const configurations = new Map<string, Promise<Configuration>>();

function updateView(next: BridgeView): void {
  if (
    view.incomingGeneration > next.incomingGeneration ||
    view.outgoingGeneration > next.outgoingGeneration
  ) {
    return;
  }
  if (
    next.incomingGeneration !== view.incomingGeneration ||
    next.phase !== view.phase
  ) {
    configurations.clear();
  }
  view = next;
  for (const listener of listeners) {
    listener();
  }
}

ipcRenderer.on(bridgeChannels.update, (_event, next: BridgeView) =>
  updateView(next)
);
void ipcRenderer
  .invoke(bridgeChannels.view)
  .then(updateView, () =>
    updateView({ ...view, phase: 'disconnected', active: false })
  );

export function getFlymeView(): BridgeView {
  return view;
}

export function useFlymeView(): BridgeView {
  return useSyncExternalStore(subscribe, getFlymeView);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function whenFlymeWindowVisible(
  nativeVisible: Promise<void>
): Promise<void> {
  let stop = () => {};
  try {
    await Promise.race([
      nativeVisible,
      new Promise<void>(resolve => {
        const check = () => {
          if (view.phase === 'ready' && view.active) {
            resolve();
          }
        };
        stop = subscribe(check);
        // The host can present the HWND before preload subscribes. The initial
        // view IPC query replays that state; no Electron show event is needed.
        check();
      }),
    ]);
  } finally {
    stop();
  }
}

function readConfiguration(id: string): Promise<Configuration> {
  const existing = configurations.get(id);
  if (existing) {
    return existing;
  }
  const request: Promise<Configuration> = ipcRenderer.invoke(
    bridgeChannels.configuration,
    id
  );
  configurations.set(id, request);
  void request.catch(() => {
    if (configurations.get(id) === request) {
      configurations.delete(id);
    }
  });
  return request;
}

export function useFlymeConfiguration(
  conversationId: string,
  bridge: BridgeView
): Configuration | null {
  const [observed, setObserved] = useState<{
    id: string;
    generation: number;
    config: Configuration;
  }>();
  const generation = bridge.incomingGeneration;
  const { phase } = bridge;
  useEffect(() => {
    if (phase !== 'ready') {
      return;
    }
    let current = true;
    void readConfiguration(conversationId).then(
      config => {
        if (current) {
          setObserved({ id: conversationId, generation, config });
        }
      },
      () => {
        // A missing configuration keeps automatic translation unavailable.
      }
    );
    return () => {
      current = false;
    };
  }, [conversationId, generation, phase]);
  if (
    phase !== 'ready' ||
    observed?.id !== conversationId ||
    observed.generation !== generation ||
    (bridge.revision && observed.config.revision !== bridge.revision)
  ) {
    return null;
  }
  return observed.config;
}

export async function requestFlymeTranslation(
  input: TranslationRequest,
  signal: AbortSignal
): Promise<TranslationResult> {
  signal.throwIfAborted();
  if (includesRecoveryKey(input.text, getItems(window.reduxStore.getState()).accountEntropyPool)) {
    return { skipped: true, reason: 'recovery-key', revision: input.revision };
  }
  const requestId = globalThis.crypto.randomUUID();
  const cancel = () => {
    void ipcRenderer.invoke(bridgeChannels.cancel, requestId).catch(() => {
      // The bridge can disappear as the window or host is closing.
    });
  };
  const pending: Promise<TranslationResult> = ipcRenderer.invoke(
    bridgeChannels.translate,
    { ...input, requestId }
  );
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await pending;
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (!signal.aborted) {
      cancel();
    }
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function observeFlymeClientState(): void {
  const store = window.reduxStore;
  let serialized = '';
  const update = () => {
    if (view.phase === 'standalone' || view.phase === 'disconnected') {
      return;
    }
    const state = store.getState();
    const id = getSelectedConversationId(state);
    const linked = Registration.isDone();
    const current = linked && id ? getConversationLookup(state)[id] : undefined;
    const unread = linked
      ? getUnreadCountForBadge(
          getAllConversationsUnreadStats(state),
          getUnreadCountBadgeType(state)
        )
      : null;
    const report: ClientReport = {
      linked,
      unread,
      context: current
        ? {
            conversationId: current.id,
            conversationTitle: current.title
              .replace(/[\x00-\x1f\x7f]/g, ' ')
              .slice(0, 500),
            conversationType: current.type === 'group' ? 'group' : 'private',
          }
        : {
            conversationId: '',
            conversationTitle: '',
            conversationType: 'unknown',
          },
    };
    const key = JSON.stringify(report);
    if (serialized !== key) {
      serialized = key;
      void ipcRenderer.invoke(bridgeChannels.report, report).catch(() => {
        // The main frame may be closing.
      });
    }
  };
  const stopStore = store.subscribe(update);
  const stopView = subscribe(update);
  window.addEventListener(
    'unload',
    () => {
      stopStore();
      stopView();
    },
    { once: true }
  );
  update();
}
