import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromDir } from 'misaki-js'
import { normalize } from '../src/normalize.mjs'

const CASES = [
  ['Give 2.5 mg now.', 'Give 2.5 milligrams now.'],
  ['Give 1 mg, then 0.5mg.', 'Give 1 milligram, then 0.5 milligrams.'],
  ['A 500-mL bag', 'A 500 milliliter bag'],
  ['Infuse at 125 mL/hr.', 'Infuse at 125 milliliters per hour.'],
  ['dopamine 5 mcg/kg/min', 'dopamine 5 micrograms per kilogram per minute'],
  ['Glucose 250 mg/dL', 'Glucose 250 milligrams per deciliter'],
  ['reported in mEq/L', 'reported in milliequivalents per liter'],
  ['Weigh 70 kg (154 lb).', 'Weigh 70 kilograms (154 pounds).'],
  ['Platelets 150,000/mm3', 'Platelets 150,000 per cubic millimeter'],
  ['2 L of oxygen, 4 h later, 20 gtts/min', '2 liters of oxygen, 4 hours later, 20 drops per minute'],
  ['The L4 vertebra', 'The L4 vertebra'],
  ['BP is 90/60.', 'BP is 90 over 60.'],
  ['Pressure of 150/95 mmHg', 'Pressure of 150 over 95 millimeters of mercury'],
  ['Mix 70/30 insulin', 'Mix 70/30 insulin'],
  ['SpO2 is 88%', 'S P O 2 is 88%'],
  ['PaCO2 and PaO2 with HCO3- and CO2 on O2', 'PACO 2 and PAO 2 with bicarbonate and C O 2 on oxygen'],
  ['HbA1c 7%', 'hemoglobin A-1-C 7%'],
  ['K+ 3.1, Na+ 140, Ca2+ 9', 'potassium 3.1, sodium 140, calcium 9'],
  ['52 beats/min or 110 bpm', '52 beats per minute or 110 beats per minute'],
  ['38.5°C is 101.3 °F', '38.5 degrees Celsius is 101.3 degrees Fahrenheit'],
  ['q4h, q 4-6 hr, q.8.h.', 'every 4 hours, every 4 to 6 hours, every 8 hours.'],
  ['PO BID, TID, QID', 'P O B I D, T I D, Q I D'],
  ['IV, IM and PRN after NPO', 'IV, IM and PRN after NPO'],
  ['HR > 100, RR ≤12, age ≥ 65, Na <135', 'HR greater than 100, RR less than or equal to 12, age greater than or equal to 65, sodium less than 135'],
  ['normal 3.5-5.0 or 135–145', 'normal 3.5 to 5.0 or 135 to 145'],
  ['COVID-19 and vitamin B12', 'COVID-19 and vitamin B12'],
  ['x 3 days', 'times 3 days'],
  ['amoxicillin-clavulanate and sacubitril/valsartan', 'amoxicillin clavulanate and sacubitril valsartan'],
  ['Option A. Call the provider.', 'Option A. Call the provider.'],
  ['amoxicillin 250 mg/5 mL', 'amoxicillin 250 milligrams per 5 milliliters'],
  ['25,000 units/250 mL', '25,000 units per 250 milliliters'],
  ['45 mL/min/1.73 m2', '45 milliliters per minute per 1.73 square meters'],
  ['500 mg / 250 mg × 5 mL = 10 mL', '500 milligrams divided by 250 milligrams times 5 milliliters equals 10 milliliters'],
  ['The anion gap is 140 - 104 - 24 = 12.', 'The anion gap is 140 minus 104 minus 24 equals 12.'],
  ['140 - 104 - 24', '140 minus 104 minus 24'],
  ['Net: 2000 - 500 = 1500 mL.', 'Net: 2000 minus 500 equals 1500 milliliters.'],
  ['2000-500=1500', '2000 minus 500 equals 1500'],
  ['Intake 2,000 mL - output 500 mL = 1,500 mL', 'Intake 2,000 milliliters minus output 500 milliliters equals 1,500 milliliters'],
  ['7 − 3', '7 minus 3'],
  ['[(140 - age) × weight] / (72 × SCr)', '((140 minus age) times weight) divided by (72 times serum creatinine)'],
  ['Gap = Na − (Cl + HCO₃⁻) = 12 (normal 8 - 12).', 'Gap equals sodium minus (chloride + bicarbonate) equals 12 (normal 8 to 12).'],
  ['LMP - 3 months + 7 days = due date', 'LMP minus 3 months + 7 days equals due date'],
  ['Give 2 - 4 mg. Then 5 = 5.', 'Give 2 to 4 milligrams. Then 5 equals 5.'],
  ['151-200 mg/dL = 2 units; 151 - 200 = 2 units', '151 to 200 milligrams per deciliter equals 2 units; 151 to 200 equals 2 units'],
  ['10 mg–20 mg every 4–6 hours', '10 milligrams to 20 milligrams every 4 to 6 hours'],
  ['(desired ÷ have) * 5', '(desired divided by have) times 5'],
  ['Give 1½ tablets (¼ strength), ½ mg or ¾ cup.', 'Give 1 and a half tablets (one quarter strength), one half milligram or three quarters cup.'],
  ['D5 ½ NS with 20 mEq KCl/L', 'D5 one half NS with 20 milliequivalents potassium chloride per liter'],
  ['• Sit up\n• Call • Recheck', 'Sit up\nCall. Recheck'],
  ['Signs – sweating - and more', 'Signs — sweating — and more'],
  ['polydipsia / polyphagia', 'polydipsia, polyphagia'],
  ['SpO₂, CO₂, PaCO₂', 'S P O 2, C O 2, PACO 2'],
  ['HCO₃⁻, Na⁺, K⁺, Ca²⁺, PO₄³⁻', 'bicarbonate, sodium, potassium, calcium, phosphate'],
  ['WBC 15 × 10³/µL', 'WBC 15 times 10 to the power of 3 per microliter'],
  ['10^9/L and 500/mm³, 75 mg/m²', '10 to the power of 9 per liter and 500 per cubic millimeter, 75 milligrams per square meter'],
  ['type A−, O−, AB+ and type A positive', 'type Ay negative, O negative, Ay B positive and type Ay positive'],
  ['pain 7/10, strength 4/5', 'pain 7 out of 10, strength 4 out of 5'],
  ['check AC/HS, give ac', 'check before meals and at bedtime, give before meals'],
  ['s/p surgery, c/o pain w/ cough vs. rest', 'status post surgery, complains of pain with cough versus rest'],
  ['β-blocker ≈ 2 µg 80 -> 90', 'beta-blocker approximately 2 micrograms 80 to 90'],
  ['an 80 kg client, Hgb 7', 'an 80 kilogram client, hemoglobin 7'],
  ['A “spinning” sensation * see ✓ ★ 😊 | \\ ^ # note', 'A “spinning” sensation see note'],
  ['COVID-19 - on room air - SpO2 = 90%', 'COVID-19 — on room air — S P O 2 equals 90%'],
  ['Calculate: (5) a 4x4 (see note): 5', 'Calculate, (5) a 4 by 4 (see note), 5'],
]

for (const [written, said] of CASES) {
  test(`says ${written}`, () => assert.equal(normalize(written), said))
}

test('never leaves a symbol that would be said as "X"', async () => {
  const g2p = await fromDir()('us')
  const symbols = '= ÷ − * / ½ ¼ ¾ • – — · ✓ ® ≈ ≠ | ^ # α β µ Δ ° × → ↑ ↓ ² ₂ ⁺'.split(' ')
  for (const symbol of symbols) assert.ok(!/(^| )ˈɛks( |$)/.test(g2p(normalize(`one ${symbol} two`))), symbol)
})
