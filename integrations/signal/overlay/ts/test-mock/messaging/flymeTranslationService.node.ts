// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { TranslationRequest } from '../../flyme/SignalBridge.std.ts';

type ProviderInput = Readonly<{
  text: string;
  from: string;
  to: string;
  signal: AbortSignal;
}>;
type ProviderRequest = Readonly<{
  q: string;
  source: string;
  target: string;
  format: 'text';
}>;

type Session = {
  configuration: (conversationId: string) => unknown;
  request: (input: TranslationRequest) => Promise<unknown>;
  cancel: (requestId: string) => boolean;
  configure: () => number;
  deactivate: () => void;
  close: () => Promise<void>;
};

const configuration = {
  incoming: true,
  outgoing: true,
  group: false,
  prohibitChinese: true,
  from: 'auto',
  to: 'en',
  outgoingTo: 'de',
  fontColor: '#005FCC',
  fontSize: 16,
};

async function readProviderRequest(
  req: IncomingMessage
): Promise<ProviderRequest> {
  const chunks: Array<Buffer> = [];
  for await (const part of req) {
    chunks.push(Buffer.from(part));
  }
  const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  assert(raw && typeof raw === 'object');
  const request = raw as Partial<ProviderRequest>;
  assert.equal(typeof request.q, 'string');
  assert.equal(typeof request.source, 'string');
  assert.equal(typeof request.target, 'string');
  assert.equal(request.format, 'text');
  return request as ProviderRequest;
}

async function respond(
  req: IncomingMessage,
  res: ServerResponse,
  requests: Array<ProviderRequest>
): Promise<void> {
  if (req.method !== 'POST' || req.url !== '/translate') {
    res.writeHead(404).end();
    return;
  }
  const input = await readProviderRequest(req);
  requests.push(input);
  if (
    input.q === 'fail this translation' ||
    input.q === 'Incoming provider error fixture'
  ) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Fixture provider failure' }));
    return;
  }
  let translatedText: string;
  if (input.q === 'Bonjour du contact') {
    translatedText = 'Hello from the test contact';
  } else if (input.q === 'good morning' || input.q === 'Guten Morgen') {
    translatedText = 'Guten Morgen';
  } else {
    res.writeHead(400).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ translatedText }));
}

export async function startFlymeTranslationService(
  hostRoot: string,
  cacheDirectory: string,
  expectedConversation: () =>
    | { conversationId: string; conversationType: string }
    | undefined
) {
  const require = createRequire(join(hostRoot, 'package.json'));
  const { TranslationQueue } = require('./src/translation-queue.cjs') as {
    TranslationQueue: new () => object;
  };
  const { SignalTranslationSession } =
    require('./src/signal-translation.cjs') as {
      SignalTranslationSession: new (options: {
        accountId: string;
        cacheDirectory: string;
        queue: object;
        getTranslation: () => typeof configuration;
        getServiceIdentity: () => string;
        getSettings: () => { historyTranslation: boolean };
        isSelected: () => boolean;
        translate: (input: ProviderInput) => Promise<unknown>;
      }) => Session;
    };
  const { translate } = require('./src/core.cjs') as {
    translate: (
      config: { provider: 'libretranslate'; endpoint: string },
      input: ProviderInput
    ) => Promise<unknown>;
  };

  const requests: Array<ProviderRequest> = [];
  const server = createServer((req, res) => {
    void respond(req, res, requests).catch(() => res.writeHead(400).end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}`;
  const stopServer = () =>
    new Promise<void>((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()));
    });
  let selected = false;
  let session: Session;
  try {
    session = new SignalTranslationSession({
      accountId: 'flyme-test',
      cacheDirectory,
      queue: new TranslationQueue(),
      getTranslation: () => configuration,
      getServiceIdentity: () => endpoint,
      getSettings: () => ({ historyTranslation: true }),
      isSelected: () => selected,
      translate: input =>
        translate({ provider: 'libretranslate', endpoint }, input),
    });
  } catch (error) {
    await stopServer();
    throw error;
  }
  return {
    requests,
    setSelected(active: boolean) {
      selected = active;
      if (!active) session.deactivate();
    },
    configure: () => session.configure(),
    registration: {
      configuration: (conversationId: string) =>
        session.configuration(conversationId),
      configure: () => session.configure(),
      cancel: (requestId: string) => session.cancel(requestId),
      request: (input: TranslationRequest) => {
        if (input.direction === 'outgoing') {
          const current = expectedConversation();
          if (
            input.conversationId !== current?.conversationId ||
            input.conversationType !== current.conversationType
          ) {
            throw new Error('Signal 当前聊天已变化');
          }
        }
        return session.request(input);
      },
    },
    async close() {
      try {
        await session.close();
      } finally {
        await stopServer();
      }
    },
  };
}
