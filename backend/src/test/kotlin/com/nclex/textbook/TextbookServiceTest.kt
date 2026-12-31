package com.nclex.textbook

import com.nclex.content.ContentCatalogue
import com.nclex.question.SubtopicCatalogue
import com.nclex.question.subtopicKey
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.practiceTopicName
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.ValueSource

class TextbookServiceTest {

    private fun numbers(chapters: List<TextbookChapter>) =
        chapters.map { "${it.bookKey} ${it.title.substringBefore(' ')}" }

    private fun first(text: String) = numbers(service.findChapters(text = text)).firstOrNull()

    @ParameterizedTest
    @CsvSource(
        delimiter = '|',
        value = [
            "A client taking digoxin for heart failure reports nausea, vomiting, and seeing yellow halos around lights. Which laboratory value should the nurse review first? Rationale: Hypokalemia increases the risk of digoxin toxicity; visual halos and GI upset are classic signs of toxicity.|pharmacology 6.7",
            "A nurse is preparing to administer warfarin to a client with atrial fibrillation. The INR is 5.2. What is the priority action? Rationale: An INR above 3 increases bleeding risk; hold the dose and notify the provider. Vitamin K is the antidote.|pharmacology 6.12",
            "Which statement by a client prescribed nitroglycerin indicates understanding? Rationale: Sit down, place one tablet under the tongue, and call 911 if chest pain is not relieved in five minutes.|pharmacology 6.8",
            "A client on furosemide reports muscle weakness and cramps. Rationale: Loop diuretics waste potassium, causing hypokalemia.|pharmacology 6.9",
            "The nurse has four clients. Which client should be seen first? Rationale: Using the ABCs, the client with new shortness of breath and low oxygen saturation is the priority over stable clients.|management 2.3",
            "A nurse overhears two coworkers discussing a client's diagnosis in the elevator. Rationale: This violates HIPAA and client confidentiality.|fundamentals 1.6",
            "A nurse applies wrist restraints to a client pulling at the IV line. Rationale: Restraints require a provider order, are tied with a quick-release knot to the bed frame, and need skin and circulation checks.|fundamentals 5.7",
            "While setting up a sterile field, which action contaminates it? Rationale: Reaching over the sterile field or turning your back to it breaks sterility.|skills 4.4",
            "Arterial blood gas shows pH 7.30, PaCO2 55, HCO3 24. How should the nurse interpret this? Rationale: Low pH with high carbon dioxide is uncompensated respiratory acidosis.|fundamentals 15.5",
            "A client with a chest tube has continuous bubbling in the water seal chamber. Rationale: Continuous bubbling indicates an air leak in the chest tube drainage system.|advancedskills 6.4",
            "A client's peripheral IV site is cool, pale and swollen. Rationale: This is infiltration; stop the infusion and remove the catheter.|skills 23.4",
            "A client going through alcohol withdrawal is tremulous and diaphoretic. Rationale: Use the CIWA scale and give benzodiazepines to prevent seizures and delirium tremens.|healthpromotion 6.6",
            "A client with schizophrenia says voices are telling him to hurt himself. Rationale: Command hallucinations require assessing safety and presenting reality without arguing.|mentalhealth 11.4",
            "what does OpenRN say about digoxin toxicity?|pharmacology 6.7",
            "what is therapeutic communication|mentalhealth 2.3",
            "Sepsis|fundamentals 9.4",
            "Metformin|pharmacology 9.4",
            "Pressure injuries|fundamentals 10.4",
            "A client with gestational diabetes asks about diet. Rationale: Controlled carbohydrate intake keeps glucose in range.|healthpromotion 19.8",
            "A 4-year-old has a barking cough and stridor. Rationale: Croup narrows the upper airway; cool mist and dexamethasone help.|healthpromotion 15.8"
        ]
    )
    fun `finds the section that covers a question or condition`(text: String, expected: String) {
        assertThat(first(text)).isEqualTo(expected)
    }

