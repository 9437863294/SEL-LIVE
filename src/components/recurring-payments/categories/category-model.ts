/**
 * Payment categories: their shape, their order, and the checks before one is saved. Pure, so
 * `node --test` can check it.
 *
 * Masters, payments and approval rules store a category's *name*, never its id, so two categories
 * must not share a name, and renaming one leaves those records under the old name.
 */

export const DYNAMIC_FIELD_TYPES = ['Text', 'Number', 'Currency', 'Date', 'Dropdown', 'Checkbox', 'File upload', 'User selector', 'Vendor selector'] as const;
export type DynamicFieldType = (typeof DYNAMIC_FIELD_TYPES)[number];

export interface DynamicField {
  id: string;
  label: string;
  type: DynamicFieldType;
  required: boolean;
  /** The choices of a Dropdown. */
  options?: string[];
}

export const CATEGORY_FREQUENCIES = ['Weekly', 'Monthly', 'Bi-monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'Renewable', 'Custom'] as const;
export const CATEGORY_AMOUNT_TYPES = ['Fixed', 'Variable', 'Estimated'] as const;

export interface PaymentCategory {
  id: string;
  organizationId: string;
  name: string;
  code?: string;
  description?: string;
  icon?: string;
  defaultFrequency?: string;
  amountType?: string;
  billRequired?: boolean;
  approvalRequired?: boolean;
  paymentProofRequired?: boolean;
  active?: boolean;
  order?: number;
  dynamicFields?: DynamicField[];
}

/** What a new category starts with. */
export const NEW_CATEGORY: Partial<PaymentCategory> = {
  active: true,
  billRequired: true,
  approvalRequired: true,
  paymentProofRequired: true,
  amountType: 'Variable',
  defaultFrequency: 'Monthly',
  dynamicFields: [],
};

/** One name however it was typed. */
export const categoryNameKey = (name?: string) => (name || '').trim().replace(/\s+/g, ' ').toLowerCase();

export const isActiveCategory = (category: Pick<PaymentCategory, 'active'>) => category.active !== false;

/** Stored order first, then name, so two categories with one order number always show the same way. */
export function sortCategories<T extends Pick<PaymentCategory, 'name' | 'order'>>(categories: readonly T[]): T[] {
  return [...categories].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0) || (a.name || '').localeCompare(b.name || ''));
}

/**
 * The `order` writes that move one category a place up or down.
 *
 * Every category is renumbered by its position, not just the two that change places: swapping their
 * numbers did nothing when both had the same one. Only numbers that change are returned.
 */
export function moveCategory(categories: readonly PaymentCategory[], id: string, direction: -1 | 1): Array<{ id: string; order: number }> {
  const list = sortCategories(categories);
  const from = list.findIndex((category) => category.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= list.length) return [];
  [list[from], list[to]] = [list[to], list[from]];
  return list.map((category, index) => ({ id: category.id, order: index, was: category.order })).filter((row) => row.was !== row.order).map(({ id: rowId, order }) => ({ id: rowId, order }));
}

export const nextCategoryOrder = (categories: readonly Pick<PaymentCategory, 'order'>[]) =>
  categories.reduce((highest, category) => Math.max(highest, Number(category.order ?? 0)), -1) + 1;

/** The standard names the list does not have yet, inactive ones counting as present. */
export function missingStandardCategories(categories: readonly Pick<PaymentCategory, 'name'>[], standard: readonly string[]): string[] {
  const present = new Set(categories.map((category) => categoryNameKey(category.name)));
  return standard.filter((name) => !present.has(categoryNameKey(name)));
}

/** Why a category cannot be saved, or `null`. */
export function categoryProblem(draft: Partial<PaymentCategory>, others: readonly Pick<PaymentCategory, 'id' | 'name'>[]): string | null {
  const key = categoryNameKey(draft.name);
  if (!key) return 'Category name is required';
  // Two that already share a name can still be corrected otherwise; only a new name is refused.
  const isNewName = key !== categoryNameKey(others.find((category) => category.id === draft.id)?.name);
  const twin = isNewName && others.find((category) => category.id !== draft.id && categoryNameKey(category.name) === key);
  if (twin) return `There is already a category called “${twin.name}”`;
  const labels = new Set<string>();
  for (const field of draft.dynamicFields ?? []) {
    const label = categoryNameKey(field.label);
    if (!label) return 'Every extra field needs a label';
    if (labels.has(label)) return `Two extra fields are called “${field.label.trim()}”`;
    labels.add(label);
    if (field.type === 'Dropdown' && cleanOptions(field.options).length < 2) return `Enter at least two choices for “${field.label.trim()}”`;
  }
  return null;
}

/** Choices without blanks and repeats. */
export const cleanOptions = (options?: readonly string[]) => [...new Set((options ?? []).map((option) => option.trim()).filter(Boolean))];

/** The extra fields as they are stored. Only a Dropdown keeps choices; Firestore refuses `undefined`. */
export const storedFields = (fields?: readonly DynamicField[]): DynamicField[] =>
  (fields ?? []).map((field) => ({
    id: field.id,
    label: field.label.trim(),
    type: field.type,
    required: field.required === true,
    ...(field.type === 'Dropdown' ? { options: cleanOptions(field.options) } : {}),
  }));

/** One extra field moved a place up or down. */
export function moveField(fields: readonly DynamicField[], id: string, direction: -1 | 1): DynamicField[] {
  const list = [...fields];
  const from = list.findIndex((field) => field.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= list.length) return list;
  [list[from], list[to]] = [list[to], list[from]];
  return list;
}
