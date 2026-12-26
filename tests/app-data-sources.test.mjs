// Every source together: no two share an id, and each keeps the common rules.
import { DATA_SOURCES } from '../src/lib/app-data/registry.ts';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(DATA_SOURCES);
