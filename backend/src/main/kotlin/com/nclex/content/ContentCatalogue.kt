package com.nclex.content

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.nclex.stats.practiceTopicName

data class CatalogueDrug(
    val name: String,
    /** All the ingredients of a combination product. */
    val ingredients: List<String> = emptyList(),
    /** The openFDA route the label must have. */
    val route: String? = null,
    /** Words the label's indications must have, for a drug sold under other labels for other uses. */
    val indication: String? = null,
    /** What RxNorm calls it, where its classes are not found under [name]. */
    val rxNormName: String? = null,
    /** RxNorm has no class for it. */
    val noClass: Boolean = false
)

/** What the content cache holds, and the keys it is stored under. */
object ContentCatalogue {
    const val FDA_LABELS = "fda_labels"
    const val MEDLINEPLUS = "medlineplus"
    const val RXNORM = "rxnorm"

    val SOURCES = listOf(FDA_LABELS, MEDLINEPLUS, RXNORM)
    private val DRUG_SOURCES = listOf(FDA_LABELS, RXNORM)

    /** The drugs of content-drugs.json. */
    val CATALOGUE: List<CatalogueDrug> =
        jacksonObjectMapper().readValue(javaClass.getResource("/content-drugs.json")!!)
    private val drugsByName = CATALOGUE.associateBy { it.name }
    val DRUGS = CATALOGUE.map { it.name }

    /** The catalogue's entry, or a plain drug of that name. */
    fun drug(name: String) = drugsByName[name] ?: CatalogueDrug(name)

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

    private fun sourceName(source: String) = when (source) {
        FDA_LABELS -> "FDA label"
        MEDLINEPLUS -> "MedlinePlus"
        RXNORM -> "RxNorm"
        else -> source
    }

    /** How a stored entry is named to students and in prompts, such as "FDA label: warfarin". */
    fun label(source: String, contentKey: String) = "${sourceName(source)}: ${contentKey.substringAfter(':')}"

    private val ADJACENT_SOURCES = Regex("""\] *(?=\[ *source:)""", RegexOption.IGNORE_CASE)
    private val WRAPPED_SOURCE = Regex("""\[ *source: *([^\[\]]*)]""", RegexOption.IGNORE_CASE)
    private val KEY_PREFIXES = SOURCES.map { Regex("(?:$it/)?$it: *", RegexOption.IGNORE_CASE) to "${sourceName(it)}: " }
    private val BARE_FDA_LABELS = Regex("""\b$FDA_LABELS\b""", RegexOption.IGNORE_CASE)

    /**
     * A source line Claude wrote, with any stored key or [Source: ...] wrapper it copied made readable.
     * V34__readable_question_sources.sql does the same to saved rows.
     */
    fun tidySource(line: String): String {
        val unwrapped = line.replace(ADJACENT_SOURCES, "]; ").replace(WRAPPED_SOURCE, "$1")
        val named = KEY_PREFIXES.fold(unwrapped) { text, (prefix, name) ->
            text.replace(prefix, name)
        }
        return named.replace(BARE_FDA_LABELS, sourceName(FDA_LABELS)).trim()
    }

    fun subjects(source: String): List<String> = when (source) {
        MEDLINEPLUS -> HEALTH_TOPICS.values.flatten()
        RXNORM -> CATALOGUE.filterNot { it.noClass }.map { it.name }
        else -> DRUGS
    }

    /** Every key a subject can be stored under: a drug has a label and mostly a class, a health topic one page. */
    fun keys(subject: String): List<String> {
        val drug = drugsByName[subject]
        val sources = when {
            drug == null -> listOf(MEDLINEPLUS)
            drug.noClass -> listOf(FDA_LABELS)
            else -> DRUG_SOURCES
        }
        return sources.map { key(it, subject) }
    }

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
