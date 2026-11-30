// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";
import type { PropsData } from "../components/conversation/Message.dom.tsx";
import { isFullBodyVisible } from "../components/conversation/MessageBodyReadMore.dom.tsx";
import { BodyRange, applyRangesToText } from "../types/BodyRange.std.ts";
import type { LocalizerType } from "../types/Util.std.ts";
import { isDownloaded } from "../util/Attachment.std.ts";
import { LongTimeout } from "../util/timeout.std.ts";
import { flymeMessage, maxTranslationLength } from "./SignalBridge.std.ts";
import {
  requestFlymeTranslation,
  useFlymeConfiguration,
  useFlymeView,
} from "./flymeBridge.preload.ts";

type IncomingData = Pick<
  PropsData,
  | "bodyRanges"
  | "conversationId"
  | "conversationType"
  | "deletedForEveryone"
  | "direction"
  | "displayLimit"
  | "expirationLength"
  | "expirationTimestamp"
  | "id"
  | "isMessageRequestAccepted"
  | "isSpoilerExpanded"
  | "isTapToView"
  | "status"
  | "text"
  | "textAttachment"
  | "timestamp"
>;

type Result = Readonly<{
  generation: number;
  revision: number;
  messageId: string;
  conversationId: string;
  source: string;
  isSelf: boolean;
  ephemeral: boolean;
}> &
  ({ kind: "translated"; text: string } | { kind: "failed" });

type BodyCommit = Readonly<{
  generation: number;
  conversationId: string;
  messageId: string;
  source: string;
  isSelf: boolean;
  startedAt: number;
}>;

const sentStatuses = new Set(["sent", "delivered", "read", "viewed"]);

