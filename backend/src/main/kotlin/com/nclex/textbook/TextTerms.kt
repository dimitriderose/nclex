package com.nclex.textbook

// Words that say nothing about the subject: common English, and the wording of exam questions.
private val STOPWORDS = """
    a about above after again against all also am an and any are as at be because been before being below between
    both but by can cannot could did do does doing down during each either else few for from further had has have
    having he her here hers him his how however if in into is it its itself just may me might more most must my no
    nor not now of off on once one only or other our out over own per same say says she should so some such than
    that the their them then there these they this those through to too two under until up upon us very was we
    were what when where whether which while who whom why will with within without would you your
    tell explain describe mean know please help question answer book textbook openrn chapter section
    client clients patient patients nurse nurses nursing medication medications drug drugs care provider providers
    health healthcare following correct incorrect best first priority initial action actions intervention
    interventions statement statements response indicate indicates indicated include includes including select
    apply understanding understands teaching teach instruct instructed need needs further appropriate inappropriate
    important immediately finding findings report reports reported reporting assess assesses assessment observe
    observes notes noted expect expected prescribed prescribes prescription receiving receives received admitted
    admission presents presenting states stating asks asking takes taking taken give gives given giving start
    started year years old male female woman man adult day days week weeks month months hour hours minute minutes
    today yesterday history new use used using require requires required risk due likely concern sign signs
    symptom symptoms rationale option options reason make makes made plan unit hospital clinic
""".trim().split(Regex("\\s+")).toHashSet()

// Forms that stemming would keep apart.
private val SAME_WORD = mapOf("arrhythmia" to "dysrhythmia", "difficile" to "diff", "suicidal" to "suicid")

/**
 * Calls [action] with each word of [text], lower-cased, and where it starts and ends in [text]. Every
 * word counts here; [forEachTerm] leaves out those that say nothing.
 */
internal fun forEachWord(text: CharSequence, action: (word: String, start: Int, end: Int) -> Unit) {
    val word = StringBuilder()
    var start = 0
    var i = 0
    while (i <= text.length) {
        val c = if (i < text.length) text[i] else ' '
        if (c.isLetterOrDigit()) {
            if (word.isEmpty()) start = i
            word.append(c.lowercaseChar())
        } else if (word.isNotEmpty()) {
            // "beta-1" and "alpha-2" are names; apart, the number would be lost.
            if (c == '-' && i + 1 < text.length && text[i + 1].isDigit() && word.toString().let { it == "beta" || it == "alpha" }) {
                i++
                continue
            }
            action(word.toString(), start, i)
            word.setLength(0)
            // Drops the "s" of a possessive.
            if ((c == '\'' || c == '’') && i + 1 < text.length && text[i + 1] == 's') i++
        }
        i++
    }
}

/** Calls [action] with each informative word of [text], lower-cased and lightly stemmed. */
internal fun forEachTerm(text: CharSequence, action: (String) -> Unit) {
    forEachWord(text) { word, _, _ -> if (says(word)) action(normalised(word)) }
}

internal fun termsOf(text: CharSequence): List<String> = buildList { forEachTerm(text) { add(it) } }

/** Whether a word says anything about the subject. */
internal fun says(word: String) = word.length > 1 && !word.all { it.isDigit() } && word !in STOPWORDS

/** The form under which a lower-cased word is looked up. */
internal fun normalised(word: String): String {
    val stem = stem(word)
    return SAME_WORD[stem] ?: stem
}

/** Only has to give the same result for the forms of one word, not a real word. */
private fun stem(word: String): String {
    // Labored breathing is not labor.
    if (word == "labored") return word
    var w = word
    if (w.length > 4 && w.endsWith("ies")) w = w.dropLast(3) + "y"
    else if (w.length > 4 && w.endsWith("sses")) w = w.dropLast(2)
    else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.dropLast(1)
    if (w.length > 5 && w.endsWith("ing")) w = w.dropLast(3)
    else if (w.length > 4 && w.endsWith("ed")) w = w.dropLast(2)
    if (w.length > 4 && w.endsWith("e")) w = w.dropLast(1)
    return w
}
