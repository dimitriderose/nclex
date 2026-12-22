package com.nclex.studyplan

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.ValueSource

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

    @ParameterizedTest
    @CsvSource(
        "A client is prescribed sacubitril/valsartan.,Heart Failure",
        "A client is prescribed Sacubitril - Valsartan.,Heart Failure",
        "A client is prescribed sacubitril and valsartan.,Heart Failure",
        "A client is prescribed sacubitril.,Heart Failure",
        "A client is prescribed valsartan.,ARBs",
        "A client is taking oral vancomycin.,Anaerobic and C. diff Coverage",
        "A client has a vancomycin infusion.,Glycopeptides and Lipopeptides",
        "A client took diphenoxylate-atropine.,GI Tract",
        "A client took diphenoxylate / atropine.,GI Tract",
        "A client took diphenoxylate.,GI Tract",
        "A client with bradycardia is given atropine.,Antiarrhythmics",
        "A client takes levodopa-carbidopa.,Alzheimer's and Parkinson's",
        "A client takes carbidopa/levodopa.,Alzheimer's and Parkinson's",
        "A client takes levodopa.,Alzheimer's and Parkinson's",
        "An infusion of piperacillin/tazobactam is started.,Penicillins",
        "An infusion of piperacillin is started.,Penicillins",
        "A client receives imipenem and cilastatin.,Carbapenems and Monobactams",
        "A client receives imipenem.,Carbapenems and Monobactams"
    )
    fun `the longest name wins, however a combination is written`(stem: String, drugClass: String) {
        assertThat(matcher.classOf(stem)).isEqualTo(drugClass)
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "A client takes sacubitril/valsartan and losartan.",
            "A client on oral vancomycin also receives IV vancomycin.",
            "A client took diphenoxylate-atropine and was then given atropine."
        ]
    )
    fun `a combination beside a drug of another class is still ambiguous`(stem: String) {
        assertThat(matcher.classOf(stem)).isNull()
    }
}
