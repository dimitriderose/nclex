package com.nclex.studyplan

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class DrugClassMatcherTest {
    private val matcher = DrugClassMatcher()

    @Test
    fun `finds the class of the drug in the stem, whatever its case`() {
        assertThat(matcher.classOf("Before giving Metoprolol, the nurse checks the apical pulse.")).isEqualTo("Beta-Blockers")
        assertThat(matcher.classOf("A client on insulin reports shakiness.")).isEqualTo("Insulin")
    }

    @Test
    fun `two drugs of one class still give that class`() {
        assertThat(matcher.classOf("The client is switched from lisinopril to enalapril.")).isEqualTo("ACE Inhibitors")
    }

    @Test
    fun `drugs from different classes are ambiguous`() {
        assertThat(matcher.classOf("A client takes metoprolol and furosemide.")).isNull()
    }

    @Test
    fun `matches whole words only`() {
        // Contains "epinephrine", which is listed; norepinephrine has no class in the list.
        assertThat(matcher.classOf("A norepinephrine infusion is started.")).isNull()
    }

    @Test
    fun `no listed drug gives no class`() {
        assertThat(matcher.classOf("Which task can be delegated?")).isNull()
    }
}
