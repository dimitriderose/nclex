package com.nclex.question

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.nclex.content.ContentCatalogue
import com.nclex.stats.practiceTopicName

/**
 * What makes two sub-topic names the same: "Beta-Blockers" and "beta blockers" are one.
 * GeneratedQuestionRepository has the same rule in SQL.
 */
fun subtopicKey(name: String): String = name.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()

/** Starter sub-topics by practice category, so that a new bank still offers choices. */
object SubtopicCatalogue {
    const val PHARMACOLOGY = "Pharmacological Therapies"

    private val drugsByClass: Map<String, List<String>> =
        jacksonObjectMapper().readValue(
            checkNotNull(javaClass.getResource("/nclex-drug-classes.json")) { "nclex-drug-classes.json is missing" }
        )

    private val byCategory: Map<String, List<String>> = mapOf(
        PHARMACOLOGY to drugsByClass.keys.toList(),
        "Management of Care" to listOf(
            "Advance Directives", "Advocacy", "Case Management", "Confidentiality", "Continuity of Care",
            "Delegation", "Ethical Practice", "Informed Consent", "Interprofessional Collaboration",
            "Patient Rights", "Prioritization", "Quality Improvement"
        ),
        "Safety and Infection Control" to listOf(
            "C. diff Infections", "Emergency Response", "Error Prevention", "Falls", "Hazardous Materials",
            "Home Safety", "Isolation Precautions", "MRSA", "Poisoning", "Restraints", "Surgical Asepsis",
            "Tuberculosis"
        ),
        "Physiological Adaptation" to listOf(
            "Acid-Base Imbalances", "Burns", "Diabetic Emergencies", "Dysrhythmias",
            "Fluid and Electrolyte Imbalances", "Heart Failure", "Increased Intracranial Pressure",
            "Kidney Injury", "Pneumonia", "Seizures", "Sepsis", "Shock", "Stroke"
        ),
        "Reduction of Risk Potential" to listOf(
            "Anesthesia", "Blood Count Tests", "Deep Vein Thrombosis", "Diagnostic Imaging", "Kidney Tests",
            "Laboratory Tests", "Post-Procedure Monitoring", "Postoperative Complications",
            "Tubes and Drains", "Vital Sign Changes"
        ),
        "Basic Care and Comfort" to listOf(
            "Assistive Devices", "Constipation", "Dehydration", "Mobility", "Nutrition", "Pain",
            "Personal Hygiene", "Pressure Injuries", "Sleep Disorders", "Swallowing Disorders",
            "Urinary Incontinence"
        ),
        "Health Promotion and Maintenance" to listOf(
            "Breastfeeding", "Developmental Stages", "Health Screening", "Healthy Aging", "Labor and Birth",
            "Lifestyle Choices", "Newborn Care", "Physical Assessment", "Postpartum Care", "Prenatal Care",
            "Vaccines"
        ),
        "Psychosocial Integrity" to listOf(
            "Abuse and Neglect", "Anxiety", "Bipolar Disorder", "Coping", "Crisis Intervention", "Delirium",
            "Depression", "End-of-Life Care", "Grief", "Post-Traumatic Stress Disorder", "Schizophrenia",
            "Substance Use", "Suicide", "Therapeutic Communication"
        )
    )

    /** Renamed sub-topics by the key of their old name, for links, open pages and Claude, which may still use it. */
    private val renamed = mapOf("oral antidiabetics" to "Non-Insulin Diabetes Drugs")

    /** What the sub-topic [name] is called now. */
    fun currentName(name: String): String = renamed[subtopicKey(name)] ?: name

    /** Empty for a topic that is not a practice category. */
    fun namesFor(topic: String): List<String> = byCategory[practiceTopicName(topic)].orEmpty()

    /** The class that lists [drug], as "insulin" does "insulin glargine". */
    fun classOf(drug: String): String? = classesOf(drug).firstOrNull()

    /** The drugs of the source catalogue in the class named [subtopic]. */
    fun catalogueDrugsIn(subtopic: String): List<String> = ContentCatalogue.DRUGS.filter { drug ->
        classesOf(drug).any { subtopicKey(it) == subtopicKey(subtopic) }
    }

    private fun classesOf(drug: String): List<String> {
        // An antidote to the drug it is named after.
        if (drug == "digoxin immune fab") return emptyList()
        val matches = drugsByClass.mapValues { (_, drugs) ->
            ContentCatalogue.subjectsNamedIn(drug, drugs).maxOfOrNull { it.length } ?: 0
        }
        // The fullest name wins: "diphenoxylate-atropine" does not belong with "atropine".
        val fullest = matches.values.max()
        return if (fullest == 0) emptyList() else matches.filterValues { it == fullest }.keys.toList()
    }
}
