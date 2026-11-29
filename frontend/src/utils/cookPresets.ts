import type { SafetyStandard } from '../types';

export interface CookPreset {
  key: string;
  label: string;
  /** Desired final temperature after resting (°F) */
  target: number;
  /** Typical rise while resting (°F); pull temp = target - carryover */
  carryover: number;
  /** FSIS lethality standard applied to the core (null = not tracked) */
  safety: SafetyStandard | null;
  hint?: string;
}

// With a food-safety standard, a probe is only "ready" once the required Salmonella
// reduction is also reached, so lower (juicier) targets work as long as the core is
// held hot long enough. Poultry carryover defaults to 0.
export const COOK_PRESETS: CookPreset[] = [
  {
    key: 'steak_rare', label: 'Steak · rare', target: 125, carryover: 5, safety: null,
    hint: 'Intact steak: contamination is on the surface, so searing is what makes it safe. The core never reaches a lethal temperature at rare.',
  },
  {
    key: 'steak_medium_rare', label: 'Steak · medium-rare', target: 135, carryover: 5, safety: null,
    hint: 'Intact steak: contamination is on the surface, so core pasteurization is optional. Turn on the meat standard to track it.',
  },
  { key: 'steak_medium', label: 'Steak · medium', target: 145, carryover: 5, safety: null },
  { key: 'beef_roast', label: 'Beef roast · medium-rare', target: 135, carryover: 8, safety: 'meat', hint: 'At 135°F the core needs a long hold (36 min) for 6.5-log; it can include the rest.' },
  { key: 'brisket', label: 'Brisket', target: 203, carryover: 0, safety: 'meat', hint: 'Done when probe-tender; expect a stall around 150–170°F.' },
  { key: 'pork_shoulder', label: 'Pork shoulder · pulled', target: 203, carryover: 0, safety: 'meat', hint: 'Expect a stall around 150–170°F.' },
  { key: 'pork_chop', label: 'Pork chop / loin / tenderloin', target: 145, carryover: 5, safety: 'meat' },
  { key: 'lamb', label: 'Lamb · medium-rare', target: 135, carryover: 5, safety: null, hint: 'Intact cut: contamination is on the surface, so core pasteurization is optional.' },
  {
    key: 'ground_beef', label: 'Burger / ground beef', target: 155, carryover: 0, safety: 'meat',
    hint: 'Grinding spreads bacteria throughout, so the core must be pasteurized.',
  },
  {
    key: 'ground_pork', label: 'Sausage / ground pork', target: 155, carryover: 0, safety: 'meat',
    hint: 'Grinding spreads bacteria throughout, so the core must be pasteurized.',
  },
  {
    key: 'chicken_breast', label: 'Chicken breast', target: 155, carryover: 0, safety: 'chicken',
    hint: 'Safe below 165°F once held long enough. The 7-log reduction is tracked for you.',
  },
  { key: 'chicken_thigh', label: 'Chicken thigh / leg', target: 175, carryover: 0, safety: 'chicken' },
  { key: 'ground_chicken', label: 'Ground chicken', target: 165, carryover: 0, safety: 'chicken' },
  {
    key: 'turkey_breast', label: 'Turkey breast', target: 155, carryover: 0, safety: 'turkey',
    hint: 'Safe below 165°F once held long enough. The 7-log reduction is tracked for you.',
  },
  { key: 'turkey_thigh', label: 'Turkey thigh / leg', target: 175, carryover: 0, safety: 'turkey' },
  { key: 'ground_turkey', label: 'Ground turkey', target: 165, carryover: 0, safety: 'turkey' },
  { key: 'salmon', label: 'Salmon', target: 125, carryover: 3, safety: null },
  { key: 'custom', label: 'Custom', target: 145, carryover: 0, safety: null },
];

export const presetByKey = (key: string | null | undefined): CookPreset | undefined =>
  COOK_PRESETS.find((p) => p.key === key);

export const proteinLabel = (key: string | null | undefined): string =>
  key && key !== 'custom' ? presetByKey(key)?.label ?? key : 'Custom';

export interface CookTemplate {
  key: string;
  label: string;
  /** one entry per suggested probe: where it goes and which preset it uses */
  slots: { label: string; preset: string }[];
}

// Starting points for a new cook; every field stays editable
export const COOK_TEMPLATES: CookTemplate[] = [
  { key: 'steak', label: 'Steak', slots: [{ label: '', preset: 'steak_medium_rare' }] },
  {
    key: 'turkey',
    label: 'Turkey',
    slots: [
      { label: 'Breast', preset: 'turkey_breast' },
      { label: 'Thigh', preset: 'turkey_thigh' },
    ],
  },
  {
    key: 'whole_chicken',
    label: 'Whole chicken',
    slots: [
      { label: 'Breast', preset: 'chicken_breast' },
      { label: 'Thigh', preset: 'chicken_thigh' },
    ],
  },
  {
    key: 'pork_roast',
    label: 'Pork roast',
    slots: [
      { label: 'Centre', preset: 'pork_chop' },
      { label: 'End', preset: 'pork_chop' },
    ],
  },
  {
    key: 'brisket',
    label: 'Brisket',
    slots: [
      { label: 'Flat', preset: 'brisket' },
      { label: 'Point', preset: 'brisket' },
    ],
  },
  { key: 'burgers', label: 'Burgers', slots: [{ label: '', preset: 'ground_beef' }] },
  { key: 'pork_shoulder', label: 'Pork shoulder', slots: [{ label: '', preset: 'pork_shoulder' }] },
  { key: 'beef_roast', label: 'Beef roast', slots: [{ label: '', preset: 'beef_roast' }] },
  { key: 'custom', label: 'Custom', slots: [{ label: '', preset: 'custom' }] },
];

export const SAFETY_OPTIONS: { value: SafetyStandard | ''; label: string }[] = [
  { value: '', label: 'Not tracked' },
  { value: 'meat', label: 'Meat: 6.5-log Salmonella' },
  { value: 'chicken', label: 'Chicken: 7-log Salmonella' },
  { value: 'turkey', label: 'Turkey: 7-log Salmonella' },
];
