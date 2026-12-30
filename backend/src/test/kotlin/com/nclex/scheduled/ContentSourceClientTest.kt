package com.nclex.scheduled

import com.nclex.scheduled.FakeContentSources.Companion.classes
import com.nclex.scheduled.FakeContentSources.Companion.drugClass
import com.nclex.scheduled.FakeContentSources.Companion.label
import com.nclex.scheduled.FakeContentSources.Companion.labels
import com.nclex.scheduled.FakeContentSources.Reply
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test

/** How the catalogue's entry for a drug changes what is asked for and accepted. */
class ContentSourceClientTest {

    private val sources = FakeContentSources()
    private val client = sources.client()

    @AfterEach
    fun stop() = sources.stop()

    private fun genericName(drug: String) = client.fetch("fda_labels", drug)["generic_name"]

    private fun searches() = sources.requests.map { it.query.getValue("search") }

    private val fuller = mapOf("indications_and_usage" to listOf("a"), "contraindications" to listOf("b"))

    private fun answerClasses(byName: Map<String, String>) {
        sources.override = {
            val name = it.query.getValue("drugName")
            val found = byName[name]
            Reply(body = if (found == null) classes() else classes(drugClass(found, name)))
        }
    }

    @Test
    fun `a drug with several uses is searched for by the one it is taught for`() {
        sources.override = { Reply(body = labels(label("ADENOSINE"))) }

        assertThat(genericName("adenosine")).isEqualTo("ADENOSINE")
        assertThat(searches().single()).contains("indications_and_usage:\"supraventricular tachycardia\"")
    }

    @Test
    fun `a route is searched for, and only a label with that route is taken`() {
        sources.override = {
            Reply(
                body = labels(
                    label("BECLOMETHASONE NASAL", routes = listOf("NASAL"), sections = fuller),
                    label("BECLOMETHASONE", routes = listOf("RESPIRATORY (INHALATION)"))
                )
            )
        }

        assertThat(genericName("beclomethasone")).isEqualTo("BECLOMETHASONE")
        assertThat(searches().single()).isEqualTo(
            "openfda.generic_name:\"beclomethasone\" AND openfda.route:\"RESPIRATORY (INHALATION)\"" +
                " AND openfda.product_type:\"HUMAN PRESCRIPTION DRUG\""
        )
    }

    @Test
    fun `a combination takes only a label with all its ingredients and no others`() {
        sources.override = {
            Reply(
                body = labels(
                    label("AMOXICILLIN", sections = fuller),
                    label("AMOXICILLIN, CLARITHROMYCIN, CLAVULANATE", listOf("A", "B", "C"), sections = fuller),
                    label("AMOXICILLIN AND CLAVULANATE POTASSIUM", listOf("AMOXICILLIN", "CLAVULANATE POTASSIUM"))
                )
            )
        }

        assertThat(genericName("amoxicillin-clavulanate")).isEqualTo("AMOXICILLIN AND CLAVULANATE POTASSIUM")
        assertThat(searches().single())
            .startsWith("openfda.generic_name:\"amoxicillin\" AND openfda.generic_name:\"clavulanate\" AND ")
    }

    @Test
    fun `amphetamine salts are a label of four`() {
        val salts = listOf(
            "DEXTROAMPHETAMINE SACCHARATE", "AMPHETAMINE ASPARTATE",
            "DEXTROAMPHETAMINE SULFATE", "AMPHETAMINE SULFATE"
        )
        sources.override = { Reply(body = labels(label(salts.joinToString(", "), salts))) }

        assertThat(genericName("amphetamine salts")).isEqualTo(salts.joinToString(", "))
    }

    @Test
    fun `a drug outside the catalogue is a plain name`() {
        assertThat(genericName("zzz")).isEqualTo("ZZZ TARTRATE")
        assertThat(searches().single())
            .isEqualTo("openfda.generic_name:\"zzz\" AND openfda.product_type:\"HUMAN PRESCRIPTION DRUG\"")
    }

    @Test
    fun `a combination has the classes of all its ingredients, once each`() {
        answerClasses(mapOf("sacubitril" to "Neprilysin Inhibitor", "valsartan" to "Angiotensin 2 Receptor Blocker"))

        val data = client.fetch("rxnorm", "sacubitril/valsartan")

        assertThat(data["drug"]).isEqualTo("sacubitril/valsartan")
        assertThat(data["drugClasses"]).isEqualTo(listOf("Neprilysin Inhibitor", "Angiotensin 2 Receptor Blocker"))
    }

    @Test
    fun `a combination fails only when no ingredient has a class`() {
        answerClasses(mapOf("valsartan" to "Angiotensin 2 Receptor Blocker"))
        assertThat(client.fetch("rxnorm", "sacubitril/valsartan")["drugClasses"])
            .isEqualTo(listOf("Angiotensin 2 Receptor Blocker"))

        answerClasses(emptyMap())
        assertThatThrownBy { client.fetch("rxnorm", "sacubitril/valsartan") }
            .isInstanceOf(ContentSourceException::class.java)
    }

    @Test
    fun `RxNorm is asked by its own name for a drug`() {
        answerClasses(mapOf("vitamin B12" to "Vitamin B12"))

        assertThat(client.fetch("rxnorm", "cyanocobalamin"))
            .isEqualTo(mapOf("drug" to "cyanocobalamin", "drugClasses" to listOf("Vitamin B12")))
    }
}
