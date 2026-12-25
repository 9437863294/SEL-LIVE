import { RP_FORM_KEYS, RP_FORM_REGISTRY } from '@/lib/recurring-payments-field-registry';
import type { RPFieldControlDoc, RPFieldSetting } from '../use-field-control';

/**
 * A field-control document cut down to what differs from the forms' own defaults. The page used to
 * store every field of every form, so a default changed in the app later never reached an
 * organization that had once pressed Save. `useFieldControl` lays the document over the defaults, so
 * it reads both shapes.
 */
export function fieldOverrides(stored: RPFieldControlDoc): RPFieldControlDoc {
  const result: RPFieldControlDoc = {};
  for (const formKey of RP_FORM_KEYS) {
    const changed: Record<string, Partial<RPFieldSetting>> = {};
    for (const field of RP_FORM_REGISTRY[formKey].fields) {
      const setting = stored[formKey]?.[field.key];
      if (!setting) continue;
      const difference: Partial<RPFieldSetting> = {};
      const label = setting.label?.trim();
      if (label && label !== field.defaultLabel) difference.label = label;
      if (!field.locked) {
        if (setting.visible === false) difference.visible = false;
        if (setting.required !== undefined && setting.required !== field.defaultRequired) difference.required = setting.required;
      }
      if (Object.keys(difference).length) changed[field.key] = difference;
    }
    if (Object.keys(changed).length) result[formKey] = changed;
  }
  return result;
}
