// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { Proto, Server, type PrimaryDevice } from '@signalapp/mock-server';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { expect } from 'playwright/test';
import { Bootstrap } from '../bootstrap.node.ts';
import { startFlymeTranslationService } from './flymeTranslationService.node.ts';
import { typeIntoInput, waitForEnabledComposer } from '../helpers.node.ts';
import { SystemTraySetting } from '../../types/SystemTraySetting.std.ts';
import type {
  ClientReport,
  CurrentConversation,
} from '../../flyme/SignalBridge.std.ts';

const workspace = process.env.FLYME_SIGNAL_TEST_HOST_ROOT;
const run =
  workspace && process.platform === 'win32' ? describe : describe.skip;

function isProfileKeyUpdate(
  message: Awaited<ReturnType<PrimaryDevice['waitForMessage']>>
): boolean {
  const { dataMessage, body } = message;
  return (
    body === '' &&
    !dataMessage.attachments?.length &&
    dataMessage.flags === Proto.DataMessage.Flags.PROFILE_KEY_UPDATE &&
    dataMessage.profileKey?.length === 32
  );
}

type Registration = {
  token: string;
  bindProcess: (pid: number) => void;
  notify: (name: string, payload: unknown) => void;
  present: (active: boolean) => Promise<void>;
};
type Host = {
  start: () => Promise<string>;
  close: () => Promise<void>;
  register: (account: string, translation: object) => Registration;
  upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  wss: {
    handleUpgrade: (
      req: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      callback: (client: {
        prependOnceListener: (
          event: 'message',
          callback: (data: Buffer) => void
        ) => void;
        once: (event: 'close', callback: (code: number) => void) => void;
      }) => void
    ) => void;
  };
};

type NativePresenter = {
  attach: (id: string, child: { pid: number; handle: string }) => Promise<unknown>;
  bounds: (id: string, bounds: { x: number; y: number; width: number; height: number }) => Promise<unknown>;
  visible: (id: string, visible: boolean) => Promise<unknown>;
  focus: (id: string, options?: { pointerOnly: boolean }) => Promise<{ focused: boolean; reason?: string }>;
  focusState: () => Promise<{ id: string | null }>;
  detach: (id: string) => Promise<unknown>;
  close: () => Promise<void>;
};

