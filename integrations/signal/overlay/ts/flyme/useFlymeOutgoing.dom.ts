// SPDX-License-Identifier: AGPL-3.0-only

import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { InputApi } from '../components/CompositionInput.dom.tsx';
import type { DraftBodyRanges } from '../types/BodyRange.std.ts';
import { MAX_PLAINTEXT_BODY_ATTACHMENT_BYTE_LENGTH } from '../util/longAttachment.std.ts';
import { OutgoingConfirmation } from './OutgoingConfirmation.std.ts';
import { bypassOutgoingTranslation } from './OutgoingTextPolicy.std.ts';
import { flymeMessage, maxTranslationLength } from './SignalBridge.std.ts';
import type {
  BridgeView,
  Configuration,
  ConversationType,
  TranslationRequest,
  TranslationResult,
} from './SignalBridge.std.ts';

export type FlymeComposer = Readonly<{
  view: BridgeView;
  config: Configuration | null;
  conversationType: ConversationType;
  isCurrent: () => boolean;
  translate: (
    input: TranslationRequest,
    signal: AbortSignal
  ) => Promise<TranslationResult>;
}>;

type Status =
  | 'pending'
  | 'ready'
  | 'failed'
  | 'unavailable'
  | 'group'
  | 'complex'
  | 'formatting'
  | 'tooLong'
  | 'recovery'
  | 'han';
const labels: Record<Status, readonly [string, string]> = {
  pending: ['正在翻译草稿…', 'Translating draft…'],
  ready: [
    '译文已填入。请再次发送以确认。',
    'Translation ready. Send again to confirm.',
  ],
  failed: [
    '翻译失败，草稿已保留。',
    'Translation failed. Your draft is unchanged.',
  ],
  unavailable: [
    '发送已暂停，Flyme 翻译不可用或当前账号未选中。',
    'Sending paused. Flyme translation is unavailable or this account is inactive.',
  ],
  group: [
    '发送已暂停，当前会话未开启群组翻译。',
    'Sending paused because group translation is off for this conversation.',
  ],
  complex: [
    '附件说明或编辑已发送消息暂不支持自动翻译。可关闭发送翻译继续。',
    'Automatic translation does not support attachment captions or edits to sent messages. Turn off outgoing translation to continue.',
  ],
  formatting: [
    '暂不支持翻译带格式或提及的草稿。可去掉格式或关闭发送翻译。',
    'Translation does not support formatting or mentions. Remove them or turn off outgoing translation.',
  ],
  tooLong: [
    '草稿超过自动翻译长度上限。',
    'The draft is too long for automatic translation.',
  ],
  recovery: [
    '包含 Signal 恢复密钥的草稿不会提交给翻译服务。',
    'Drafts containing a Signal recovery key are excluded from translation.',
  ],
  han: [
    '当前配置禁止发送含汉字的文字。',
    'Your configuration prevents sending text containing Chinese characters.',
  ],
};

export function useFlymeOutgoing(
  client: FlymeComposer | undefined,
  conversationId: string,
  scope: object,
  input: RefObject<InputApi | null>,
  includesRecoveryKey: (text: string) => boolean,
  locale: string
) {
  const [gate] = useState(() => new OutgoingConfirmation());
  const [status, setStatus] = useState<{ scope: object; value: Status }>();
  const currentScope = useRef(scope);
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => gate.invalidate();
  }, [gate, scope]);
  const setting = client?.config?.translation;
  const translationEnabled =
    setting?.outgoing === true &&
    (client?.conversationType !== 'group' || setting.group);

  function show(value: Status): void {
    setStatus({ scope, value });
  }

  function clearDraftConfirmation(): void {
    if (client) {
      gate.invalidate();
      setStatus(undefined);
    }
  }

  function allowSubmit(
    text: string,
    ranges: DraftBodyRanges,
    plainMessage: boolean
  ): boolean {
    if (!client || client.view.phase === 'standalone' || !text.trim()) {
      return true;
    }
    const { config, view, conversationType, isCurrent } = client;
    if (!config || !view.active || view.phase !== 'ready' || !isCurrent()) {
      show('unavailable');
      return false;
    }
    const prohibitHan = config.translation.prohibitChinese;
    if (
      config.translation.outgoing &&
      conversationType === 'group' &&
      !config.translation.group
    ) {
      show('group');
      return false;
    }
    if (!translationEnabled) {
      if (prohibitHan && /\p{Script=Han}/u.test(text)) {
        show('han');
        return false;
      }
      return true;
    }
    if (!plainMessage) {
      show('complex');
      return false;
    }
    if (ranges.length) {
      show('formatting');
      return false;
    }
    if (includesRecoveryKey(text)) {
      show('recovery');
      return false;
    }
    if (
      bypassOutgoingTranslation(
        text,
        config.translation.to,
        config.translation.outgoingTo
      )
    ) {
      gate.invalidate();
      if (prohibitHan && /\p{Script=Han}/u.test(text)) {
        show('han');
        return false;
      }
      setStatus(undefined);
      return true;
    }
    const editor = input.current;
    if (!editor) {
      show('unavailable');
      return false;
    }
    const { version, identity } = editor.getDraftSnapshot();
    const decision = gate.submit({ scope, editor: identity, version, text });
    if (decision.kind === 'confirmed') {
      if (prohibitHan && /\p{Script=Han}/u.test(text)) {
        show('han');
        return false;
      }
      setStatus(undefined);
      return true;
    }
    if (decision.kind === 'pending') {
      return false;
    }
    if (text.length > maxTranslationLength) {
      gate.fail(decision);
      show('tooLong');
      return false;
    }
    show('pending');
    void client
      .translate(
        {
          direction: 'outgoing',
          conversationId,
          conversationType,
          revision: config.revision,
          text,
        },
        decision.controller.signal
      )
      .then(result => {
        const current = input.current?.getDraftSnapshot();
        if (
          currentScope.current !== scope ||
          current?.identity !== identity ||
          !isCurrent()
        ) {
          gate.fail(decision);
          return;
        }
        if (
          'skipped' in result ||
          result.revision !== config.revision ||
          !result.text.trim() ||
          new TextEncoder().encode(result.text).length >
            MAX_PLAINTEXT_BODY_ATTACHMENT_BYTE_LENGTH
        ) {
          if (gate.fail(decision)) show('failed');
          return;
        }
        const translated = result.text;
        if (prohibitHan && /\p{Script=Han}/u.test(translated)) {
          if (gate.fail(decision)) show('han');
          return;
        }
        if (
          gate.complete(
            decision,
            {
              scope,
              editor: identity,
              version: current.version,
              text: current.text,
            },
            () => {
              editor.setContents(translated, undefined, true);
              const filled = editor.getDraftSnapshot();
              return {
                scope,
                editor: filled.identity,
                version: filled.version,
                text: filled.text,
              };
            }
          )
        ) {
          show('ready');
        }
      })
      .catch(() => {
        if (gate.fail(decision)) show('failed');
      });
    return false;
  }

  return {
    allowSubmit,
    clearDraftConfirmation,
    blockRepeat: translationEnabled,
    message:
      status?.scope === scope
        ? flymeMessage(locale, ...labels[status.value])
        : null,
  };
}
