// SPDX-License-Identifier: AGPL-3.0-only

// Shared with Signal's native composer paste warning. Only the local renderer
// compares the text with the account key.
export function includesRecoveryKey(
  text: string,
  accountEntropyPool: string | undefined
): boolean {
  if (!accountEntropyPool) return false;
  const normalized = text.toUpperCase().replace(/\s/g, '').replace(/#/g, 'O').replace(/=/g, '0');
  return normalized.includes(accountEntropyPool.toUpperCase());
}
