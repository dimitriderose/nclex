# NCLEX-RN High-Yield Drug List

> **No nurse has reviewed this list.** It was compiled for this project, not by a nursing educator.

304 drugs in 21 categories, grouped by body system or use and then by drug class. Five of them are in two categories, so the category counts add up to 309.

**How the app uses it**

- `scripts/parse_drug_list.py` turns the tables into `frontend/src/data/nclex-drugs.ts`, the app's drug guide. Run it after changing a table, and commit both files. It reads every table in this file, so put anything that is not a drug in a list. A drug listed twice becomes one entry with both notes.
- Practice questions are not written from these notes. They use FDA labels and RxNorm classes, fetched for the 273 drugs in `backend/src/main/resources/content-drugs.json`, and the textbooks. Add a new drug there too if it has an FDA label.
- Herbal supplements, IV fluids and vaccines have no entries in `content-drugs.json`. They have study guides of their own.

To suggest a change, see [CONTRIBUTING.md](../CONTRIBUTING.md#suggest-drug-list-edits).

---

## 1. Cardiovascular (43 drugs)

### Beta-Blockers
| Drug | Key NCLEX Focus |
|---|---|
| metoprolol | Hold if HR < 60, BP < 90 systolic; never stop abruptly |
| atenolol | Same holds as metoprolol; renally cleared |
| carvedilol | Alpha + beta block; heart failure use |
| propranolol | Non-selective; masks hypoglycemia signs; avoid in asthma |
| labetalol | IV for hypertensive emergency in pregnancy |

### ACE Inhibitors
| Drug | Key NCLEX Focus |
|---|---|
| lisinopril | Dry cough; monitor K+ and creatinine; teratogenic |
| enalapril | Same class; IV form for hypertensive urgency |
| captopril | Give on empty stomach |
| ramipril | Cardioprotective post-MI |

### ARBs
| Drug | Key NCLEX Focus |
|---|---|
| losartan | No cough; monitor K+; teratogenic |
| valsartan | Heart failure + hypertension |
| candesartan | Same class profile |

### Calcium Channel Blockers
| Drug | Key NCLEX Focus |
|---|---|
| amlodipine | Dihydropyridine; peripheral edema |
| nifedipine | OB use (tocolysis, preeclampsia BP); grapefruit interaction |
| diltiazem | Rate control; negative inotrope |
| verapamil | Most negative inotrope; constipation; avoid in HF |

### Diuretics
| Drug | Key NCLEX Focus |
|---|---|
| furosemide | Loop; monitor K+, hearing; give early in day |
| bumetanide | Loop; sulfa allergy cross-reactivity |
| hydrochlorothiazide | Thiazide; monitor K+, glucose, uric acid |
| chlorthalidone | Thiazide; longer acting |
| spironolactone | K+-sparing; gynecomastia; avoid with ACE/ARB |
| metolazone | Synergistic with loop diuretics |
| mannitol | Osmotic; ICP/IOP reduction; crystallization warning |

### Antiarrhythmics
| Drug | Key NCLEX Focus |
|---|---|
| amiodarone | QT prolongation; thyroid and pulmonary toxicity; photosensitivity |
| digoxin | Narrow therapeutic index (0.5-2 ng/mL); hypokalemia increases toxicity |
| adenosine | SVT conversion; very short half-life |
| atropine | Bradycardia; urinary retention |
| lidocaine | V-tach; CNS toxicity (seizures, tinnitus) |

### Anticoagulants and Antiplatelets
| Drug | Key NCLEX Focus |
|---|---|
| warfarin | INR (2-3); antidote: vitamin K + FFP; many interactions |
| heparin | PTT monitoring; antidote: protamine sulfate; HIT risk |
| enoxaparin | LMWH; no routine PTT monitoring |
| rivaroxaban | Direct Xa inhibitor; no specific reversal agent available in the US; prothrombin complex concentrate (PCC) may be considered for serious bleeding |
| dabigatran | Antidote: idarucizumab; renally cleared |
| apixaban | Direct Xa inhibitor; no specific reversal agent available in the US; prothrombin complex concentrate (PCC) may be considered for serious bleeding |
| clopidogrel | Hold 5-7 days pre-surgery; CYP2C19 interaction with PPIs |
| aspirin | Antiplatelet; Reye syndrome in children |
| alteplase (tPA) | Thrombolytic; ischemic stroke window is 4.5 hours from onset or last known well (the FDA label says 3 hours); BP below 185/110 before and below 180/105 for 24 hours after |

### Antihypertensives Other
| Drug | Key NCLEX Focus |
|---|---|
| hydralazine | Reflex tachycardia; lupus-like syndrome |
| nitroprusside | Hypertensive emergency; cyanide toxicity; light-sensitive |
| nitroglycerin | Angina; 3-dose rule; tolerance; headache |
| isosorbide mononitrate | Nitrate-free interval required |

### Heart Failure
| Drug | Key NCLEX Focus |
|---|---|
| sacubitril/valsartan | ARNI; 36-hr washout before/after ACE inhibitor |
| ivabradine | Reduces HR; HFrEF in sinus rhythm only |

---

## 2. Anticoagulation Reversal and Hemostatics (5 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| vitamin K (phytonadione) | Warfarin reversal; IV fastest; SQ erratic |
| protamine sulfate | Heparin reversal; fish allergy precaution |
| idarucizumab | Dabigatran reversal |
| andexanet alfa | Reversed rivaroxaban/apixaban; no longer sold in the US since December 2025; FDA found its risks, including blood clots, outweigh its benefits |
| tranexamic acid | Antifibrinolytic; trauma/surgical hemorrhage |

---

## 3. Respiratory (14 drugs)

### Bronchodilators
| Drug | Key NCLEX Focus |
|---|---|
| albuterol | Rescue inhaler; tachycardia, hypokalemia with overuse |
| salmeterol | Not for acute attacks; LABA black box warning |
| ipratropium | Anticholinergic; COPD first-line |
| tiotropium | Long-acting; COPD maintenance; once daily |
| theophylline | Narrow index (10-20 mcg/mL); many interactions |

### Inhaled Corticosteroids
| Drug | Key NCLEX Focus |
|---|---|
| fluticasone | Rinse mouth after use; candidiasis risk |
| budesonide | Same class; also croup nebulizer |
| beclomethasone | Same class profile |

### Leukotriene Modifiers and Other
| Drug | Key NCLEX Focus |
|---|---|
| montelukast | Neuropsychiatric side effects (black box) |
| zafirlukast | CYP interactions |
| roflumilast | PDE4 inhibitor; COPD; weight loss |

### Respiratory Emergency
| Drug | Key NCLEX Focus |
|---|---|
| epinephrine | Anaphylaxis; IM thigh preferred; repeat q5-15 min |
| doxapram | Respiratory stimulant; post-anesthesia |
| caffeine citrate | Apnea of prematurity in neonates |

---

## 4. Psychiatric and CNS (36 drugs)

### SSRIs
| Drug | Key NCLEX Focus |
|---|---|
| sertraline | First-line; serotonin syndrome risk; taper to discontinue |
| fluoxetine | Longest half-life; fewest discontinuation symptoms |
| escitalopram | Fewest drug interactions in class |
| paroxetine | Most anticholinergic SSRI; discontinuation syndrome |
| citalopram | QT prolongation at higher doses |

### SNRIs and Other Antidepressants
| Drug | Key NCLEX Focus |
|---|---|
| venlafaxine | BP monitoring; discontinuation syndrome |
| duloxetine | Pain + depression; hepatotoxicity |
| bupropion | Lowers seizure threshold; contraindicated in eating disorders |
| mirtazapine | Weight gain; sedating; elderly with poor appetite |
| trazodone | Priapism; mostly used for sleep |

### TCAs and MAOIs
| Drug | Key NCLEX Focus |
|---|---|
| amitriptyline | Cardiac toxicity in overdose; anticholinergic |
| nortriptyline | Fewer anticholinergic effects; therapeutic levels |
| phenelzine | MAOI; tyramine restriction; hypertensive crisis |
| tranylcypromine | MAOI; same profile as phenelzine |

### Typical Antipsychotics
| Drug | Key NCLEX Focus |
|---|---|
| haloperidol | EPS prominent; NMS risk; IV for acute agitation |
| chlorpromazine | Sedating; photosensitivity; orthostatic hypotension |
| fluphenazine | Depot available; EPS prominent |
| thioridazine | Retinal pigmentation; cardiac toxicity |

### Atypical Antipsychotics
| Drug | Key NCLEX Focus |
|---|---|
| clozapine | Severe neutropenia (agranulocytosis); check ANC weekly for 6 months, every 2 weeks to 12 months, then monthly; FDA ended the REMS program in 2025; mainly for treatment-resistant schizophrenia |
| risperidone | EPS at higher doses; metabolic syndrome |
| olanzapine | Metabolic syndrome; sedating |
| quetiapine | Annual eye exam (cataracts); metabolic effects |
| aripiprazole | Least metabolic effects; partial dopamine agonist |
| ziprasidone | QT prolongation; take with food |

### Mood Stabilizers
| Drug | Key NCLEX Focus |
|---|---|
| lithium | Narrow index (0.6-1.2 mEq/L); salt and fluid balance critical; monitor renal and thyroid |
| valproate | Hepatotoxicity; teratogenic (neural tube); monitor LFTs and CBC |
| lamotrigine | Stevens-Johnson syndrome; slow titration |
| carbamazepine | Aplastic anemia; SIADH; teratogenic; level 4-12 mcg/mL |

### Anxiolytics
| Drug | Key NCLEX Focus |
|---|---|
| lorazepam | CIWA protocol; dependence; taper to discontinue |
| diazepam | Long half-life; alcohol withdrawal; muscle relaxant |
| alprazolam | High potency; strong dependence potential |
| buspirone | No dependence; 2-4 week onset; no PRN use |
| hydroxyzine | Non-addictive; safe in pregnancy |

### ADHD and CNS Stimulants
| Drug | Key NCLEX Focus |
|---|---|
| methylphenidate | Schedule II; monitor growth, BP, HR |
| amphetamine salts | Schedule II; same profile; abuse potential |
| atomoxetine | Non-stimulant; suicidality warning in children |

---

## 5. Neurological (14 drugs)

### Antiepileptics
| Drug | Key NCLEX Focus |
|---|---|
| phenytoin | Gingival hyperplasia; level 10-20 mcg/mL; IV rate less than 50 mg/min; teratogenic |
| levetiracetam | Fewer drug interactions; behavioral changes |
| phenobarbital | Sedation; neonatal seizures; respiratory depression |
| topiramate | Kidney stones; cognitive blunting; teratogenic |

### Alzheimer's and Parkinson's
| Drug | Key NCLEX Focus |
|---|---|
| donepezil | Cholinesterase inhibitor; GI side effects; all Alzheimer's stages |
| memantine | NMDA antagonist; moderate-severe Alzheimer's |
| lecanemab (Leqembi) | Anti-amyloid monoclonal antibody; early Alzheimer's (MCI/mild dementia); disease-modifying (slows progression ~30%); ARIA risk (amyloid-related imaging abnormalities — brain swelling/microhemorrhage); IV infusion q2 weeks; MRI monitoring required |
| levodopa/carbidopa | On-off phenomenon; dietary protein interaction; dyskinesias |
| benztropine | Anticholinergic; EPS and Parkinson's tremor |
| amantadine | Dopamine release; antiviral; livedo reticularis |

### Migraine
| Drug | Key NCLEX Focus |
|---|---|
| sumatriptan | Contraindicated with MAOIs and cardiovascular disease |
| ergotamine | Vasoconstriction; not for hemiplegic migraine |

### MS and Spasticity
| Drug | Key NCLEX Focus |
|---|---|
| baclofen | Abrupt withdrawal causes seizures; intrathecal pump monitoring |
| interferon beta | Flu-like symptoms; injection site reactions; depression monitoring |

---

## 6. Pain Management and Opioids (18 drugs)

### Non-Opioid Analgesics
| Drug | Key NCLEX Focus |
|---|---|
| acetaminophen | Hepatotoxicity over 4g/day; antidote: N-acetylcysteine |
| ibuprofen | GI bleeding; renal impairment; avoid in third trimester |
| ketorolac | Max 5 days; GI and renal concerns |
| celecoxib | COX-2 selective; less GI bleeding; cardiovascular risk |

### Opioids
| Drug | Key NCLEX Focus |
|---|---|
| morphine | Gold standard; respiratory depression; constipation; hypotension |
| hydromorphone | 6-8x more potent than morphine |
| oxycodone | Never crush extended-release formulations |
| fentanyl | 100x morphine; transdermal patch temperature sensitivity |
| codeine | Prodrug; ultra-rapid metabolizers at risk |
| tramadol | Weak opioid + SNRI; lowers seizure threshold; serotonin syndrome |
| methadone | Long half-life; QT prolongation; OUD treatment |
| buprenorphine | Partial agonist; ceiling on respiratory depression; OUD |

### Reversal and Adjuncts
| Drug | Key NCLEX Focus |
|---|---|
| naloxone | Short half-life (re-sedation risk); titrate to respiratory effort |
| naltrexone | Requires opioid-free period; OUD and alcohol use disorder |
| gabapentin | Neuropathic pain; dizziness; renal dose adjustment |
| pregabalin | Schedule V; fibromyalgia; similar profile to gabapentin |
| cyclobenzaprine | Anticholinergic; sedation; short-term only |
| methocarbamol | Fewer anticholinergic effects than cyclobenzaprine |

---

## 7. Anti-Infectives (46 drugs)

### Penicillins
| Drug | Key NCLEX Focus |
|---|---|
| amoxicillin | Allergy cross-reactivity with cephalosporins (~1%) |
| amoxicillin-clavulanate | Beta-lactamase inhibitor; GI side effects |
| ampicillin | Listeria coverage; verify penicillin allergy |
| piperacillin-tazobactam | Broad-spectrum; pseudomonal coverage |
| nafcillin | MSSA; phlebitis with IV; monitor LFTs |

### Cephalosporins
| Drug | Key NCLEX Focus |
|---|---|
| cephalexin | 1st gen; skin and soft tissue |
| cefazolin | 1st gen IV; surgical prophylaxis |
| cefuroxime | 2nd gen; Lyme disease and respiratory |
| ceftriaxone | 3rd gen; once daily; no calcium IV in neonates |
| ceftazidime | 3rd gen; pseudomonal coverage |
| cefepime | 4th gen; hospital-acquired infections |

### Carbapenems and Monobactams
| Drug | Key NCLEX Focus |
|---|---|
| meropenem | Broad-spectrum; seizure risk |
| imipenem-cilastatin | More seizure risk than meropenem |
| aztreonam | Safe in penicillin allergy; gram-negative only |

### Glycopeptides and Lipopeptides
| Drug | Key NCLEX Focus |
|---|---|
| vancomycin | MRSA; trough 15-20 mcg/mL; red man syndrome; nephrotoxic and ototoxic |
| daptomycin | MRSA; CPK monitoring; do NOT use for pneumonia |

### Fluoroquinolones
| Drug | Key NCLEX Focus |
|---|---|
| ciprofloxacin | Tendon rupture (black box); avoid in children; antacid separation |
| levofloxacin | QT prolongation; tendon warning |
| moxifloxacin | QT prolongation; no renal dose adjustment needed |

### Macrolides
| Drug | Key NCLEX Focus |
|---|---|
| azithromycin | QT prolongation; atypical organisms |
| clarithromycin | CYP3A4 inhibitor; H. pylori regimens |
| erythromycin | GI motility agent; hepatotoxic; many interactions |

### Tetracyclines and Aminoglycosides
| Drug | Key NCLEX Focus |
|---|---|
| doxycycline | Avoid in pregnancy and children under 8; photosensitivity; take upright with full glass of water |
| minocycline | CNS dizziness; same class profile |
| gentamicin | Nephrotoxic and ototoxic; peak/trough monitoring |
| tobramycin | Same profile as gentamicin; inhaled form in CF |

### Anaerobic and C. diff Coverage
| Drug | Key NCLEX Focus |
|---|---|
| metronidazole | Disulfiram-like reaction with alcohol; metallic taste |
| fidaxomicin | C. diff first-line; minimal systemic absorption |
| oral vancomycin | C. diff only; not absorbed systemically |

### Antifungals
| Drug | Key NCLEX Focus |
|---|---|
| fluconazole | CYP3A4 inhibitor; hepatotoxic |
| itraconazole | Take with fatty meal; heart failure risk |
| voriconazole | Visual disturbances; photosensitivity; CYP interactions |
| amphotericin B | Nephrotoxic; premedicate; infusion reactions; monitor K+ and Mg2+ |
| caspofungin | Echinocandin; LFT monitoring |
| nystatin | Topical/oral only; swish-and-swallow for oral candidiasis |

### Antivirals
| Drug | Key NCLEX Focus |
|---|---|
| acyclovir | Herpes/VZV; adequate hydration prevents crystalluria |
| valacyclovir | Oral prodrug of acyclovir; better bioavailability |
| oseltamivir | Influenza; start within 48 hours |
| remdesivir | COVID-19 only (not approved for RSV); hepatotoxicity; bradycardia |

### HIV Antiretrovirals (Mechanism Focus)
| Drug | Key NCLEX Focus |
|---|---|
| tenofovir | NRTI; nephrotoxicity; PrEP use |
| efavirenz | NNRTI; vivid dreams; teratogenic |
| ritonavir | Protease inhibitor/booster; massive CYP3A4 inhibitor |

### Tuberculosis
| Drug | Key NCLEX Focus |
|---|---|
| isoniazid | Peripheral neuropathy (give B6); hepatotoxic |
| rifampin | Orange body fluids; CYP inducer; many interactions |
| pyrazinamide | Hyperuricemia; hepatotoxic; first 2 months of therapy |
| ethambutol | Optic neuritis; visual acuity and color vision testing |

---

## 8. Endocrine (24 drugs)

### Insulin
| Drug | Key NCLEX Focus |
|---|---|
| regular insulin | Only insulin given IV; clear; short-acting |
| NPH insulin | Intermediate; cloudy; peak hypoglycemia risk |
| glargine (Lantus) | Long-acting; no peak; never mix; same time daily |
| detemir | Long-acting; twice daily option; discontinued in the US at the end of 2024 |
| lispro | Rapid-acting; give within 15 min of meal |
| aspart | Rapid-acting; similar to lispro |
| degludec | Ultra-long-acting; flexible dosing time |

### Non-Insulin Diabetes Drugs
| Drug | Key NCLEX Focus |
|---|---|
| metformin | Hold before contrast dye if eGFR is 30-60, for liver disease, alcoholism or heart failure, or for intra-arterial contrast; contraindicated if eGFR is below 30; lactic acidosis risk; B12 deficiency |
| glipizide | Sulfonylurea; hypoglycemia risk; 30 min before meals |
| glimepiride | Sulfonylurea; once daily |
| sitagliptin | DPP-4 inhibitor; pancreatitis risk |
| empagliflozin | SGLT2; UTI and yeast infections; euglycemic DKA; hold before surgery |
| canagliflozin | SGLT2; amputation risk |
| liraglutide | GLP-1; pancreatitis; thyroid C-cell tumors; first generic approved August 2025 |
| semaglutide | GLP-1; weekly injection (Ozempic/Wegovy) AND oral form (Wegovy pill, approved 2025); weight loss; gastroparesis; 2025: expanded to CKD risk reduction and MASH; pancreatitis; thyroid C-cell contraindication |
| tirzepatide | Dual GLP-1/GIP agonist (Mounjaro/Zepbound); T2DM and obesity; 2024 approved for sleep apnea; weekly injection; GI side effects; pancreatitis; do not use in MEN2 or medullary thyroid cancer history |

### Thyroid
| Drug | Key NCLEX Focus |
|---|---|
| levothyroxine | Empty stomach 30-60 min before food; titrate slowly in cardiac patients |
| methimazole | Agranulocytosis (sore throat requires CBC); teratogenic second/third trimester |
| propylthiouracil (PTU) | First trimester hyperthyroidism; hepatotoxicity risk |
| potassium iodide | Pre-thyroid surgery; thyroid storm; radiation emergency |

### Corticosteroids
| Drug | Key NCLEX Focus |
|---|---|
| prednisone | Taper to discontinue; adrenal suppression; hyperglycemia; osteoporosis with long-term use |
| dexamethasone | Cerebral edema; fetal lung maturation; highest anti-inflammatory potency |
| hydrocortisone | Adrenal crisis replacement |
| fludrocortisone | Mineralocorticoid; Addison's disease; monitor BP and K+ |

---

## 9. GI and Antiemetics (16 drugs)

### Antiemetics
| Drug | Key NCLEX Focus |
|---|---|
| ondansetron | QT prolongation; serotonin syndrome risk |
| promethazine | NOT for children under 2 (respiratory depression); tissue necrosis with IV extravasation |
| metoclopramide | Tardive dyskinesia with long-term use; black box warning |
| prochlorperazine | EPS risk; D2 antagonist |
| scopolamine | Anticholinergic; patch form; motion sickness |
| dronabinol | Cannabinoid; chemo-induced nausea; appetite stimulant |

### GI Tract
| Drug | Key NCLEX Focus |
|---|---|
| omeprazole | PPI; 30-60 min before meals; long-term B12 and Mg2+ deficiency |
| pantoprazole | IV form for active GI bleed |
| ranitidine | H2 blocker; quick onset; off the US market for five years over NDMA contamination; reformulated tablets approved November 2025; keep in the original bottle, away from moisture |
| sucralfate | Empty stomach; separate from other medications |
| misoprostol | NSAID ulcer prevention; OB: cervical ripening and postpartum hemorrhage |
| lactulose | Hepatic encephalopathy; titrate to 2-3 soft stools per day |
| polyethylene glycol | Safest long-term laxative |
| bisacodyl | Stimulant laxative; short-term only |
| diphenoxylate-atropine | Antidiarrheal; not for infectious diarrhea |
| cholestyramine | Bile acid sequestrant; separate from other medications by 4 hours |

---

## 10. Renal and Electrolytes (8 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| sodium bicarbonate | Metabolic acidosis; hyperkalemia (shifts K+ into cells) |
| calcium gluconate | Hyperkalemia cardiac stabilization; magnesium toxicity antidote; give before K+ correction |
| potassium chloride | Never IV push; max 10 mEq/hr peripheral; 20 mEq/hr central |
| magnesium sulfate | Eclampsia; antidote: calcium gluconate; monitor respirations, reflexes, urine output |
| allopurinol | Gout prophylaxis; start after acute attack resolves; hydrate well |
| colchicine | Acute gout; GI side effects |
| sodium polystyrene | Hyperkalemia; bowel necrosis risk; slower onset |
| patiromer | K+ binder; chronic hyperkalemia; take with meals |

---

## 11. Obstetric and Gynecologic (12 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| oxytocin | Monitor FHR and uterine activity; water intoxication risk |
| magnesium sulfate | Eclampsia prevention and treatment; therapeutic level 4-7 mEq/L; antidote: calcium gluconate |
| terbutaline | Tocolysis short-term only; maternal and fetal tachycardia |
| nifedipine | Tocolysis and preeclampsia BP control |
| betamethasone | Fetal lung maturation 24-34 weeks; given to mother IM |
| methylergonovine | Postpartum hemorrhage; contraindicated in hypertension |
| carboprost | Postpartum hemorrhage; contraindicated in asthma |
| dinoprostone | Cervical ripening; uterine tachysystole risk |
| RhoGAM | Rh incompatibility; within 72 hours of delivery or bleeding |
| progesterone | Preterm labor prevention; luteal phase support |
| misoprostol | Cervical ripening and postpartum hemorrhage |
| methotrexate | Ectopic pregnancy medical management; folic acid antagonist |

---

## 12. Oncology and Immunosuppressants (10 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| methotrexate | Leucovorin rescue; mucositis; myelosuppression; hepatotoxicity; teratogenic |
| cyclophosphamide | Hemorrhagic cystitis (give Mesna); myelosuppression |
| tamoxifen | SERM; endometrial cancer risk; DVT risk |
| doxorubicin | Cardiotoxicity cumulative; red urine; vesicant |
| paclitaxel | Peripheral neuropathy; premedication required; hypersensitivity |
| bevacizumab | Wound healing impairment; hypertension; bowel perforation |
| rituximab | Anti-CD20; PML risk; infusion reactions |
| cyclosporine | Transplant rejection; nephrotoxic; hypertension; many interactions |
| tacrolimus | Transplant; nephrotoxic and neurotoxic; glucose intolerance; therapeutic monitoring |
| mycophenolate | Transplant; teratogenic; myelosuppression |

---

## 13. Hematologic (6 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| epoetin alfa | Adequate iron stores required; monitor BP and Hgb |
| filgrastim | G-CSF; bone pain; post-chemotherapy |
| ferrous sulfate | Take on empty stomach or with vitamin C; black stools; keep away from children |
| folic acid | Neural tube defect prevention; required in pregnancy |
| cyanocobalamin (B12) | IM route if intrinsic factor absent; pernicious anemia |
| darbepoetin | Longer-acting erythropoiesis stimulator |

---

## 14. Miscellaneous High-Yield (15 drugs)

### Ophthalmic
| Drug | Key NCLEX Focus |
|---|---|
| timolol ophthalmic | Glaucoma; systemic absorption causes bradycardia and bronchospasm; press inner canthus |
| latanoprost | Prostaglandin; iris color change; eyelash growth; instill at night |
| pilocarpine | Acute angle-closure glaucoma emergency; also dry mouth in Sjogren's |

### Immunologic
| Drug | Key NCLEX Focus |
|---|---|
| diphenhydramine | Sedating; anticholinergic; avoid in elderly; anaphylaxis adjunct |
| cetirizine | Non-sedating; less anticholinergic |

### Bone and Metabolic
| Drug | Key NCLEX Focus |
|---|---|
| alendronate | Full glass of water; stay upright 30 minutes; esophageal ulceration; jaw osteonecrosis |
| calcium carbonate | Take with meals; constipation; antacid |
| calcium citrate | Take without food; preferred in achlorhydria |
| vitamin D (cholecalciferol) | Required with calcium supplementation |

### Anesthesia and Sedation
| Drug | Key NCLEX Focus |
|---|---|
| propofol | No pain relief; monitor triglycerides; propofol infusion syndrome |
| ketamine | Dissociative; emergence reactions; bronchodilator; preserves airway reflexes |
| midazolam | Procedural sedation; antidote: flumazenil; respiratory depression |
| flumazenil | Benzodiazepine reversal; short half-life (re-sedation risk); may precipitate seizures |
| succinylcholine | Depolarizing NMB; hyperkalemia risk in burns and crush injuries; malignant hyperthermia trigger |
| neostigmine | Reverses non-depolarizing NMBs; give with atropine to block muscarinic effects |

---

## 15. Vasopressors and ICU Drugs (7 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| dopamine | Dose-dependent: below 5 mcg/kg/min dilates renal and mesenteric vessels, but low doses are not recommended to protect the kidneys; 5-10 raises heart rate and contractility; above 10 vasoconstricts; tachyarrhythmia risk; extravasation causes tissue necrosis |
| norepinephrine | First-line vasopressor for septic shock; profound vasoconstriction; monitor BP continuously; extravasation causes tissue necrosis; First-line vasopressor for septic shock; potent vasoconstriction; monitor BP continuously; extravasation risk |
| dobutamine | Positive inotrope; cardiogenic shock; increases HR and contractility; does NOT reliably raise BP; Positive inotrope; cardiogenic shock; tachycardia; does not reliably increase BP; distinct from dopamine |
| vasopressin | Second vasopressor in sepsis protocol; also treats diabetes insipidus; water retention; monitor sodium; Second vasopressor in sepsis; diabetes insipidus; water retention; no tachycardia |
| phenylephrine | Pure alpha-1 agonist; vasopressor in OR; causes reflex bradycardia; no cardiac stimulation; Pure alpha-1 agonist; reflex bradycardia; used in OR hypotension; no inotropic effect |
| milrinone | PDE3 inhibitor; cardiogenic shock; vasodilation + inotropy; thrombocytopenia; hypotension risk; PDE3 inhibitor; cardiogenic shock; hypotension risk; thrombocytopenia; requires load dose |
| epinephrine | Also listed under Respiratory — cardiac arrest (1 mg IV q3-5min); vasopressor in anaphylaxis and shock; Vasopressor dose in cardiac arrest and anaphylaxis; also listed under respiratory — cross-category high yield |

---

## 16. Herbal Supplements (8 drugs)

| Supplement | Key NCLEX Interaction Concern |
|---|---|
| St. John's Wort | CYP3A4 inducer — reduces effectiveness of warfarin, oral contraceptives, HIV antiretrovirals, digoxin, cyclosporine; serotonin syndrome risk with SSRIs; CYP3A4 inducer; reduces warfarin, OCP, HIV antiretrovirals, digoxin effectiveness; serotonin syndrome with SSRIs |
| ginkgo biloba | Antiplatelet effect; bleeding risk with anticoagulants and NSAIDs; hold 2 weeks before surgery; Antiplatelet effect; bleeding risk with warfarin and NSAIDs; avoid pre-surgery |
| garlic | Antiplatelet; bleeding risk with warfarin; hold before surgery; Antiplatelet; bleeding risk with anticoagulants; hypoglycemia potentiation |
| ginseng | Hypoglycemia risk in diabetic patients; warfarin interaction; stimulant — may raise BP; Hypoglycemia risk; warfarin interaction; stimulant effects — avoid with MAOIs |
| echinacea | Immunostimulant; avoid with immunosuppressants (cyclosporine, tacrolimus) and hepatotoxic drugs; Immunostimulant; contraindicated with immunosuppressants and cyclosporine |
| valerian | CNS sedation; additive effects with benzodiazepines, opioids, alcohol; do not combine; Sedation; additive CNS depression with benzodiazepines and opioids |
| saw palmetto | Used for BPH; antiplatelet effect; hold 2 weeks before surgery |
| kava | Hepatotoxicity; additive CNS depression; contraindicated with liver-metabolized drugs; Hepatotoxicity; additive CNS depression; monitor liver function |

---

## 17. IV Fluids and Solutions (7 drugs)

| IV Fluid | Key NCLEX Focus |
|---|---|
| normal saline 0.9% NaCl | Isotonic; fluid resuscitation; compatible with blood products; hyperchloremic acidosis with large volumes; Isotonic; fluid resuscitation; large volumes cause hyperchloremic metabolic acidosis |
| lactated Ringer's | Isotonic; preferred for trauma and burns; contains K+ — avoid in hyperkalemia; most physiologic |
| dextrose 5% in water D5W | Isotonic in bag but hypotonic once dextrose metabolized; free water delivery; not for resuscitation; cerebral edema risk; Hypotonic after dextrose metabolizes; free water replacement; not for resuscitation; cerebral edema risk |
| 0.45% NaCl half normal saline | Hypotonic; maintenance fluid; cerebral edema risk if given too fast to head injury patients; Hypotonic; maintenance fluid; cerebral edema risk if given too rapidly |
| dextrose 5% in 0.9% NaCl D5NS | Hypertonic; maintenance with calories; not for resuscitation; Hypertonic; used in specific replacement scenarios; not routine maintenance |
| albumin 5% and 25% | Colloid; hypovolemia; burns; spontaneous bacterial peritonitis in cirrhosis; 25% pulls fluid into the vasculature |
| total parenteral nutrition TPN | Requires central line (hyperosmolar); glucose monitoring q4-6h; primary source of CLABSI; never abruptly discontinue; Central line required; hyperosmolar; hyperglycemia monitoring; highest CLABSI infection risk |

---

## 18. Additional Antidotes (5 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| glucagon | Beta-blocker and calcium channel blocker overdose antidote; raises HR and contractility; also for severe hypoglycemia when IV access unavailable; Beta-blocker and calcium channel blocker overdose antidote; also treats hypoglycemia when IV access unavailable |
| digoxin immune Fab | Digoxin toxicity reversal; dose based on serum digoxin level or amount ingested; monitor K+ after administration; Digoxin toxicity reversal; monitor K+ (falls after administration); give based on toxicity not level alone |
| N-acetylcysteine | Acetaminophen toxicity antidote; IV or oral; most effective within 8-10 hours; replenishes glutathione; Acetaminophen overdose antidote; IV or oral; effectiveness time-dependent (best within 8-10 hours); also used for contrast nephropathy prevention |
| activated charcoal | Drug overdose/poisoning; adsorbs toxins in GI tract; NOT for corrosives, alcohols, iron, lithium; airway protection required; Adsorbs toxins in GI tract; not for corrosives, alcohols, or hydrocarbons; only if airway protected; single dose for most poisonings |
| deferoxamine | Iron toxicity antidote; chelating agent; used in iron overdose especially in children; urine turns red-orange; Iron toxicity antidote; chelates free iron; turns urine orange-red (vin rosé sign); used in pediatric iron overdose |

---

## 19. Additional Ophthalmic (2 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| acetazolamide | Carbonic anhydrase inhibitor; oral or IV; acute angle-closure glaucoma; also altitude sickness and ICP; metabolic acidosis; sulfa allergy cross-reactivity; Carbonic anhydrase inhibitor; acute angle-closure glaucoma emergency; also altitude sickness; metabolic acidosis; sulfa allergy cross-reactivity |
| brimonidine | Alpha-2 agonist eye drop; glaucoma; systemic absorption causes bradycardia and hypotension; apnea risk in infants under 2; Alpha-2 agonist eye drop; glaucoma; systemic absorption causes bradycardia and hypotension; apnea in infants — do not use under age 2 |

---

## 20. Immunizations and Biologics (8 drugs)

| Drug/Vaccine | Key NCLEX Focus |
|---|---|
| MMR vaccine | Live attenuated; contraindicated in pregnancy and severe immunosuppression; egg allergy is not a contraindication; give on the same day as varicella or at least 28 days apart |
| influenza vaccine | Live nasal spray (FluMist): avoid in pregnancy, in immunocompromised patients and in children 2-4 with asthma or wheezing; asthma from age 5 is a precaution. Inactivated injection: used in pregnancy and older adults. Egg allergy is not a contraindication to either |
| varicella vaccine | Live; contraindicated in pregnancy and severe immunodeficiency; 2-dose series; give on the same day as MMR or at least 28 days apart |
| hepatitis B vaccine | 3-dose series; first dose within 24 hours of birth for stable newborns of 2,000 g or more; within 12 hours if the mother is HBsAg-positive (with immune globulin) or her status is unknown; healthcare worker requirement; US policy on the newborn dose is in dispute (a December 2025 vote to end the universal dose was put on hold by a court in March 2026), so check current guidance |
| Td/Tdap | Tdap in every pregnancy (27-36 weeks); tetanus booster every 10 years; wound management decisions; Tdap in 3rd trimester every pregnancy; wound management protocol; Td booster every 10 years |
| infliximab | TNF-alpha inhibitor; TB screening (TST or IGRA) required before starting; infection and malignancy risk; infusion reactions; TNF-alpha inhibitor; TB screening (TST or IGRA) required before starting; infection risk; infusion reactions |
| adalimumab | TNF-alpha inhibitor; same class concerns as infliximab; injection site reactions; TB screening required; Same class as infliximab; self-injection; TB screening required; injection site reactions; REMS program |
| nirsevimab (Beyfortus) | RSV prophylactic monoclonal antibody for infants; single IM injection before or during first RSV season; not a vaccine — passive immunization; replaces palivizumab for most infants |

---

## 21. Urologic and BPH (5 drugs)

| Drug | Key NCLEX Focus |
|---|---|
| tamsulosin | Alpha-1 blocker; BPH; first-dose orthostatic hypotension; intraoperative floppy iris syndrome (tell ophthalmologist before eye surgery); Alpha-1 blocker; BPH; first-dose orthostatic hypotension; intraoperative floppy iris syndrome — notify surgeon before cataract surgery |
| finasteride | 5-alpha reductase inhibitor; BPH and male pattern baldness; teratogenic — pregnant women must not handle crushed tablets; PSA monitoring; 5-alpha reductase inhibitor; BPH; teratogenic — pregnant women must not handle crushed tablets; PSA monitoring |
| oxybutynin | Anticholinergic; overactive bladder; Beers Criteria — avoid in elderly (confusion, falls, urinary retention); dry mouth, constipation; Anticholinergic; overactive bladder; avoid in elderly (Beers Criteria — confusion, falls, urinary retention); dry mouth |
| tolterodine | Anticholinergic; same class as oxybutynin; fewer CNS side effects; Beers Criteria caution; Anticholinergic; overactive bladder; fewer CNS side effects than oxybutynin; urinary retention risk |
| sildenafil | PDE5 inhibitor; erectile dysfunction AND pulmonary arterial hypertension; absolute contraindication with nitrates (profound hypotension); vision changes |

---

## Notes on the selection

**Antidotes to know**

- Opioids: naloxone
- Benzodiazepines: flumazenil
- Warfarin: vitamin K and FFP
- Heparin: protamine sulfate
- Acetaminophen: N-acetylcysteine
- Dabigatran: idarucizumab
- Magnesium toxicity: calcium gluconate
- Digoxin: digoxin immune Fab
- Beta-blocker overdose: glucagon

**Left out on purpose:** combination chemotherapy regimens such as CHOP and FOLFOX, most topical and eye antibiotics, over-the-counter antihistamines other than diphenhydramine and cetirizine, and drugs used only in dermatology. Suzetrigine, approved in January 2025, was left out as too new.

**Added in March 2026**, after a check against the FDA's approvals of 2024 and 2025: tirzepatide, lecanemab and nirsevimab, and the newer uses of semaglutide.

Check the list each year against new approvals, and against NCSBN's test plan when it changes. The [PRD](NCLEX_Trainer_PRD.md#8-not-built-and-not-yet-proven) says which plan is in force.