    @Test
    fun `labored breathing is not childbirth`() {
        val found = service.findChapters(
            text = "A client has labored breathing and cyanosis. What should the nurse do first? Rationale: Labored " +
                "breathing signals respiratory distress; raise the head of the bed and give oxygen."
        )

        assertThat(found.map { it.bookKey }).isNotEmpty.doesNotContain("healthpromotion")
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "Hypokalemia",
            "A client is admitted with Clostridioides difficile infection. Which precaution is required? Rationale: Contact precautions; wash hands with soap and water because alcohol does not kill spores."
        ]
    )
    fun `finds something for a subject several sections treat`(text: String) {
        assertThat(service.findChapters(text = text)).isNotEmpty
    }

    @ParameterizedTest
    @CsvSource(
        delimiter = '|',
        value = [
            "Postpartum Hemorrhage|healthpromotion 19.3",
            "Breastfeeding technique|healthpromotion 11.5",
            "Breastfeeding|healthpromotion 11.5",
            "malignant hyperthermia|healthalterations 2.2",
            "compartment syndrome|healthalterations 10.6",
            "Appendicitis|healthalterations 11.5",
            "Pancreatitis|healthalterations 11.16",
            "A client 2 hours postpartum has a boggy uterus and saturates a pad in 15 minutes. What is the priority? Rationale: Fundal massage firms the uterus to stop postpartum hemorrhage; then give oxytocin.|healthpromotion 19.3",
            "A client with migraine is prescribed sumatriptan. Which history is a contraindication? Rationale: Sumatriptan causes vasoconstriction and is contraindicated in coronary artery disease.|pharmacology 10.10",
            "A client in active labor has late decelerations on the fetal monitor. Rationale: Turn the client to the left side, give oxygen, and stop oxytocin because of uteroplacental insufficiency.|healthpromotion 10.5",
            "A toddler has a barking cough and stridor at night. Rationale: Croup; give nebulized epinephrine and corticosteroids.|healthpromotion 15.8",
            "A client with COPD has an oxygen saturation of 86 percent. Rationale: Give low-flow oxygen and position upright.|healthalterations 6.6",
            // Not the section on children's heart defects, which also covers it.
            "A client with heart failure has crackles and weight gain of 2 kg overnight. Rationale: Fluid overload; give the loop diuretic.|fundamentals 15.6"
        ]
    )
    fun `finds what the books cover of maternity, children and adult conditions`(text: String, expected: String) {
        assertThat(first(text)).isEqualTo(expected)
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "Cushing's triad",
            "sumatriptan",
            "A client with a head injury has widened pulse pressure, bradycardia and irregular respirations. Rationale: Cushing's triad signals increased intracranial pressure and possible brain herniation.",
            "A client has burns over the anterior trunk and both arms. Using the rule of nines, calculate the total body surface area."
        ]
    )
    fun `offers nothing for a subject the books do not cover`(text: String) {
        assertThat(service.findChapters(text = text)).isEmpty()
    }

    @Test
    fun `a mapped sub-topic decides the sections, with the one the text is about first`() {
        fun find(text: String) = numbers(service.findChapters(text, "Pharmacological Therapies", "beta blockers"))

        assertThat(find("")).containsExactly("pharmacology 4.12", "pharmacology 4.14")
        assertThat(find("A client takes propranolol and has asthma.")).containsExactly("pharmacology 4.14", "pharmacology 4.12")
        assertThat(find("A client takes metoprolol.")).containsExactly("pharmacology 4.12", "pharmacology 4.14")
    }

    @Test
    fun `a sub-topic is looked up in its own category, or in any when none is named`() {
        fun find(topic: String?) = numbers(service.findChapters(topic = topic, subtopic = "Tuberculosis", limit = 1))

        assertThat(find("Safety and Infection Control")).containsExactly("skills 4.2")
        assertThat(find("Pharmacological and Parenteral Therapies")).containsExactly("pharmacology 3.19")
        assertThat(find(null)).isNotEmpty
        assertThat(find("Any")).isNotEmpty
    }

    @Test
    fun `a sub-topic the books do not cover gives nothing, whatever the text`() {
        assertThat(service.findChapters("digoxin toxicity", "Physiological Adaptation", "Shock")).isEmpty()
        assertThat(service.findPassages("", "Physiological Adaptation", "Burns")).isEmpty()
    }

    @Test
    fun `a category alone gives its overview`() {
        val overview = service.overview("Pharmacological and Parenteral Therapies")

        assertThat(numbers(overview)).containsExactly("pharmacology 2.5", "pharmacology 1.10")
        assertThat(service.findChapters(topic = "Pharmacological Therapies")).isEqualTo(overview)
        assertThat(service.overview("Cardiology")).isEmpty()
        assertThat(service.findChapters()).isEmpty()
    }

    @Test
    fun `a source line names its section`() {
        val cited = service.findCited("OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides")

        assertThat(cited).isEqualTo(
            TextbookChapter(
                "pharmacology", "Nursing Pharmacology 3e", "6.7 Cardiac Glycosides",
                "chapter-099-slug-6-7-cardiac-glycosides.xhtml"
            )
        )
        assertThat(service.findCited("OpenRN Nursing Pharmacology 3e")).isNull()
        assertThat(service.findCited("Some other book, 6.7 Cardiac Glycosides")).isNull()
    }

    @ParameterizedTest
    @CsvSource(
        delimiter = '|',
        value = [
            "OpenRN Nursing Pharmacology, 9.4 Antidiabetics|pharmacology|9.4 Antidiabetics",
            "OpenRN Nursing Advanced Skills, 1.7 Specialized Infusions|advancedskills|1.6 Specialized Infusions",
            "OpenRN Nursing Pharmacology, 10.10 Anesthetics|pharmacology|10.11 Anesthetics",
            "OpenRN Nursing Pharmacology, 1.8 Medication Types|pharmacology|1.8 Types of Medications",
            "OpenRN Nursing Pharmacology, 5.10 Beta-2 Agonist|pharmacology|5.10 Beta-2 Agonists",
            "OpenRN Nursing Pharmacology, 6.3 Common Cardiac Disorders|pharmacology|6.3 Common Cardiovascular Disorders",
            "OpenRN Nursing Advanced Skills, 2.2 Basic Concepts of IV Push Medication|advancedskills|2.2 Basic Concepts",
            "OpenRN Nursing Advanced Skills, 3.2 Basic Concepts|advancedskills|3.2 Basic Concepts"
        ]
    )
    fun `a source line from a replaced edition finds the same section in the new one`(
        source: String, book: String, title: String
    ) {
        val cited = checkNotNull(service.findCited(source))

        assertThat(cited.bookKey to cited.title).isEqualTo(book to title)
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            // Sections the new edition lacks, though their numbers are still in use.
            "OpenRN Nursing Pharmacology, 1.10 Medication Safety",
            "OpenRN Nursing Pharmacology, 1.11 Preparing for Administration",
            "OpenRN Nursing Advanced Skills, 1.6 Documentation for IV Initiation",
            // These books' names are everyday phrases.
            "OpenStax Medical-Surgical Nursing: Health Alterations, 5.8 Heart Failure",
            "Lippincott Nursing Health Promotion, 19.3 Hemorrhage"
        ]
    )
    fun `a source line that names no section of these books finds none`(source: String) {
        assertThat(service.findCited(source)).isNull()
    }

    @Test
    fun `a passage is whole paragraphs about the terms, within the limit`() {
        val passage = service.findPassages("digoxin toxicity halos", limit = 1, maxChars = 900).single()

        assertThat(passage.chapter.title).isEqualTo("6.7 Cardiac Glycosides")
        assertThat(passage.text).containsIgnoringCase("toxicity").hasSizeLessThanOrEqualTo(900)
    }

    @Test
    fun `a paragraph longer than the limit is cut at the end of a sentence`() {
        val passage = service.findPassages("digoxin toxicity", limit = 1, maxChars = 150).single()

        assertThat(passage.text).hasSizeLessThanOrEqualTo(150).endsWith(".")
    }

    @Test
    fun `with nothing to match but the section itself, excerpts vary`() {
        val excerpts = (1..30).map {
            service.findPassages(topic = "Safety and Infection Control", subtopic = "Restraints").single().text
        }

        assertThat(excerpts.toSet()).hasSizeGreaterThan(1)
        assertThat(excerpts).allSatisfy { assertThat(it).isNotBlank.hasSizeLessThanOrEqualTo(1500) }
    }

    @Test
    fun `a scenario comes from the same book and chapter`() {
        val pressureInjuries = service.findChapters(subtopic = "Pressure Injuries").first()
        val scenario = checkNotNull(service.scenarioFor(pressureInjuries, maxChars = 800))

        assertThat(scenario.chapter.bookKey).isEqualTo("fundamentals")
        assertThat(scenario.chapter.title).startsWith("10.")
        assertThat(scenario.text).isNotBlank.hasSizeLessThanOrEqualTo(800)
        // Chapter 1 of the management book has no scenario.
        val none = checkNotNull(service.findCited("Nursing Management and Professional Concepts 2e, 1.1 Overview of Management and Professional Issues"))
        assertThat(service.scenarioFor(none)).isNull()
    }

    @Test
    fun `every catalogue sub-topic and health topic has an entry in the map`() {
        val map: Map<String, TopicRefs> =
            jacksonObjectMapper().readValue(javaClass.getResource("/textbook/topics.json")!!)
        val categories = ReadinessScoreService.NCLEX_WEIGHTS.keys.map(::practiceTopicName)

        assertThat(categories).hasSize(8)
        categories.forEach { category ->
            val names = SubtopicCatalogue.namesFor(category)
            assertThat(names).isNotEmpty
            assertThat(map.getValue(category).subtopics.keys.map(::subtopicKey)).containsAll((names + ContentCatalogue.HEALTH_TOPICS[category].orEmpty()).map(::subtopicKey))
        }
    }

    @Test
    fun `every section is found again from the way a source names it`() {
        assertThat(service.chapters).allSatisfy {
            assertThat(it.citation.length).isLessThanOrEqualTo(255)
            assertThat(service.findCited(it.citation)).isEqualTo(it)
        }
    }

    @Test
    fun `a calculation example is a method section of the math chapter`() {
        repeat(50) {
            val example = service.calculationExample()
            assertThat(example.chapter.bookKey).isEqualTo("skills")
            assertThat(example.chapter.title).matches("5\\.(6|7|8|9|10|11|12|14|15|16|17) .*")
            assertThat(example.text.length).isBetween(500, 1500)
        }
    }

    @Test
    fun `text that only repeats the section title gets the start of the section`() {
        val passages = List(20) { service.findPassages(text = "What does OpenRN say about schizophrenia?", limit = 1).single() }
        assertThat(passages.distinct()).hasSize(1)
        assertThat(passages.first().chapter.title).isEqualTo("11.3 Schizophrenia")
    }

    @Test
    fun `lists only the sub-topics the books cover`() {
        assertThat(service.subtopics("Physiological Adaptation")).contains("Sepsis").doesNotContain("Burns")
        assertThat(service.subtopics("Not a category")).isEmpty()
    }

    @Test
    fun `case study topics find their section, or nothing when the books don't cover them`() {
        fun titleFor(topic: String) = service.findChapters(subtopic = topic, limit = 1).firstOrNull()?.title
        assertThat(titleFor("Hypertensive Crisis")).isEqualTo("6.10 Antihypertensives")
        assertThat(titleFor("Falls in Older Adults")).isEqualTo("5.6 Preventing Falls")
        assertThat(titleFor("Postpartum Hemorrhage")).isEqualTo("19.3 Hemorrhage")
        assertThat(titleFor("Burns")).isNull()
        assertThat(titleFor("Heat Stroke")).isNull()
    }

    @Test
    fun `each non-insulin diabetes drug gets the part of the section on it or on its kind`() {
        val kinds = SubtopicCatalogue.catalogueDrugsIn("Non-Insulin Diabetes Drugs").associateWith { it } +
            mapOf(
                "semaglutide" to "GLP-1 receptor agonists", "tirzepatide" to "GLP-1 receptor agonists",
                "empagliflozin" to "SGLT-2"
            )
        assertThat(kinds).hasSize(9)

        for ((drug, expected) in kinds) {
            val passage = service.findPassages(
                text = drug, topic = SubtopicCatalogue.PHARMACOLOGY, subtopic = "Non-Insulin Diabetes Drugs", limit = 1
            ).single()

            assertThat(passage.chapter.title).isEqualTo("9.4 Antidiabetics")
            assertThat(passage.text).describedAs(drug).containsIgnoringCase(expected)
        }
    }

    @Test
    fun `a drug's class is the one that lists it most fully`() {
        assertThat(SubtopicCatalogue.classOf("insulin glargine")).isEqualTo("Insulin")
        assertThat(SubtopicCatalogue.classOf("diphenoxylate-atropine")).isEqualTo("GI Tract")
        assertThat(SubtopicCatalogue.classOf("oxytocin")).isNull()
        assertThat(SubtopicCatalogue.catalogueDrugsIn("antiarrhythmics"))
            .containsExactlyInAnyOrder("amiodarone", "digoxin", "adenosine", "atropine", "lidocaine")
        assertThat(SubtopicCatalogue.catalogueDrugsIn("Insulin")).contains("insulin glargine", "insulin lispro")
    }

    private fun results(query: String, limit: Int = 20) = service.search(query, limit).results

    private fun searched(query: String) = results(query).map { "${it.bookKey} ${it.title.substringBefore(' ')}" }

    @Test
    fun `search finds a section by a half-typed last word, title matches first`() {
        assertThat(searched("digoxin")).first().isEqualTo("pharmacology 6.7")
        assertThat(searched("digox")).isEqualTo(searched("digoxin"))
        assertThat(searched("cardiac glyco")).first().isEqualTo("pharmacology 6.7")

        val pressure = results("blood pressure")
        assertThat(pressure).hasSize(20)
        assertThat(pressure.first().title).containsIgnoringCase("blood pressure")
    }

    @Test
    fun `search needs every word, in any of its forms`() {
        assertThat(results("digoxin zzzz")).isEmpty()
        assertThat(results("zzzz")).isEmpty()
        assertThat(results("?!")).isEmpty()
        // Only the last word may be half typed, and only from three letters.
        assertThat(results("digox toxicity")).isEmpty()
        assertThat(results("toxicity di")).hasSizeLessThan(results("toxicity dig").size)
        assertThat(searched("arrhythmias")).isEqualTo(searched("dysrhythmia"))
        // While an ending is being typed.
        assertThat(searched("bleedin")).isNotEmpty
    }

    @Test
    fun `search counts the words the other index leaves out`() {
        assertThat(results("care plan")).isNotEmpty
        assertThat(results("patient")).hasSize(20)
        assertThat(results("vitamin k")).isNotEmpty.allSatisfy { assertThat(it.matches).isNotEmpty }
        assertThat(results("the")).hasSize(20)
    }

    @Test
    fun `a snippet is plain text around the match, cut between words`() {
        val results = results("digoxin toxicity")
        assertThat(results).isNotEmpty.allSatisfy {
            assertThat(it.snippet.length).isBetween(80, 162)
            assertThat(it.snippet).doesNotContain("\n")
            assertThat(it.matches).isNotEmpty.allSatisfy { word -> assertThat(it.snippet).contains(word) }
        }
        val first = results.first()
        assertThat(first.snippet).containsIgnoringCase("digoxin")
        assertThat(first.matches.map { it.lowercase() }).isSubsetOf("digoxin", "toxicity")
    }

    @ParameterizedTest
    @CsvSource(
        delimiter = '|',
        value = [
            "heart|healthalterations 5.8",
            "pain|fundamentals 11.3",
            "ace|mentalhealth 15.2",
            "cardiovascular assessment|skills 9.3",
            "vitamin k|healthalterations 3.2",
            "beta agonist|pharmacology 5.10",
            "beta 2 agonists|pharmacology 5.10",
            "digoxin|pharmacology 6.7",
            "digox|pharmacology 6.7",
            "blood pressure|skills 3.2",
            "hepatitis b|healthalterations 11.15"
        ]
    )
    fun `search puts the likeliest section first`(query: String, expected: String) {
        assertThat(searched(query)).first().isEqualTo(expected)
    }

    @ParameterizedTest
    @ValueSource(strings = ["heart", "pain", "ace"])
    fun `search ranks the word as typed above a longer one`(query: String) {
        // A section without the word, or its plural, is marked with a longer one.
        val asTyped = results(query, limit = 1000).map { result ->
            result.matches.any { it.lowercase() == query || it.lowercase() == "${query}s" }
        }

        assertThat(asTyped).contains(true, false).isEqualTo(asTyped.sortedDescending())
    }

    @ParameterizedTest
    @ValueSource(strings = ["beta", "beta 2", "beta-2", "beta2", "beta agonist", "beta 2 agonists", "Beta-2 Agonists"])
    fun `search finds a numbered name however it is written`(query: String) {
        assertThat(searched(query).take(3)).contains("pharmacology 4.13")
    }

    @Test
    fun `search finds the names that start with alpha`() {
        assertThat(searched("alpha").take(3)).contains("pharmacology 4.8", "pharmacology 4.9")
        assertThat(searched("alpha 2 agonist")).first().isEqualTo("pharmacology 4.10")
    }

    @Test
    fun `search marks a numbered name as the page splits it`() {
        // However it is written, the whole name, or its two words, is marked.
        val marked = results("beta 2", limit = 1000).flatMap { it.matches }.map { it.lowercase() }

        assertThat(marked).contains("beta-2")
        assertThat(marked).allSatisfy { assertThat(it).matches("beta([- ]?2)?|2") }
    }

    @Test
    fun `search seeks and marks a letter or a number`() {
        fun marked(query: String) = results(query).first().matches.map { it.lowercase() }

        assertThat(marked("vitamin k")).contains("k")
        assertThat(marked("hepatitis b")).contains("b")
        assertThat(marked("type 2 diabetes")).contains("2")
        assertThat(marked("nursing assessment")).contains("nursing", "assessment")
    }

    @ParameterizedTest
    @CsvSource(
        "flumazanil, flumazenil",
        "digoxen, digoxin",
        "metropolol, metoprolol",
        "pnuemonia, pneumonia",
        "neumonia, pneumonia",
        "hypertention, hypertension",
        "hypotention, hypotension",
        "hydralizine, hydralazine",
        "diabetis, diabetes",
        // Known terms that the books have do not stand in the way.
        "warfrin, warfarin",
        "schizofrenia, schizophrenia",
        "ibuprophen, ibuprofen"
    )
    fun `search looks for the closest spelling of a misspelt word, and says so`(typed: String, meant: String) {
        val search = service.search(typed)

        assertThat(search.correctedTo).isEqualTo(meant)
        assertThat(search.notFound).containsExactly(typed)
        assertThat(search.results).isEqualTo(results(meant))
    }

    @ParameterizedTest
    @CsvSource(
        delimiter = '|',
        value = [
            "digoxen toxicity|digoxin toxicity|digoxen",
            "Digoxen's  Toxicity?|digoxin's  Toxicity?|Digoxen",
            "pnuemonia, hypertention|pneumonia, hypertension|pnuemonia hypertention"
        ]
    )
    fun `a correction changes only the words the books lack`(typed: String, corrected: String, replaced: String) {
        val search = service.search(typed)

        assertThat(search.correctedTo).isEqualTo(corrected)
        assertThat(search.notFound).isEqualTo(replaced.split(' '))
        assertThat(search.results).isNotEmpty
    }

    @ParameterizedTest
    @ValueSource(strings = ["digoxin", "digox", "digoxin toxicity", "cardiac glyco", "beta 2"])
    fun `a query the books have is not corrected`(query: String) {
        val search = service.search(query)

        assertThat(search.results).isNotEmpty
        assertThat(search.correctedTo).isNull()
        assertThat(search.notFound).isEmpty()
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            // Real terms the books lack, and one half typed.
            "achalasia", "otosclerosis", "achalas", "bronchiectasis", "sugammadex", "hypolipidemia", "hyperalbuminemia",
            "dilantin", "pentobarbital", "triazolam", "hypocapnia", "clorazepa",
            // Forms of such terms.
            "fibromas", "lobotomies", "choreas",
            // As close to such a term as to a word of the books, or closer.
            "lactlose", "gastectomy",
            // As close to one word as to another.
            "hearr",
            "ulser",
            // Too short, not only letters, or with a word that has no respelling.
            "zzzz", "digoxin zzzz", "digoxen zzzz", "xqzt", "12345", "digox1n",
            // Each word is found once respelt, but in no section together.
            "flumazanil schizofrenia"
        ]
    )
    fun `search does not guess`(query: String) {
        assertThat(service.search(query)).isEqualTo(TextbookSearch(emptyList()))
    }

    private companion object {
        val service = sharedTextbooks
    }
}
