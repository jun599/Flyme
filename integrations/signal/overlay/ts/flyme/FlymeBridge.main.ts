// SPDX-License-Identifier: AGPL-3.0-only

import { randomUUID } from "node:crypto";
import { app, ipcMain } from "electron";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { BridgeSocket } from "./BridgeSocket.node.ts";
import { managedLaunch } from "./managedMode.main.ts";
import {
  bridgeChannels,
  maxTranslationLength,
  standaloneView,
} from "./SignalBridge.std.ts";
import type { BridgeView, ClientReport } from "./SignalBridge.std.ts";

const conversationId = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const revision = z.number().int().positive();
const conversationType = z.enum(["private", "group"]);
const requestId = z.uuid();
const common = {
  requestId,
  revision,
  conversationId,
  conversationType,
  text: z.string().min(1).max(maxTranslationLength),
};
const request = z.discriminatedUnion("direction", [
  z.strictObject({ ...common, direction: z.literal("outgoing") }),
  z.strictObject({
    ...common,
    direction: z.literal("incoming"),
    messageId: conversationId,
    sentAt: z.number().int().positive(),
    isSelf: z.boolean(),
    ephemeral: z.literal(true).optional(),
  }),
]);
const configuration = z.strictObject({
  revision,
  translation: z.strictObject({
    incoming: z.boolean(),
    outgoing: z.boolean(),
    group: z.boolean(),
    prohibitChinese: z.boolean(),
    from: z.string(),
    to: z.string(),
    outgoingTo: z.string(),
    fontColor: z.string(),
    fontSize: z.number(),
  }),
  historyTranslation: z.boolean(),
});
const translationResult = z.union([
  z.strictObject({
    revision,
    text: z.string().min(1).max(100000),
    cached: z.boolean(),
  }),
  z.strictObject({ revision, skipped: z.literal(true), reason: z.string() }),
]);
const report = z.strictObject({
  linked: z.boolean(),
  unread: z.number().int().min(0).max(1000000000).nullable(),
  context: z.union([
    z.strictObject({
      conversationId,
      conversationTitle: z.string().max(1000),
      conversationType,
    }),
    z.strictObject({
      conversationId: z.literal(""),
      conversationTitle: z.literal(""),
      conversationType: z.literal("unknown"),
    }),
  ]),
});

function nativeHandle(window: BrowserWindow): string {
  const handle = window.getNativeWindowHandle();
  if (handle.length === 8) {
    return handle.readBigUInt64LE().toString();
  }
  if (handle.length === 4) {
    return handle.readUInt32LE().toString();
  }
  throw new Error("Invalid Flyme Signal window handle");
}