run('Flyme translation in the actual Signal Desktop app', function () {
  this.timeout(180000);

  it('shows incoming text and sends one confirmed translation through the native composer', async () => {
    assert(workspace);
    const root = resolve(workspace);
    const emojiIndexPath = process.env.FLYME_SIGNAL_TEST_EMOJI_INDEX;
    assert(
      emojiIndexPath,
      'FLYME_SIGNAL_TEST_EMOJI_INDEX must point to the official English emoji index'
    );
    const emojiIndex = await readFile(emojiIndexPath);
    const declarations = JSON.parse(
      await readFile(
        join(__dirname, '../../../build/optional-resources.json'),
        'utf8'
      )
    ) as Record<string, { size: number; digest: string }>;
    const expectedEmoji = declarations['emoji-index-en.json'];
    assert(expectedEmoji);
    assert.equal(
      emojiIndex.length,
      expectedEmoji.size,
      'Official emoji index size'
    );
    assert.equal(
      createHash('sha512').update(emojiIndex).digest('base64'),
      expectedEmoji.digest,
      'Official emoji index digest'
    );
    const require = createRequire(join(root, 'package.json'));
    const windowHost = process.env.FLYME_SIGNAL_TEST_WINDOW_HOST;
    assert(windowHost, 'FLYME_SIGNAL_TEST_WINDOW_HOST must select the verified native helper');
    const { SignalWindowHost } = require('./src/signal-window.cjs') as {
      SignalWindowHost: new (options: { executable: string; parent: { pid: number; handle: string }; onFailure: (error: Error) => void }) => NativePresenter;
    };
    const { observeSignalFocus } = require('./tests/fixtures/signal-focus-relay.cjs') as {
      observeSignalFocus: (presenter: NativePresenter, registration: Registration, id: string) => { stop: () => Promise<void> };
    };
    const { SignalLocalBridge } = require('./src/signal-bridge.cjs') as {
      SignalLocalBridge: new (options: {
        onReady: () => void;
        onContext: (id: string, context: CurrentConversation) => void;
        onState: (id: string, state: Omit<ClientReport, 'context'>) => void;
        onPointerFocus: (accountId: string) => void;
      }) => Host;
    };
    const fixtureDir = await mkdtemp(
      join(root, 'output', 'signal-flyme-mock-')
    );
    const stages: Array<string> = [];
    const focusEvidence: Array<unknown> = [];
    const pointerFocusEvidence: Array<unknown> = [];
    let mockSelected = false;
    let mockPresented = false;
    let presentationRevision = 0;
    let pointerFocusTask = Promise.resolve();
    let sampleFocus: (() => Promise<{ renderer: { active: boolean } }>) | undefined;
    let nativeParent: ElectronApplication | undefined;
    let nativePresenter: NativePresenter | undefined;
    let focusRelay: { stop: () => Promise<void> } | undefined;
    let nativeFailure: Error | undefined;
    let parentIdentity: { pid: number; handle: string } | undefined;
    const mark = (stage: string) => {
      stages.push(stage);
      process.stdout.write(`[flyme-mock] ${stage}\n`);
    };
    let profileKeyUpdates = 0;
    const assertProfileKeyUpdate = (
      message: Awaited<ReturnType<PrimaryDevice['waitForMessage']>>
    ) => {
      assert(
        isProfileKeyUpdate(message),
        'The peer received chat content or a different control message'
      );
      profileKeyUpdates += 1;
    };
    const assertNoChatMessage = async (peer: PrimaryDevice) => {
      while (peer.getMessageQueueSize() > 0) {
        assertProfileKeyUpdate(await peer.waitForMessage());
      }
    };
    const dataDir = join(fixtureDir, 'profile');
    const cdn3Path = join(fixtureDir, 'cdn3');
    const server = new Server({
      cdn3Path,
      updates2Path: join(__dirname, '..', 'updates-data'),
    });
    let fromContext: CurrentConversation | undefined;
    let linked = false;
    const unreadStates: Array<number | null> = [];
    let registration: Registration;
    let translationService:
      | Awaited<ReturnType<typeof startFlymeTranslationService>>
      | undefined;
    let bridgeReady = false;
    const host = new SignalLocalBridge({
      onReady: () => {
        bridgeReady = true;
        mark('Flyme bridge acknowledged the Electron hello');
      },
      onContext: (_account, context) => {
        fromContext = context;
      },
      onState: (_account, state) => {
        if (!unreadStates.length || state.linked !== linked) {
          mark(`Flyme reported linked=${state.linked}`);
        }
        linked = state.linked;
        unreadStates.push(state.unread);
      },
      onPointerFocus: accountId => {
        if (accountId !== 'flyme-test' || !mockSelected || !mockPresented || !nativePresenter) return;
        const presenter = nativePresenter;
        const revision = presentationRevision;
        pointerFocusTask = pointerFocusTask.then(async () => {
          if (!mockSelected || !mockPresented || revision !== presentationRevision || presenter !== nativePresenter) return;
          const result = await presenter.focus(accountId, { pointerOnly: true });
          pointerFocusEvidence.push(result);
        }).catch(error => { nativeFailure = error; });
      },
    });
    let bootstrap: Bootstrap | undefined;
    let desktopApp: ElectronApplication | undefined;
    let diagnosticsPage: Page | undefined;
    let startedHidden = false;
    let serverListening = false;
    let passed = false;
    let ready = false;
    let expectedPid: number | undefined;
    let expectedHost: string | undefined;
    let upgradeAfterBinding: (() => void) | undefined;
    let deferredSocket: Duplex | undefined;
    const realUpgrade = host.upgrade.bind(host);
    host.upgrade = (req, socket, head) => {
      mark(
        `Electron WebSocket upgrade: tokenMatches=${req.headers.authorization === `Bearer ${registration.token}`}, ` +
          `hostMatches=${req.headers.host === expectedHost}, pathMatches=${req.url === '/signal'}, ` +
          `originPresent=${req.headers.origin !== undefined}, pidAlreadyBound=${ready}`
      );
      if (ready) {
        realUpgrade(req, socket, head);
      } else {
        deferredSocket = socket;
        upgradeAfterBinding = () => {
          deferredSocket = undefined;
          realUpgrade(req, socket, head);
        };
      }
    };
    const savedEnv = { ...process.env };
    try {
      await mkdir(dataDir);
      await mkdir(cdn3Path);
      const optionalResources = join(dataDir, 'optionalResources');
      await mkdir(optionalResources);
      await writeFile(
        join(optionalResources, 'emoji-index-en.json'),
        emojiIndex
      );
      await writeFile(
        join(dataDir, 'ephemeral.json'),
        JSON.stringify({
          'system-tray-setting': SystemTraySetting.MinimizeToSystemTray,
          localeOverride: 'en',
          window: { width: 1024, height: 768, maximized: true },
        })
      );
      await server.listen(0, '127.0.0.1');
      serverListening = true;
      const url = await host.start();
      expectedHost = new URL(url).host;
      const upgrade = host.wss.handleUpgrade.bind(host.wss);
      host.wss.handleUpgrade = (req, socket, head, accept) => {
        upgrade(req, socket, head, client => {
          mark('Flyme WebSocket upgrade accepted');
          client.prependOnceListener('message', data => {
            let value: Record<string, unknown>;
            try {
              value = JSON.parse(data.toString()) as Record<string, unknown>;
              if (!value || typeof value !== 'object') {
                mark('Electron first frame is not an object');
                return;
              }
            } catch {
              mark('Electron first frame is not JSON');
              return;
            }
            const handle = value.handle;
            const handleValid =
              typeof handle === 'string' &&
              /^[1-9][0-9]{0,19}$/.test(handle) &&
              BigInt(handle) <= 18446744073709551615n;
            const shapeValid =
              Object.keys(value).sort().join(',') ===
                'handle,pid,type,version' &&
              value.type === 'hello' &&
              value.version === 3;
            mark(
              `Electron first frame: shapeValid=${shapeValid}, pidMatches=${value.pid === expectedPid}, handleValid=${handleValid}`
            );
          });
          client.once('close', code =>
            mark(`Flyme WebSocket closed with code ${code}`)
          );
          accept(client);
        });
      };
      mark('Local Signal mock and Flyme bridge listening');
      const translation = await startFlymeTranslationService(
        root,
        fixtureDir,
        () => fromContext
      );
      translationService = translation;
      registration = host.register('flyme-test', translation.registration);
      Object.assign(process.env, {
        FLYME_SIGNAL_URL: url,
        FLYME_SIGNAL_TOKEN: registration.token,
        FLYME_SIGNAL_ACCOUNT_ID: 'flyme-test',
        FLYME_SIGNAL_DATA_DIR: dataDir,
        NODE_ENV: 'development',
      });
      bootstrap = new Bootstrap({
        server,
        contactCount: 1,
        linkedDevices: 0,
        async onElectronStarted(application) {
          desktopApp = application;
          const pid = await application.evaluate(() => process.pid);
          assert(Number.isSafeInteger(pid) && pid > 0);
          expectedPid = pid;
          registration.bindProcess(pid);
          mark(
            `Electron main PID matches Playwright process=${application.process().pid === pid}`
          );
          ready = true;
          upgradeAfterBinding?.();
          const page = await application.firstWindow();
          const browserWindow = await application.browserWindow(page);
          startedHidden = await browserWindow.evaluate(win => {
            return !win.isVisible();
          });
          const handle = await browserWindow.evaluate(win => {
            const bytes = win.getNativeWindowHandle();
            return (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString();
          });
          const parentEnv: Record<string, string> = { SIGNAL_WINDOW_FIXTURE_PROFILE: join(fixtureDir, 'parent-profile') };
          for (const [key, value] of Object.entries(process.env)) {
            if (value !== undefined && !key.startsWith('FLYME_SIGNAL_') && key !== 'ELECTRON_RUN_AS_NODE' && key !== 'SIGNAL_WINDOW_FIXTURE_PROFILE') parentEnv[key] = value;
          }
          nativeParent = await _electron.launch({
            executablePath: await application.evaluate(() => process.execPath),
            args: [join(root, 'tests/fixtures/signal-native-window.cjs')], env: parentEnv,
          });
          await nativeParent.firstWindow();
          parentIdentity = await nativeParent.evaluate(({ BrowserWindow }) => {
            const win = BrowserWindow.getAllWindows()[0]!;
            win.setContentSize(1000, 800);
            const bytes = win.getNativeWindowHandle();
            return { pid: process.pid, handle: (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString() };
          });
          nativePresenter = new SignalWindowHost({ executable: windowHost, parent: parentIdentity, onFailure: error => { nativeFailure = error; } });
          await nativePresenter.attach('flyme-test', { pid, handle });
          await nativePresenter.bounds('flyme-test', { x: 0, y: 0, width: 1000, height: 800 });
          await nativePresenter.visible('flyme-test', true);
          await expect.poll(() => bridgeReady).toBe(true);
          translation.setSelected(true);
          mockSelected = true;
          await registration.present(true);
          mockPresented = true;
          focusRelay = observeSignalFocus(nativePresenter, registration, 'flyme-test');
          mark('Managed window started for the native linking fixture');
        },
      });
      await bootstrap.init();
      mark('Linking a mock Signal device');
      const app = await bootstrap.link();
      mark('Mock device linked and contacts synchronized');
      assert.equal(startedHidden, true, 'Managed mode must start hidden');
      await expect
        .poll(() => bridgeReady, {
          message:
            'The actual Electron process should complete the Flyme handshake',
        })
        .toBe(true);
      const page = await app.getWindow();
      diagnosticsPage = page;
      const [friend] = bootstrap.contacts;
      assert(friend);
      await expect.poll(() => linked).toBe(true);
      assert(unreadStates.includes(null));
      const incomingTimestamp = Date.now();
      await friend.sendText(bootstrap.desktop, 'Bonjour du contact', {
        timestamp: incomingTimestamp,
      });
      await expect.poll(() => unreadStates.at(-1)).toBe(1);
      // The operator prepares the host foreground; only pointer intents may focus the child.
      assert(desktopApp);
      assert(nativeParent && nativePresenter && parentIdentity);
      const focusTitle = `Flyme Signal embedded mock ${basename(fixtureDir)}`;
      await nativeParent.evaluate(({ BrowserWindow }, title) => BrowserWindow.getAllWindows()[0]!.setTitle(title), focusTitle);
      sampleFocus = () => desktopApp!.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/background.html'))!;
        return { electronFocused: win.isFocused(), electronVisible: win.isVisible(),
          renderer: await win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: '({documentFocused: document.hasFocus(), active: window.SignalContext.activeWindowService.isActive(), visibility: document.visibilityState, hidden: document.hidden, width: innerWidth, height: innerHeight, messages: Array.from(document.querySelectorAll(".module-message__text")).map(element => { const r = element.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })})' }]) };
      });
      focusEvidence.push(await sampleFocus());
      mark(`FOREGROUND_READY title=${focusTitle} parentPid=${parentIdentity.pid} parentHandle=${parentIdentity.handle} childPid=${expectedPid}`);
      if (nativeFailure) throw nativeFailure;
      await page
        .locator(
          '#LeftPane .module-conversation-list__item--contact-or-conversation'
        )
        .first()
        .click();
      await expect(page.getByTestId('conversation-hero')).toBeVisible();
      await expect.poll(async () => {
        if (nativeFailure) throw nativeFailure;
        return (await nativePresenter!.focusState()).id;
      }, { timeout: 90000, message: 'A real click must route keyboard focus through the pointer intent' }).toBe('flyme-test');
      assert(pointerFocusEvidence.some(result => (result as { focused: boolean }).focused), 'Pointer intent should perform native focus');
      focusEvidence.push(await sampleFocus());
      await expect.poll(() => fromContext?.conversationType).toBe('private');
      const bubble = page
        .locator('.module-message__text')
        .filter({ hasText: 'Bonjour du contact' });
      // Opening the conversation header does not yet prove its message is
      // intersecting the viewport or that the native focus report arrived.
      await expect.poll(async () => (await sampleFocus!()).renderer.active).toBe(true);
      await expect(bubble).toBeInViewport();
      await expect.poll(() => unreadStates.at(-1)).toBe(0);
      await expect(bubble.getByTestId('flyme-incoming-translation')).toHaveText(
        'Hello from the test contact'
      );
      assert.deepEqual(
        translation.requests.find(
          request => request.q === 'Bonjour du contact'
        ),
        {
          q: 'Bonjour du contact',
          source: 'auto',
          target: 'en',
          format: 'text',
        }
      );
      assertProfileKeyUpdate(await friend.waitForMessage());
      await page.screenshot({
        path: join(fixtureDir, 'incoming-translation.png'),
      });
      mark('Incoming translation and unread state verified');

      await friend.sendText(
        bootstrap.desktop,
        'Incoming provider error fixture',
        {
          timestamp: Date.now(),
        }
      );
      const failedBubble = page.locator('.module-message__text').filter({
        hasText: 'Incoming provider error fixture',
      });
      await expect(failedBubble.getByTestId('flyme-incoming-error')).toHaveText(
        'Translation failed.'
      );

      const input = await waitForEnabledComposer(page);
      const status = page.getByTestId('flyme-outgoing-status');
      await typeIntoInput(input, 'fail this translation', '');
      await input.press('Enter');
      await expect(status).toHaveText(
        'Translation failed. Your draft is unchanged.'
      );
      await expect(input).toHaveText('fail this translation');
      await assertNoChatMessage(friend);

      await input.fill('good morning');
      await input.focus();
      await page.keyboard.down('Enter');
      await expect(status).toHaveText(
        'Translation ready. Send again to confirm.'
      );
      await expect(input).toHaveText('Guten Morgen');
      await page.keyboard.down('Enter');
      await expect(status).toHaveText(
        'Translation ready. Send again to confirm.'
      );
      await assertNoChatMessage(friend);
      await page.keyboard.up('Enter');
      await page.screenshot({
        path: join(fixtureDir, 'outgoing-confirmation.png'),
      });

      registration.notify('configuration', {
        revision: translation.configure(),
      });
      await expect(status).toHaveCount(0);
      await expect(input).toHaveText('Guten Morgen');
      await expect(bubble.getByTestId('flyme-incoming-translation')).toHaveText(
        'Hello from the test contact'
      );
      await input.press('Enter');
      await expect(status).toHaveText(
        'Translation ready. Send again to confirm.'
      );
      await assertNoChatMessage(friend);
      await input.press('Enter');
      let received = await friend.waitForMessage();
      while (isProfileKeyUpdate(received)) {
        profileKeyUpdates += 1;
        received = await friend.waitForMessage();
      }
      assert.equal(received.body, 'Guten Morgen');
      assert.deepEqual(
        translation.requests.filter(request => request.q === 'good morning'),
        [
          {
            q: 'good morning',
            source: 'en',
            target: 'de',
            format: 'text',
          },
        ]
      );
      assert.deepEqual(
        translation.requests.filter(request => request.q === 'Guten Morgen'),
        [
          {
            q: 'Guten Morgen',
            source: 'en',
            target: 'de',
            format: 'text',
          },
        ]
      );
      assert.deepEqual(
        translation.requests.filter(
          request => request.q === 'fail this translation'
        ),
        [
          {
            q: 'fail this translation',
            source: 'en',
            target: 'de',
            format: 'text',
          },
        ]
      );
      assert.equal(
        translation.requests.filter(
          request => request.q === 'Bonjour du contact'
        ).length,
        1,
        'Refresh after configuration should reuse the incoming translation cache'
      );
      await assertNoChatMessage(friend);
      mark('Second confirmation delivered only the translated body');

      await page
        .getByTestId(String(incomingTimestamp))
        .getByRole('button', { name: 'More actions' })
        .click();
      await page
        .getByRole('menuitem', { name: 'Forward', exact: true })
        .click();
      const forwardDialog = page.getByRole('dialog', { name: 'Forward To' });
      assert(fromContext?.conversationTitle);
      const contactTitle = fromContext.conversationTitle;
      await forwardDialog.getByText(contactTitle, { exact: true }).click();
      await expect(
        forwardDialog.getByRole('checkbox', { name: contactTitle })
      ).toBeChecked();
      await forwardDialog
        .getByRole('button', { name: 'Forward message' })
        .click();
      await forwardDialog.getByRole('button', { name: 'Continue' }).click();
      await expect(
        page.getByText('Copy the text to the chat composer to confirm sending.')
      ).toBeVisible();
      await expect(forwardDialog).toBeVisible();
      await assertNoChatMessage(friend);
      await page.screenshot({
        path: join(fixtureDir, 'forwarding-protection.png'),
      });
      await forwardDialog.getByRole('button', { name: 'Close' }).click();
      mark('Outgoing confirmation and forwarding protection verified');

      assert(desktopApp);
      const nativeWindow = await desktopApp.browserWindow(page);
      mockSelected = false;
      mockPresented = false;
      presentationRevision += 1;
      translation.setSelected(false);
      await registration.present(false);
      await nativeWindow.evaluate(win => win.hide());
      await desktopApp.evaluate(({ app: electronApp }) => {
        Reflect.apply(electronApp.emit, electronApp, ['activate']);
      });
      assert.equal(await nativeWindow.evaluate(win => win.isVisible()), false);

      // Like SignalClients.stop, stop polling before the peer closes its socket.
      await focusRelay?.stop();
      focusRelay = undefined;
      const signal = AbortSignal.timeout(15000);
      const [exitStatus] = await Promise.all([
        once(desktopApp.process(), 'exit', { signal }),
        // Bootstrap clears its tracked App on the Playwright close event.
        once(app, 'close', { signal }),
        nativeWindow.evaluate(win => win.close()),
      ]);
      assert.deepEqual(
        exitStatus,
        [0, null],
        'Closing should exit through native shutdown'
      );
      await assertNoChatMessage(friend);
      mark('Managed visibility and native shutdown verified');
      if (nativeFailure) throw nativeFailure;
      passed = true;
    } catch (error) {
      if (sampleFocus) {
        try { focusEvidence.push(await sampleFocus()); }
        catch { mark('Could not capture focus state at the failing assertion'); }
      }
      if (diagnosticsPage && !diagnosticsPage.isClosed()) {
        try {
          await diagnosticsPage.screenshot({
            path: join(fixtureDir, 'failure.png'),
            timeout: 3000,
          });
        } catch {
          mark('Could not capture the Signal window at the failing assertion');
        }
      }
      throw error;
    } finally {
      mockSelected = false;
      mockPresented = false;
      presentationRevision += 1;
      for (const key of [
        'FLYME_SIGNAL_URL',
        'FLYME_SIGNAL_TOKEN',
        'FLYME_SIGNAL_ACCOUNT_ID',
        'FLYME_SIGNAL_DATA_DIR',
        'NODE_ENV',
      ]) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
      try {
        try {
          try { await pointerFocusTask; await focusRelay?.stop(); }
          finally { await bootstrap?.teardown(); }
        } finally {
          try {
            try {
              if (nativePresenter) {
                try { await nativePresenter.detach('flyme-test'); }
                finally { await nativePresenter.close(); }
              }
            } finally { await nativeParent?.close(); }
          } finally {
            deferredSocket?.destroy();
            try {
              await host.close();
            } finally {
              await Promise.all([
                translationService?.close(),
                serverListening ? server.close() : Promise.resolve(),
              ]);
            }
          }
        }
        if (nativeFailure) throw nativeFailure;
      } catch (error) {
        passed = false;
        throw error;
      } finally {
        mark(`Signal mock evidence preserved at ${fixtureDir}`);
        await writeFile(
          join(fixtureDir, 'result.json'),
          JSON.stringify(
            {
              status: passed ? 'passed' : 'failed',
              stages,
              focusEvidence,
              pointerFocusEvidence,
              profileKeyUpdates,
              translationProvider: 'loopback-libretranslate',
              providerRequestCount: translationService?.requests.length ?? 0,
            },
            null,
            2
          )
        );
      }
    }
  });
});
