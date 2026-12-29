package com.nclex.content

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class ContentCatalogueTest {

    private fun named(text: String) = ContentCatalogue.subjectsNamedIn(text)

    @Test
    fun `subjects are found as whole words or phrases, in any case, once, in the order named`() {
        assertThat(named("Nursing care for sepsis")).containsExactly("Sepsis")
        assertThat(named("Is HEART FAILURE made worse by Ibuprofen? (ibuprofen, c. diff infections)"))
            .containsExactly("Heart Failure", "ibuprofen", "C. diff Infections")
        assertThat(named("painful shockwave, aspirins, postpartum")).isEmpty()
        assertThat(named("")).isEmpty()
    }

    @Test
    fun `a name inside a longer one is left out unless it also stands alone`() {
        val names = listOf("failure", "heart failure", "heart")

        assertThat(ContentCatalogue.subjectsNamedIn("Heart failure", names)).containsExactly("heart failure")
        assertThat(ContentCatalogue.subjectsNamedIn("heart failure or renal failure", names))
            .containsExactly("heart failure", "failure")
    }

    @Test
    fun `insulin is stored as insulin glargine, which has a class of its own`() {
        assertThat(named("When is insulin glargine given?")).containsExactly("insulin glargine")
        assertThat(ContentCatalogue.DRUGS).doesNotContain("insulin")
    }
}