export function installFlymeBridge(
  window: BrowserWindow,
  trustedPage: string,
): (() => boolean) | undefined {
  const contents = window.webContents;
  let view: BridgeView = managedLaunch
    ? { ...standaloneView, phase: "connecting" }
    : standaloneView;
  let socket: BridgeSocket | undefined;
  let pendingReport: ClientReport | undefined;
  let lastReport: ClientReport | undefined;
  let disposed = false;
  let focused = false;
  let shuttingDown = false;

  function quitManagedClient(): void {
    if (disposed || shuttingDown) return;
    shuttingDown = true;
    app.quit();
  }

  function authorize(event: IpcMainInvokeEvent): void {
    if (
      disposed ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      event.senderFrame?.url !== trustedPage
    ) {
      throw new Error("Untrusted Flyme Signal window");
    }
  }

  function connectedSocket(): BridgeSocket {
    if (!socket || view.phase !== "ready") {
      throw new Error("Flyme Signal bridge is unavailable");
    }
    return socket;
  }

  function canPublish(): boolean {
    return (
      !disposed && !contents.isDestroyed() && contents.getURL() === trustedPage
    );
  }

  function publishFocus(): void {
    if (canPublish()) {
      contents.send("set-window-focus", focused);
    }
  }

  function setManagedFocus(next: boolean): void {
    if (focused !== next) {
      focused = next;
      publishFocus();
    }
  }

  function update(
    next: Partial<BridgeView>,
    incoming: boolean,
    outgoing: boolean,
  ): void {
    view = {
      ...view,
      ...next,
      incomingGeneration: view.incomingGeneration + Number(incoming),
      outgoingGeneration: view.outgoingGeneration + Number(outgoing),
    };
    if (canPublish()) {
      contents.send(bridgeChannels.update, view);
    }
  }

  function publishReport(): void {
    if (!socket || view.phase !== "ready" || !pendingReport) {
      return;
    }
    const { linked, unread, context } = pendingReport;
    if (
      !lastReport ||
      linked !== lastReport.linked ||
      unread !== lastReport.unread
    ) {
      socket.report({ type: "state", linked, unread });
    }
    const previousContext = lastReport?.context;
    if (
      !previousContext ||
      context.conversationId !== previousContext.conversationId ||
      context.conversationTitle !== previousContext.conversationTitle ||
      context.conversationType !== previousContext.conversationType
    ) {
      socket.report({ type: "context", ...context });
    }
    lastReport = pendingReport;
  }

  ipcMain.handle(bridgeChannels.view, (event) => {
    authorize(event);
    if (managedLaunch) {
      // The new document's ActiveWindowService already listens by this query.
      publishFocus();
    }
    return view;
  });
  ipcMain.handle(
    bridgeChannels.configuration,
    async (event, value: unknown) => {
      authorize(event);
      const id = conversationId.parse(value);
      const result = await connectedSocket().request(
        "configuration",
        randomUUID(),
        { conversationId: id },
      );
      return configuration.parse(result);
    },
  );
  ipcMain.handle(bridgeChannels.translate, async (event, value: unknown) => {
    authorize(event);
    const params = request.parse(value);
    if (params.direction === "outgoing" && !view.active) {
      throw new Error("Flyme Signal account is inactive");
    }
    const result = await connectedSocket().request(
      "translate",
      params.requestId,
      params,
    );
    return translationResult.parse(result);
  });
  ipcMain.handle(bridgeChannels.cancel, async (event, value: unknown) => {
    authorize(event);
    const id = requestId.parse(value);
    if (view.phase === "ready") {
      await connectedSocket().request("cancel", randomUUID(), {
        requestId: id,
      });
    }
  });
  ipcMain.handle(bridgeChannels.report, (event, value: unknown) => {
    authorize(event);
    if (managedLaunch) {
      pendingReport = report.parse(value);
      publishReport();
    }
  });

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    app.removeListener("will-quit", dispose);
    for (const channel of [
      bridgeChannels.view,
      bridgeChannels.configuration,
      bridgeChannels.translate,
      bridgeChannels.cancel,
      bridgeChannels.report,
    ]) {
      ipcMain.removeHandler(channel);
    }
    socket?.close();
  };
  app.once("will-quit", dispose);
  window.once("closed", dispose);
  contents.once("render-process-gone", () => socket?.close());

  if (managedLaunch) {
    // A click in an embedded Chromium view can focus its DOM editor while
    // Windows continues to deliver keystrokes to the host process.
    contents.on("before-mouse-event", (_event, mouse) => {
      if (
        mouse.type === "mouseDown" &&
        mouse.button === "left" &&
        view.phase === "ready" &&
        view.active &&
        canPublish()
      ) {
        socket?.report({ type: "pointer-focus" });
      }
    });
    socket = new BridgeSocket(
      managedLaunch.url,
      managedLaunch.token,
      nativeHandle(window),
      () => {
        update({ phase: "ready" }, true, true);
        publishReport();
      },
      (event) => {
        if (event.name === "shutdown") {
          quitManagedClient();
        } else if (event.name === "presentation") {
          // Native ShowWindow alone does not expose Chromium's compositor.
          // The host can hide the native container while this event is pending.
          if (event.payload.active) {
            window.showInactive();
          } else {
            window.hide();
          }
          if (window.isVisible() !== event.payload.active) {
            throw new Error("Signal native presentation was not applied");
          }
          if (!event.payload.active) {
            setManagedFocus(false);
          }
          if (event.payload.active !== view.active) {
            update({ active: event.payload.active }, false, true);
          }
        } else if (event.name === "focus") {
          setManagedFocus(view.active && event.payload.focused);
        } else if (event.payload.revision >= view.revision) {
          update({ revision: event.payload.revision }, true, true);
        }
      },
      () => {
        if (disposed) return;
        try {
          if (!window.isDestroyed()) window.hide();
          setManagedFocus(false);
          update({ phase: "disconnected", active: false }, true, true);
        } finally {
          quitManagedClient();
        }
      },
    );
    return () => focused;
  }
  return undefined;
}
