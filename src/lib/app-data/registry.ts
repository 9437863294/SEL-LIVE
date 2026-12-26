/** Every kind of record the App Assistant can look up. A new source file is added here. */

import type { DataSource } from './types.ts';
import { ASSET_SOURCES } from './sources/assets.ts';
import { BILLING_SOURCES } from './sources/billing.ts';
import { DUES_SOURCES } from './sources/dues.ts';
import { MONEY_SOURCES } from './sources/money.ts';
import { PEOPLE_SOURCES } from './sources/people.ts';
import { PROJECT_SOURCES } from './sources/projects.ts';

export const DATA_SOURCES: readonly DataSource[] = [...DUES_SOURCES, ...MONEY_SOURCES, ...BILLING_SOURCES, ...PROJECT_SOURCES, ...PEOPLE_SOURCES, ...ASSET_SOURCES];
