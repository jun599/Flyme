'use strict';

// Product rules shared by the host and desktop UI. Platform identity, native
// editor readiness and IPC authorization stay at their existing boundaries.
(function (root) {
  function resolveTranslation(account, override = {}, style = {}) {
    const effective = { ...account, ...override, ...style };
    return {
      ...effective,
      incoming: account.incoming === true && effective.incoming === true,
      outgoing: account.outgoing === true && effective.outgoing === true,
      group: account.group === true && effective.group === true,
      prohibitChinese: account.prohibitChinese === true || effective.prohibitChinese === true
    };
  }

  function translationAccess(translation, kind) {
    const groupAllowed = !['group', 'channel'].includes(kind) || translation.group === true;
    return {
      groupAllowed,
      incoming: translation.incoming === true && groupAllowed,
      outgoing: translation.outgoing === true && groupAllowed,
      prohibitChinese: translation.prohibitChinese === true
    };
  }

  function messageAge(platform, message, boundary) {
    if (['whatsapp', 'whatsapp-pure'].includes(platform)) {
      if (message.star === true) return { old: false, unknown: false };
      if (message.star === false && Number.isFinite(message.timestamp) && message.timestamp > 0 && Number.isFinite(boundary)) {
        return { old: message.timestamp * 1000 < boundary, unknown: false };
      }
      return { old: message.isOld === true, unknown: true };
    }
    if (['telegram-k', 'telegram-z'].includes(platform)) {
      const known = Number.isSafeInteger(message.timestamp) && message.timestamp > 0 && Number.isFinite(boundary);
      return { old: !known || message.timestamp * 1000 < boundary, unknown: !known };
    }
    return { old: message.isOld === true, unknown: false };
  }

  // Cache display is allowed before history/manual rules, but never before the
  // account/conversation/group switches. A retry cannot override those switches.
  function incomingAction({ access, retry, cached, self, starred, pauseSelf, age, history }) {
    if (!access.incoming) return 'hidden';
    if (retry) return 'translate';
    if (cached) return 'cached';
    if (self && !starred && !access.outgoing && pauseSelf) return 'manual-self';
    if (!history && (age.old || age.unknown)) return 'manual-history';
    return 'translate';
  }

  const incomingPriority = (retry, age, newArrival) => retry ? 'manual' : newArrival === true && !age.old && !age.unknown ? 'new' : 'history';
  const nativeStagedPlatform = platform => ['whatsapp', 'whatsapp-pure', 'telegram-k', 'telegram-z'].includes(platform);
  function sendMode(platform, inputMode, confirmSend) {
    const auxiliary = inputMode === 'auxiliary';
    const stagedNative = !auxiliary && nativeStagedPlatform(platform);
    return { auxiliary, stagedNative, automatic: !auxiliary && !stagedNative && confirmSend === false };
  }
  const prohibitsChinese = (translation, text) => translation?.prohibitChinese === true && /\p{Script=Han}/u.test(text);
  const policy = Object.freeze({ resolveTranslation, translationAccess, messageAge, incomingAction, incomingPriority, nativeStagedPlatform, sendMode, prohibitsChinese });
  if (typeof module === 'object' && module.exports) module.exports = policy;
  else root.FlymeTranslationPolicy = policy;
})(globalThis);
