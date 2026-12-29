package com.nclex.content

import com.nclex.stats.practiceTopicName

/** What the content cache holds, and the keys it is stored under. */
object ContentCatalogue {
    const val FDA_LABELS = "fda_labels"
    const val MEDLINEPLUS = "medlineplus"
    const val RXNORM = "rxnorm"

    val SOURCES = listOf(FDA_LABELS, MEDLINEPLUS, RXNORM)
    private val DRUG_SOURCES = listOf(FDA_LABELS, RXNORM)

    val DRUGS = listOf(
        "metoprolol", "lisinopril", "metformin", "amlodipine", "omeprazole",
        "levothyroxine", "atorvastatin", "albuterol", "warfarin", "heparin",
        "insulin glargine", "furosemide", "hydrochlorothiazide", "prednisone", "amoxicillin",
        "ciprofloxacin", "gabapentin", "sertraline", "fluoxetine", "lorazepam",
        "morphine", "fentanyl", "acetaminophen", "ibuprofen", "aspirin",
        "digoxin", "potassium chloride", "magnesium sulfate", "vancomycin", "gentamicin",
        "phenytoin", "carbamazepine", "lithium", "haloperidol", "olanzapine",
        "enoxaparin", "clopidogrel", "nitroglycerin", "dopamine", "epinephrine"
    )

    /** MedlinePlus health topic titles, by Client Needs category. Pharmacology uses [DRUGS] instead. */
    val HEALTH_TOPICS = mapOf(
        "Management of Care" to listOf(
            "Advance Directives", "Patient Rights", "Personal Health Records",
            "Health Literacy", "Home Care Services", "Critical Care"
        ),
        "Safety and Infection Control" to listOf(
            "Falls", "Patient Safety", "Infection Control", "MRSA",
            "C. diff Infections", "Tuberculosis", "Poisoning"
        ),
        "Health Promotion and Maintenance" to listOf(
            "Health Screening", "Preconception Care", "Prenatal Care", "Postpartum Care",
            "Breastfeeding", "Vaccines", "Healthy Aging"
        ),
        "Psychosocial Integrity" to listOf(
            "Anxiety", "Depression", "Suicide", "Bipolar Disorder",
            "Schizophrenia", "Delirium", "Post-Traumatic Stress Disorder", "Bereavement"
        ),
        "Basic Care and Comfort" to listOf(
            "Pain", "Pressure Sores", "Constipation", "Swallowing Disorders",
            "Urinary Incontinence", "Sleep Disorders", "Dehydration"
        ),
        "Reduction of Risk Potential" to listOf(
            "Laboratory Tests", "Kidney Tests", "Blood Count Tests", "Diagnostic Imaging",
            "Anesthesia", "After Surgery", "Deep Vein Thrombosis"
        ),
        "Physiological Adaptation" to listOf(
            "Heart Failure", "Sepsis", "Shock", "Stroke",
            "Pneumonia", "Fluid and Electrolyte Balance", "Seizures", "Burns"
        )
    )

    private const val PHARMACOLOGY_CATEGORY = "Pharmacological Therapies"
    private val DRUG_QUESTION_TYPES = setOf("pharmacology", "dosage")

    fun key(source: String, subject: String) = "$source:$subject"

    fun subjects(source: String): List<String> =
        if (source == MEDLINEPLUS) HEALTH_TOPICS.values.flatten() else DRUGS

    /** Every key a subject can be stored under: a drug has a label and a class, a health topic one page. */
    fun keys(subject: String): List<String> =
        (if (subject in DRUGS) DRUG_SOURCES else listOf(MEDLINEPLUS)).map { key(it, subject) }

    /** The subjects named in [text] as whole words, in the order named. A name inside a longer one doesn't count. */
    fun subjectsNamedIn(text: String, names: List<String> = DRUGS + HEALTH_TOPICS.values.flatten()): List<String> {
        val found = names.flatMap { subject ->
            Regex("""(?<!\w)${Regex.escape(subject)}(?!\w)""", RegexOption.IGNORE_CASE)
                .findAll(text)
                .map { it.range to subject }
        }
        return found
            .filterNot { (range, _) ->
                found.any { (other, _) -> other != range && range.first >= other.first && range.last <= other.last }
            }
            .sortedBy { (range, _) -> range.first }
            .map { (_, subject) -> subject }
            .distinct()
    }

    /** The subjects that can ground a question, or null if [topic] is not a Client Needs category. */
    fun subjectsFor(topic: String, questionType: String): List<String>? {
        val category = practiceTopicName(topic)
        if (category == PHARMACOLOGY_CATEGORY) return DRUGS
        val healthTopics = HEALTH_TOPICS[category] ?: return null
        return if (questionType in DRUG_QUESTION_TYPES) DRUGS else healthTopics
    }
}
