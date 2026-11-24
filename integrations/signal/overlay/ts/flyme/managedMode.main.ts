// SPDX-License-Identifier: AGPL-3.0-only

import { consumeManagedLaunch } from './managedLaunch.node.ts';

export const managedLaunch = consumeManagedLaunch(process.env);
