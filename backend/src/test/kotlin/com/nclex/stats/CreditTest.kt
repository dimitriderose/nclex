package com.nclex.stats

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class CreditTest {

    @Test
    fun `credit is from 0 to 1, and full exactly when correct`() {
        assertThat(isValidCredit(1.0, true)).isTrue()
        assertThat(isValidCredit(0.0, false)).isTrue()
        assertThat(isValidCredit(2.0 / 3, false)).isTrue()
        for ((credit, correct) in listOf(0.5 to true, 1.0 to false, -0.1 to false, 1.1 to true, Double.NaN to false)) {
            assertThat(isValidCredit(credit, correct)).describedAs("$credit $correct").isFalse()
        }
    }

    @Test
    fun `an entry without a usable credit goes by correct`() {
        assertThat(entryCredit(mapOf("correct" to false, "credit" to 0.5))).isEqualTo(0.5)
        assertThat(entryCredit(mapOf("correct" to true))).isEqualTo(1.0)
        assertThat(entryCredit(mapOf("correct" to false, "score" to 0.5))).isEqualTo(0.0)
        for (bad in listOf<Any?>("0.5", 7, -1, null, 1)) {
            assertThat(entryCredit(mapOf("correct" to false, "credit" to bad))).describedAs("$bad").isEqualTo(0.0)
        }
        assertThat(entryCredit(mapOf("correct" to true, "credit" to 0.2))).isEqualTo(1.0)
    }

    @Test
    fun `shares add up to whole marks`() {
        var running = 0.0
        repeat(150) { running = addCredit(running, 1.0 / 3) }

        assertThat(running).isEqualTo(50.0)
        assertThat(List(10) { 0.1 }.sumCredit { it }).isEqualTo(1.0)
        assertThat(addCredit(0.5, 0.25)).isEqualTo(0.75)
        assertThat(marks(2.0)).isEqualTo(2)
        assertThat(marks(2.5)).isEqualTo(2.5)
    }
}
