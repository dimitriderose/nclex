package com.nclex.ngn

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import org.springframework.stereotype.Component

/** A built-in case, served when Claude can't generate one. */
data class CaseTemplate(
    val id: String,
    val title: String,
    val topic: String,
    val scenario: String,
    val tabs: List<CaseTabDTO>,
    val questions: List<CaseQuestionDTO>,
    val questionTypes: List<String>,
    val source: String = "OpenStax Template",
    val safetyValidated: Boolean = true
)

private data class CaseFile(
    val id: String,
    val title: String,
    val topic: String,
    val source: String,
    val references: List<CaseReference>,
    val clinicallyReviewed: Boolean,
    val scenario: String,
    val tabs: List<CaseTabDTO>,
    val questions: List<CaseQuestionDTO>
)

/** For the educator reviewing a case file; not sent to students. */
private data class CaseReference(
    val title: String,
    val section: String,
    val url: String,
    val supports: String
)

/**
 * The built-in cases kept as JSON in resources/ngn-cases, one per topic.
 * A missing or malformed file stops startup.
 */
@Component
class NGNCaseLibrary {
    val cases: List<CaseTemplate> =
        listOf(
            "pneumonia", "sepsis", "stroke", "postoperative-care", "maternal-health", "pediatric-assessment",
            "alcohol-withdrawal", "tuberculosis", "gi-bleed", "preeclampsia"
        ).map(::load)

    private fun load(name: String): CaseTemplate {
        val path = "/ngn-cases/$name.json"
        val file = jacksonObjectMapper()
            .readValue<CaseFile>(checkNotNull(javaClass.getResource(path)) { "$path is missing" })
        return CaseTemplate(
            id = file.id,
            title = file.title,
            topic = file.topic,
            scenario = file.scenario,
            tabs = file.tabs,
            questions = file.questions,
            questionTypes = file.questions.map { it.type }.distinct(),
            source = file.source,
            safetyValidated = file.clinicallyReviewed
        )
    }
}
