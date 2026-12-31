package com.nclex.question

import com.nclex.repository.GeneratedQuestionRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component

/**
 * Chooses the drug for a new pharmacology question. Left to choose among several, Claude keeps to its
 * favourites.
 */
@Component
class DrugRotation(private val generatedQuestionRepository: GeneratedQuestionRepository) {
    private val logger = LoggerFactory.getLogger(javaClass)

    // Picks not saved yet. They keep two requests off one drug, and stop a drug whose questions always
    // fail the answer check from being picked for ever.
    private val unsaved = mutableMapOf<String, Int>()

    /** The one of [drugs] with the fewest questions, random among ties. Null if there are none. */
    @Synchronized
    fun pick(drugs: List<String>): String? {
        if (drugs.isEmpty()) return null
        val saved = try {
            generatedQuestionRepository.countByDrug(drugs).associate { it.drug to it.total }
        } catch (e: Exception) {
            logger.warn("Could not count questions by drug: {}", e.message)
            emptyMap()
        }
        val drug = drugs.shuffled().minBy { (saved[it] ?: 0L) + (unsaved[it] ?: 0) }
        unsaved.merge(drug, 1, Int::plus)
        return drug
    }

    /** Takes back a pick: its question is now in the bank, where it is counted, or Claude never wrote one. */
    @Synchronized
    fun release(drug: String) {
        val left = (unsaved[drug] ?: return) - 1
        if (left > 0) unsaved[drug] = left else unsaved.remove(drug)
    }
}
