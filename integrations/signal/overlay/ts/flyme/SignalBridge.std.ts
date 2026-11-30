// SPDX-License-Identifier: AGPL-3.0-only

export const bridgeChannels = {
  view: "flyme:signal:view",
  update: "flyme:signal:update",
  configuration: "flyme:signal:configuration",
  translate: "flyme:signal:translate",
  cancel: "flyme:signal:cancel",
  report: "flyme:signal:report",
} as const;

export const maxTranslationLength = 12000;

export type BridgeView = Readonly<{
  phase: "standalone" | "connecting" | "ready" | "disconnected";
  active: boolean;
  revision: number;
  incomingGeneration: number;
  outgoingGeneration: number;
}>;

export const standaloneView: BridgeView = {
  phase: "standalone",
  active: false,
  revision: 0,
  incomingGeneration: 0,
  outgoingGeneration: 0,
};

export type ConversationType = "private" | "group";

export type Configuration = Readonly<{
  revision: number;
  translation: Readonly<{
    incoming: boolean;
    outgoing: boolean;
    group: boolean;
    prohibitChinese: boolean;
    from: string;
    to: string;
    outgoingTo: string;
    fontColor: string;
    fontSize: number;
  }>;
  historyTranslation: boolean;
}>;

type CommonRequest = Readonly<{
  revision: number;
  conversationId: string;
  conversationType: ConversationType;
  text: string;
}>;

export type Outgoing = CommonRequest & Readonly<{ direction: "outgoing" }>;
export type Incoming = CommonRequest &
  Readonly<{
    direction: "incoming";
    messageId: string;
    sentAt: number;
    isSelf: boolean;
    ephemeral?: true;
  }>;
export type TranslationRequest = Incoming | Outgoing;

export type TranslationResult =
  | Readonly<{ text: string; revision: number; cached: boolean }>
  | Readonly<{ skipped: true; reason: string; revision: number }>;

export type CurrentConversation =
  | Readonly<{
      conversationId: string;
      conversationTitle: string;
      conversationType: ConversationType;
    }>
  | Readonly<{
      conversationId: "";
      conversationTitle: "";
      conversationType: "unknown";
    }>;

export type ClientReport = Readonly<{
  linked: boolean;
  unread: number | null;
  context: CurrentConversation;
}>;

export function flymeMessage(locale: string, zh: string, en: string): string {
  return locale.startsWith("zh") ? zh : en;
}

export function requiresFlymeComposer(
  phase: BridgeView["phase"],
  body: string | undefined,
  authorized = false,
): boolean {
  return phase !== "standalone" && !authorized && Boolean(body?.trim());
}
