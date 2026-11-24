// SPDX-License-Identifier: AGPL-3.0-only

export function bypassOutgoingTranslation(
  text: string,
  from: string,
  to: string
): boolean {
  const value = text.trim();
  if (
    !/\p{L}/u.test(value) ||
    value
      .split(/\s+/u)
      .every(
        part =>
          /^https?:\/\/\S+$/i.test(part) ||
          /^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i.test(part)
      )
  ) {
    return true;
  }

  // This follows the explicitly configured Chinese -> English input policy;
  // it is not a language detector for auto or other source languages. Mixed
  // Han and non-Latin scripts continue through the translation preview.
  return (
    /^zh(?:-|$)/i.test(from) &&
    /^en(?:-|$)/i.test(to) &&
    /^\p{Script=Latin}+$/u.test(value.replace(/[^\p{L}]/gu, ''))
  );
}
