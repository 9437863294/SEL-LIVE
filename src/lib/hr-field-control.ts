/**
 * Field control for the HR forms: HR decides, per form and per field, whether a field is shown,
 * whether it must be filled in, what it is called and what its (i) says.
 *
 * Dependency-free, like `hr-policy.ts`: the forms, the settings screen and the service all read the
 * same rules from here, and `tests/hr-field-control.test.mjs` runs them without a bundler.
 *
 * Each form describes its fields once, in `src/lib/hr-fields/`. HR's choices are stored as
 * overrides in the HR settings document (`settings.fields[formKey][fieldKey]`), so a form nobody has
 * configured behaves exactly as shipped, and a field added to a form later starts from its default.
 *
 * Two rules keep a configuration from breaking a form:
 *  - A hidden field is never required. It keeps whatever default the form gives it.
 *  - A `locked` field is one the module cannot work without (it routes the approval, numbers the
 *    record or is checked by the service). HR may rename it and give it help, nothing else.
 */

export interface HrFieldDef<K extends string = string> {
  key: K;
  /** The label as shipped. */
  label: string;
  /** Whether the field is mandatory until HR says otherwise. */
  required?: boolean;
  /** Always shown and always required; HR may only rename it and add help. */
  locked?: boolean;
  /** A switch, a choice with a default or a read-only figure: it can be hidden or renamed, never "required". */
  noRequired?: boolean;
  /** The part of the form it sits in, for grouping the settings list. */
  group?: string;
  /** For HR on the settings screen: what the field feeds or why it is locked. */
  note?: string;
}

export interface HrFormDef<K extends string = string> {
  /** Storage key under `settings.fields`. Never rename a shipped one: it would drop HR's choices. */
  key: string;
  title: string;
  /** Where people meet the form, e.g. "Requirements › New requirement". */
  where: string;
  fields: ReadonlyArray<HrFieldDef<K>>;
}

/** Declares a form so its field keys are checked wherever the form reads them. */
export function defineHrForm<const K extends string>(form: HrFormDef<K>): HrFormDef<K> {
  return form;
}

export interface HrFieldSetting {
  visible: boolean;
  required: boolean;
  label: string;
  /** HR's own explanation, shown behind the field's (i). Blank when HR wrote none. */
  help: string;
  /** Echoed from the definition so a form can tell a locked field from a configurable one. */
  locked: boolean;
}

export type HrFieldOverride = Partial<Pick<HrFieldSetting, 'visible' | 'required' | 'label' | 'help'>>;

/** `settings.fields`: form key → field key → HR's override. */
export type HrFieldOverrides = Record<string, Record<string, HrFieldOverride>>;

/** One field, HR's override laid over the definition. */
export function resolveHrField(def: HrFieldDef | undefined, override: HrFieldOverride | undefined, key: string): HrFieldSetting {
  const label = (override?.label || '').trim() || def?.label || key;
  const help = (override?.help || '').trim();
  if (!def) return { visible: true, required: false, label, help, locked: false };
  if (def.locked) return { visible: true, required: true, label, help, locked: true };

  const visible = override?.visible ?? true;
  const wanted = def.noRequired ? false : (override?.required ?? Boolean(def.required));
  return { visible, required: visible && wanted, label, help, locked: false };
}

/** True when a form value counts as "not filled in". Zero is an answer; an empty list is not. */
export function isHrFieldEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'number') return Number.isNaN(value);
  if (typeof value === 'boolean') return false;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export interface HrFormFields<K extends string> {
  field: (key: K) => HrFieldSetting;
  /** Shorthand for `field(key).visible`. */
  shows: (key: K) => boolean;
  /**
   * The label of the first shown, required field whose value is empty, or null. Only the keys given
   * in `values` are checked, so a form can check one step at a time.
   */
  missing: (values: Partial<Record<K, unknown>>) => string | null;
}

/**
 * The accessor a form uses: every field of `form` as HR configured it. `relabel` rewords a label
 * after HR's own choice is applied — the CTC fields follow the CTC basis this way.
 */
export function hrFormFields<K extends string>(
  overrides: HrFieldOverrides | undefined | null,
  form: HrFormDef<K>,
  relabel?: (key: K, label: string) => string,
): HrFormFields<K> {
  const stored = (overrides || {})[form.key] || {};
  const byKey = new Map<string, HrFieldDef<K>>(form.fields.map(def => [def.key, def]));
  const cache = new Map<string, HrFieldSetting>();

  const field = (key: K): HrFieldSetting => {
    const hit = cache.get(key);
    if (hit) return hit;
    const resolved = resolveHrField(byKey.get(key), stored[key], key);
    const label = relabel ? relabel(key, resolved.label) : resolved.label;
    const setting = label === resolved.label ? resolved : { ...resolved, label };
    cache.set(key, setting);
    return setting;
  };

  const missing = (values: Partial<Record<K, unknown>>): string | null => {
    for (const def of form.fields) {
      if (!Object.prototype.hasOwnProperty.call(values, def.key)) continue;
      const setting = field(def.key);
      if (!setting.visible || !setting.required) continue;
      if (isHrFieldEmpty(values[def.key])) return setting.label;
    }
    return null;
  };

  return { field, shows: key => field(key).visible, missing };
}

/**
 * Whether HR has changed anything about a field, for the settings screen's "changed" marker and
 * its reset button. A stored override equal to the default is not a change.
 */
export function hrFieldChanged(def: HrFieldDef, override: HrFieldOverride | undefined): boolean {
  if (!override) return false;
  const base = resolveHrField(def, undefined, def.key);
  const now = resolveHrField(def, override, def.key);
  return base.visible !== now.visible || base.required !== now.required || base.label !== now.label || base.help !== now.help;
}

/**
 * Drops overrides that say nothing (equal to the default) and fields the form no longer has, so the
 * stored document stays a list of decisions rather than a copy of the defaults.
 */
export function compactHrFieldOverrides(forms: ReadonlyArray<HrFormDef>, overrides: HrFieldOverrides): HrFieldOverrides {
  const result: HrFieldOverrides = {};
  for (const form of forms) {
    const stored = overrides[form.key];
    if (!stored) continue;
    const kept: Record<string, HrFieldOverride> = {};
    for (const def of form.fields) {
      const override = stored[def.key];
      if (!override || !hrFieldChanged(def, override)) continue;
      const clean: HrFieldOverride = {};
      if (override.visible !== undefined) clean.visible = override.visible;
      if (override.required !== undefined) clean.required = override.required;
      if ((override.label || '').trim()) clean.label = override.label!.trim();
      if ((override.help || '').trim()) clean.help = override.help!.trim();
      kept[def.key] = clean;
    }
    if (Object.keys(kept).length > 0) result[form.key] = kept;
  }
  return result;
}
