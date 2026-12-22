package com.nclex.studyplan

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import org.springframework.stereotype.Component

/**
 * Names the drug class a question is about, from the drug named in its stem.
 *
 * Questions saved before the subtopic column (V10) have only their stem to go by.
 * nclex-drug-classes.json holds the drugs that have a subcategory in Prof. Linda's list
 * (frontend/src/data/nclex-drugs.ts), with some parts of combination drugs added as names of
 * their own; update both together.
 */
@Component
class DrugClassMatcher {
    private companion object {
        /** What can join the drugs in a combination's name. */
        val JOINER = Regex("\\s*[/-]\\s*|\\s+and\\s+", RegexOption.IGNORE_CASE)

        fun key(name: String) = name.lowercase().replace(JOINER, "/")
    }

    private val classByDrug: Map<String, String> =
        jacksonObjectMapper()
            .readValue<Map<String, List<String>>>(
                checkNotNull(javaClass.getResource("/nclex-drug-classes.json")) { "nclex-drug-classes.json is missing" }
            )
            .flatMap { (drugClass, drugs) -> drugs.map { key(it) to drugClass } }
            .toMap()

    // Longest first, and a match uses up its text: "oral vancomycin" is not also "vancomycin".
    private val drugNames = Regex(
        classByDrug.keys.sortedByDescending { it.length }.joinToString("|", "\\b(?:", ")\\b") { drug ->
            drug.split("/").joinToString("(?:${JOINER.pattern})") { Regex.escape(it) }
        },
        RegexOption.IGNORE_CASE
    )

    /** Null when the stem names no listed drug, or drugs from several classes (no telling which one it tests). */
    fun classOf(stem: String): String? =
        drugNames.findAll(stem).map { classByDrug.getValue(key(it.value)) }.distinct().singleOrNull()
}
