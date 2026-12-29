// Keys the general rules below would get wrong.
const LABELS: Record<string, string> = {
  abc: 'ABC',
  bmi: 'BMI',
  map: 'MAP',
  sbar: 'SBAR',
  mri: 'MRI',
  ppe: 'PPE',
  iv_drip_rate: 'IV drip rate',
  iv_flow_rate: 'IV flow rate',
  dosage_weight: 'Dosage by weight',
  intake_output: 'Intake and output',
  rn_scope: 'RN scope',
  lpn_scope: 'LPN scope',
  uap_scope: 'UAP scope',
  ct_with_contrast: 'CT with contrast',
  covid_19: 'COVID-19',
  c_diff_hand_hygiene: 'C. diff hand hygiene',
  hf_likely: 'HF likely',
  nclex_rules: 'NCLEX rules',
  non_therapeutic: 'Non-therapeutic',
  st_johns_wort: "St. John's wort",
  'NS_0.9': 'NS 0.9%',
  '0.45NS': '0.45% NS',
  'D5_0.45NS': 'D5 0.45% NS',
  '3_NaCl': '3% NaCl',
}

/** "critical_low" -> "Critical low", "infant_0-1" -> "Infant (0-1)". */
export function guideLabel(key: string): string {
  if (Object.prototype.hasOwnProperty.call(LABELS, key)) return LABELS[key]
  const words = key.replace(/_(\d+(?:-\d+|\+))$/, ' ($1)').replace(/_/g, ' ')
  // A first word with capitals of its own (aPTT, HbA1c) is already written right.
  return /^[a-z]+\b/.test(words) ? words[0].toUpperCase() + words.slice(1) : words
}
