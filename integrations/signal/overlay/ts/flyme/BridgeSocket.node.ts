// SPDX-License-Identifier: AGPL-3.0-only

import { clearTimeout, setTimeout } from 'node:timers';

type Event =
  | {
      name: 'configuration' | 'clear-translations';
      payload: { revision: number };
    }
  | { name: 'presentation'; payload: { active: boolean } }
  | { name: 'focus'; payload: { focused: boolean } }
  | { name: 'shutdown'; payload: undefined };

type Pending = {
  method: 'configuration' | 'translate' | 'cancel';
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

// Node's WebSocket extends the browser constructor with HTTP request headers.
const NodeWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> }
) => WebSocket;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseEvent(frame: Record<string, unknown>): Event | undefined {
  const { name, payload } = frame;
  if (name === 'shutdown' && payload === undefined) {
    return { name, payload };
  }
  if (!isRecord(payload)) {
    return undefined;
  }
  if (
    name === 'focus' &&
    Object.keys(frame).length === 3 &&
    Object.keys(payload).length === 1 &&
    typeof payload.focused === 'boolean'
  ) {
    return { name, payload: { focused: payload.focused } };
  }
  if (
    (name === 'configuration' || name === 'clear-translations') &&
    typeof payload.revision === 'number' &&
    Number.isSafeInteger(payload.revision) &&
    payload.revision > 0
  ) {
    return { name, payload: { revision: payload.revision } };
  }
  return undefined;
}

export class BridgeSocket {
  readonly #socket: WebSocket;
  readonly #onReady: () => void;
  readonly #onEvent: (event: Event) => void;
  readonly #onDisconnect: () => void;
  readonly #requests = new Map<string, Pending>();
  readonly #handshakeTimer: ReturnType<typeof setTimeout>;
  #ready = false;
  #ended = false;

  constructor(
    url: string,
    token: string,
    handle: string,
    onReady: () => void,
    onEvent: (event: Event) => void,
    onDisconnect: () => void
  ) {
    this.#onReady = onReady;
    this.#onEvent = onEvent;
    this.#onDisconnect = onDisconnect;
    this.#socket = new NodeWebSocket(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Flyme-Translation-Wait': '1',
      },
    });
    this.#handshakeTimer = setTimeout(() => this.close(), 12000);
    this.#socket.addEventListener('open', () => {
      this.#socket.send(
        JSON.stringify({ type: 'hello', version: 3, pid: process.pid, handle })
      );
    });
    this.#socket.addEventListener('message', event =>
      this.#receive(event.data)
    );
    this.#socket.addEventListener('error', () => this.close());
    this.#socket.addEventListener('close', () => this.#end());
  }

  request(
    method: 'configuration' | 'translate' | 'cancel',
    id: string,
    params: object
  ): Promise<unknown> {
    if (
      !this.#ready ||
      this.#ended ||
      this.#socket.readyState !== WebSocket.OPEN
    ) {
      return Promise.reject(new Error('Flyme Signal bridge is unavailable'));
    }
    if (this.#requests.has(id)) {
      return Promise.reject(new Error('Duplicate Flyme Signal bridge request'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#requests.delete(id);
        reject(new Error('Flyme Signal bridge request timed out'));
      }, 60000);
      this.#requests.set(id, { method, resolve, reject, timer });
      try {
        this.#socket.send(
          JSON.stringify({ type: 'request', id, method, params })
        );
      } catch {
        this.#requests.delete(id);
        clearTimeout(timer);
        reject(new Error('Flyme Signal bridge request could not be sent'));
      }
    });
  }

  report(frame: object): void {
    if (
      this.#ready &&
      !this.#ended &&
      this.#socket.readyState === WebSocket.OPEN
    ) {
      this.#socket.send(JSON.stringify(frame));
    }
  }

  close(): void {
    this.#end();
    this.#socket.close();
  }

  #receive(raw: unknown): void {
    if (this.#ended) {
      return;
    }
    let frame: unknown;
    try {
      if (typeof raw !== 'string' || raw.length > 262144) {
        this.close();
        return;
      }
      frame = JSON.parse(raw);
    } catch {
      this.close();
      return;
    }
    if (!isRecord(frame)) {
      this.close();
      return;
    }
    if (!this.#ready) {
      if (
        frame.type !== 'hello' ||
        frame.version !== 3 ||
        Object.keys(frame).length !== 2
      ) {
        this.close();
        return;
      }
      this.#ready = true;
      clearTimeout(this.#handshakeTimer);
      this.#onReady();
      return;
    }
    if (frame.type === 'presentation') {
      if (
        Object.keys(frame).length !== 3 ||
        typeof frame.id !== 'number' ||
        !Number.isSafeInteger(frame.id) || frame.id <= 0 ||
        typeof frame.active !== 'boolean'
      ) {
        this.close();
        return;
      }
      try {
        this.#onEvent({ name: 'presentation', payload: { active: frame.active } });
      } catch {
        // The host may already have hidden this account and superseded the show.
        // Only the host knows whether a failed presentation is still current.
        this.report({ type: 'presented', id: frame.id, active: frame.active, ok: false });
        return;
      }
      this.report({ type: 'presented', id: frame.id, active: frame.active, ok: true });
      return;
    }
    if (frame.type === 'event') {
      const event = parseEvent(frame);
      if (event) {
        this.#onEvent(event);
      } else {
        this.close();
      }
      return;
    }
    if (frame.type === 'translation-wait') {
      if (Object.keys(frame).length !== 2 || typeof frame.id !== 'string') {
        this.close();
        return;
      }
      const pending = this.#requests.get(frame.id);
      if (pending?.method === 'translate') {
        // Only this translation is known to be waiting for Google. If Flyme
        // stops responding, the ordinary 60-second watchdog still expires.
        pending.timer.refresh();
      } else if (pending) {
        this.close();
      }
      return;
    }
    if (frame.type !== 'response' || typeof frame.id !== 'string') {
      this.close();
      return;
    }
    const pending = this.#requests.get(frame.id);
    if (!pending) {
      return; // A reply may arrive after this request timed out.
    }
    this.#requests.delete(frame.id);
    clearTimeout(pending.timer);
    if (Object.hasOwn(frame, 'result') && !Object.hasOwn(frame, 'error')) {
      pending.resolve(frame.result);
    } else {
      pending.reject(new Error('Flyme Signal bridge request failed'));
    }
  }

  #end(): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    clearTimeout(this.#handshakeTimer);
    for (const { reject, timer } of this.#requests.values()) {
      clearTimeout(timer);
      reject(new Error('Flyme Signal bridge disconnected'));
    }
    this.#requests.clear();
    this.#onDisconnect();
  }
}
