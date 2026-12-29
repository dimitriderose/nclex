/** The case study topics offered on the NGN page. Students can also type their own. */
export const NGN_TOPIC_GROUPS: { label: string; topics: string[] }[] = [
  {
    label: 'Cardiovascular',
    topics: ['Heart Failure', 'Myocardial Infarction', 'Hypertensive Crisis', 'Atrial Fibrillation', 'Pulmonary Embolism'],
  },
  {
    label: 'Respiratory',
    topics: ['Pneumonia', 'COPD Exacerbation', 'Asthma', 'Pneumothorax', 'Acute Respiratory Distress Syndrome'],
  },
  {
    label: 'Neurological',
    topics: ['Stroke', 'Seizure Disorder', 'Increased Intracranial Pressure', 'Meningitis'],
  },
  {
    label: 'Renal and Endocrine',
    topics: ['Diabetic Ketoacidosis', 'Hyperosmolar Hyperglycemic State', 'Acute Kidney Injury', 'Adrenal Crisis', 'Thyroid Storm'],
  },
  {
    label: 'Gastrointestinal and Surgical',
    topics: ['Postoperative Care', 'GI Bleed', 'Bowel Obstruction', 'Peritonitis'],
  },
  {
    label: 'Infectious Disease',
    topics: ['Sepsis', 'C. difficile Infection', 'HIV/AIDS Complications', 'Wound Infection'],
  },
  {
    label: 'Blood Disorders',
    topics: ['Sickle Cell Crisis', 'Deep Vein Thrombosis', 'Disseminated Intravascular Coagulation', 'Anemia'],
  },
  {
    label: 'Mental Health',
    topics: ['Alcohol Withdrawal', 'Acute Psychosis', 'Suicidal Ideation', 'Opioid Overdose'],
  },
  {
    label: 'Maternity',
    topics: ['Maternal Health', 'Preeclampsia', 'Postpartum Hemorrhage', 'Placental Abruption', 'Ectopic Pregnancy'],
  },
  {
    label: 'Pediatrics',
    topics: ['Pediatric Assessment', 'Pediatric Respiratory Distress', 'Febrile Seizure', 'Pediatric Dehydration', 'Pediatric Meningitis'],
  },
  {
    label: 'Community Health',
    topics: ['Tuberculosis', 'Falls in Older Adults', 'Heat Stroke'],
  },
]

export const NGN_TOPICS = NGN_TOPIC_GROUPS.flatMap((group) => group.topics)
