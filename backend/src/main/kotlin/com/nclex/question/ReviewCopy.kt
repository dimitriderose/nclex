package com.nclex.question

import com.nclex.model.GeneratedQuestion

/** What a flag keeps of a bank question, for the Review card. */
fun reviewCopy(question: GeneratedQuestion): Map<String, Any> = buildMap {
    put("stem", question.stem)
    put("options", question.options)
    put("rationale", question.rationale)
    put("type", question.questionType)
    put("difficulty", question.difficulty)
    // Dosage questions can't be shown or scored in review without it.
    question.correctAnswer["calculation"]?.let { put("calculation", it) }
    question.ncjmmStep?.let {
        put("ncjmmStep", it)
        put("ncjmmValidated", true)
    }
    // A generated question's sourceKey is its topic.
    question.source?.let {
        put("source", it)
        put("sourceKey", question.topic)
    }
}