function translationBackground(color: string): string {
  // The host validates six-digit RGB. Preserve the configured text color while
  // isolating it from Signal's configurable outgoing bubble background.
  const linear = (offset: number) => {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    linear(1) * 0.2126 + linear(3) * 0.7152 + linear(5) * 0.0722;
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05
    ? "#ffffff"
    : "#000000";
}

function hasHiddenSpoiler(message: IncomingData): boolean {
  let spoilerId = 0;
  // The native renderer numbers spoilers in order, starting at one.
  return (
    message.bodyRanges?.some((range) => {
      if (
        BodyRange.isFormatting(range) &&
        range.style === BodyRange.Style.SPOILER
      ) {
        spoilerId += 1;
        return message.isSpoilerExpanded?.[spoilerId] !== true;
      }
      return false;
    }) ?? false
  );
}

export function FlymeIncoming({
  message,
  i18n,
}: {
  message: IncomingData;
  i18n: LocalizerType;
}): JSX.Element | null {
  const view = useFlymeView();
  const { conversationId, id: messageId, timestamp: sentAt } = message;
  const config = useFlymeConfiguration(conversationId, view);
  const [result, setResult] = useState<Result>();
  const bodyCommit = useRef<BodyCommit | undefined>(undefined);
  const translationElement = useRef<HTMLSpanElement | null>(null);
  const isSelf = message.direction === "outgoing";
  const displayableDirection =
    message.direction === "incoming" ||
    (isSelf &&
      message.status !== undefined &&
      sentStatuses.has(message.status));
  const conversationType =
    message.conversationType === "group" ? "group" : "private";
  const disappearing = Boolean(message.expirationLength || message.expirationTimestamp);
  const ephemeral = disappearing && conversationType === "group";
  // An unread disappearing message can have a duration but no read deadline yet.
  const deadline = ephemeral ? message.expirationTimestamp : undefined;
  const [expiredDeadline, setExpiredDeadline] = useState<number>();
  const expired = deadline !== undefined &&
    (deadline === expiredDeadline || Date.now() >= deadline);
  useEffect(() => {
    if (!view.active || deadline === undefined || expired) return;
    const timer = new LongTimeout(() => setExpiredDeadline(deadline), Math.max(0, deadline - Date.now()));
    return () => timer.clear();
  }, [view.active, deadline, expired]);
  const translation = config?.translation;
  const enabled =
    displayableDirection &&
    !message.deletedForEveryone &&
    (!ephemeral || (view.active && !expired)) &&
    translation?.incoming === true &&
    (conversationType !== "group" || translation.group);
  const body = message.text ?? "";
  const limited =
    message.isTapToView ||
    (disappearing && !ephemeral) ||
    !message.isMessageRequestAccepted ||
    hasHiddenSpoiler(message) ||
    (message.textAttachment &&
      (message.textAttachment.pending ||
        !isDownloaded(message.textAttachment) ||
        message.textAttachment.wasTooBig)) ||
    !isFullBodyVisible(body, message.displayLimit);
  const text =
    enabled && !limited
      ? applyRangesToText(
          { body, bodyRanges: message.bodyRanges ?? [] },
          { replaceMentions: true, replaceSpoilers: false },
        ).body
      : "";
  const eligible =
    text.length <= maxTranslationLength && text.trim().length > 0;
  const generation = view.incomingGeneration;
  const revision = config?.revision;

  useEffect(() => {
    if (!eligible || revision === undefined) {
      return;
    }
    const controller = new AbortController();
    const identity = {
      generation,
      revision,
      conversationId,
      messageId,
      source: text,
      isSelf,
      ephemeral,
    };
    void requestFlymeTranslation(
      {
        direction: "incoming",
        conversationId,
        conversationType,
        messageId,
        isSelf,
        ...(ephemeral ? { ephemeral: true } : {}),
        revision,
        sentAt,
        text,
      },
      controller.signal,
    ).then(
      (response) => {
        if (
          !controller.signal.aborted &&
          !("skipped" in response) &&
          response.revision === revision
        ) {
          setResult({ ...identity, kind: "translated", text: response.text });
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setResult({ ...identity, kind: "failed" });
        }
      },
    );
    return () => {
      controller.abort();
      if (ephemeral) setResult(undefined);
    };
  }, [
    eligible,
    generation,
    revision,
    conversationId,
    conversationType,
    messageId,
    isSelf,
    ephemeral,
    sentAt,
    text,
  ]);

  const currentResult =
    result &&
    result.revision === revision &&
    result.generation === generation &&
    result.conversationId === conversationId &&
    result.messageId === messageId &&
    result.source === text &&
    result.ephemeral === ephemeral &&
    result.isSelf === isSelf
      ? result
      : undefined;
  const visibleBody =
    view.active &&
    displayableDirection &&
    !message.deletedForEveryone &&
    !expired &&
    !limited &&
    Boolean(body.trim());
  const locale = i18n.getLocale();
  useLayoutEffect(() => {
    const previous = bodyCommit.current;
    if (!visibleBody) {
      bodyCommit.current = undefined;
    } else if (
      !previous ||
      previous.generation !== generation ||
      previous.conversationId !== conversationId ||
      previous.messageId !== messageId ||
      previous.source !== body ||
      previous.isSelf !== isSelf
    ) {
      // A result already present on first visible commit is not a timed arrival.
      bodyCommit.current =
        currentResult?.kind === "translated"
          ? undefined
          : {
              generation,
              conversationId,
              messageId,
              source: body,
              isSelf,
              startedAt: performance.now(),
            };
    }
  }, [
    visibleBody,
    generation,
    conversationId,
    messageId,
    body,
    isSelf,
    currentResult,
  ]);
  useLayoutEffect(() => {
    const element = translationElement.current;
    if (!element) return;
    delete element.dataset.flymeTranslationMs;
    element.removeAttribute("title");
    const first = bodyCommit.current;
    if (!visibleBody || currentResult?.kind !== "translated" || !first) return;
    const elapsed = performance.now() - first.startedAt;
    if (!Number.isFinite(elapsed) || elapsed < 0) return;
    const milliseconds = Math.round(elapsed);
    element.dataset.flymeTranslationMs = String(milliseconds);
    element.title = flymeMessage(
      locale,
      `译文显示耗时 ${milliseconds} 毫秒`,
      `Translation displayed after ${milliseconds} ms`,
    );
  }, [visibleBody, currentResult, locale]);

  if (!enabled || !body.trim()) {
    return null;
  }
  if (limited || !eligible) {
    return (
      <span className="module-message__flyme-translation module-message__flyme-translation--notice">
        {flymeMessage(
          locale,
          "当前正文不支持自动翻译。",
          "Automatic translation is unavailable for this message body.",
        )}
      </span>
    );
  }
  if (!currentResult) {
    return null;
  }
  if (currentResult.kind === "failed") {
    return (
      <span
        className="module-message__flyme-translation module-message__flyme-translation--notice"
        data-testid="flyme-incoming-error"
      >
        {flymeMessage(locale, "翻译失败。", "Translation failed.")}
      </span>
    );
  }
  return (
    <span
      ref={translationElement}
      className={
        "module-message__flyme-translation" +
        (isSelf ? " module-message__flyme-translation--self" : "")
      }
      data-testid="flyme-incoming-translation"
      dir="auto"
      style={{
        fontSize: translation.fontSize,
        color: translation.fontColor,
        backgroundColor: isSelf
          ? translationBackground(translation.fontColor)
          : undefined,
      }}
    >
      {currentResult.text}
    </span>
  );
}
