package com.nclex.studyplan

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import org.springframework.stereotype.Component

/**
 * Names the drug class a question is about, from the drug named in its stem.
 *
 * Questions are stored without a sub-topic, so the stem is the only stored evidence of one.
 * nclex-drug-classes.json holds the drugs that have a subcategory in Prof. Linda's list
 * (frontend/src/data/nclex-drugs.ts); update both together.
 */
@Component
class DrugClassMatcher {
    private val patterns: Map<String, Regex> =
        jacksonObjectMapper()
            .readValue<Map<String, List<String>>>(
                checkNotNull(javaClass.getResource("/nclex-drug-classes.json")) { "nclex-drug-classes.json is missing" }
            )
            .mapValues { (_, drugs) ->
                Regex(drugs.joinToString("|", "\\b(?:", ")\\b") { Regex.escape(it) }, RegexOption.IGNORE_CASE)
            }

    /** Null when the stem names no listed drug, or drugs from several classes (no telling which one it tests). */
    fun classOf(stem: String): String? =
        patterns.filterValues { it.containsMatchIn(stem) }.keys.singleOrNull()
}
