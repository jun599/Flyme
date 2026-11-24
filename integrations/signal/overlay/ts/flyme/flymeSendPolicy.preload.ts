// SPDX-License-Identifier: AGPL-3.0-only

import { ErrorWithToast } from '../types/ErrorWithToast.std.ts';
import { ToastType } from '../types/Toast.dom.tsx';
import { requiresFlymeComposer } from './SignalBridge.std.ts';
import type { BridgeView } from './SignalBridge.std.ts';

let readPhase: () => BridgeView['phase'] = () => 'standalone';

export function bindFlymeSendPolicy(getPhase: typeof readPhase): void {
  readPhase = getPhase;
}

export function isFlymeComposerBodyRequired(body: string | undefined): boolean {
  return requiresFlymeComposer(readPhase(), body);
}

export function assertFlymeComposerBody(
  body: string | undefined,
  authorized = false
): void {
  if (requiresFlymeComposer(readPhase(), body, authorized)) {
    throw new ErrorWithToast(
      'Managed Signal text requires the conversation composer',
      ToastType.FlymeComposerOnly
    );
  }
}
