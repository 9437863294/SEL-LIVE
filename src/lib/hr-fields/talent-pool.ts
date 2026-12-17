import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/talent-pool.tsx`. The dialog's candidate search box only narrows
 * the candidate list, so it is not a field.
 *
 * Locked: the candidate (the entry is about them) and the category, which `addToTalentPool` refuses
 * to save without.
 */
export const TALENT_POOL_ADD_FORM = defineHrForm({
  key: 'talentPoolAdd',
  title: 'Add to the talent pool',
  where: 'Talent Pool › Add to pool',
  fields: [
    { key: 'candidateId', label: 'Candidate', locked: true, note: 'The person being kept; their designation, skills and experience are copied from the profile.' },
    { key: 'category', label: 'Category', locked: true, note: 'Every pool entry sits in a category (Settings › Masters).' },
    { key: 'reason', label: 'Why they are worth keeping', note: 'Shown as “Why in the pool” on the list.' },
  ],
});

export type TalentPoolAddFieldKey = (typeof TALENT_POOL_ADD_FORM.fields)[number]['key'];

/** The forms of `src/components/hr/talent-pool.tsx`. */
export const TALENT_POOL_FORMS: HrFormDef[] = [TALENT_POOL_ADD_FORM];
