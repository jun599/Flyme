// SPDX-License-Identifier: AGPL-3.0-only

import { isAbsolute } from 'node:path';

const keys = [
  'FLYME_SIGNAL_URL',
  'FLYME_SIGNAL_TOKEN',
  'FLYME_SIGNAL_ACCOUNT_ID',
  'FLYME_SIGNAL_DATA_DIR',
] as const;

export function consumeManagedLaunch(env: NodeJS.ProcessEnv) {
  const [url, token, accountId, dataDir] = keys.map(key => env[key]);
  if (keys.every(key => env[key] === undefined)) {
    return null;
  }
  for (const key of keys) {
    delete env[key];
  }
  const port = Number(
    /^ws:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/signal$/.exec(url ?? '')?.[1]
  );
  if (
    !url ||
    !(port > 0 && port <= 65535) ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !accountId ||
    accountId.length > 100 ||
    !accountId.trim() ||
    /[\x00-\x1f\x7f]/.test(accountId) ||
    !dataDir ||
    !isAbsolute(dataDir) ||
    dataDir.includes('\0')
  ) {
    throw new Error('Invalid Flyme Signal launch configuration');
  }
  return { url, token, dataDir };
}
