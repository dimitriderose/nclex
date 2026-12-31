package com.nclex.question

import com.nclex.repository.DrugCount
import com.nclex.repository.GeneratedQuestionRepository
import io.mockk.every
import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class DrugRotationTest {

    private val saved = ConcurrentHashMap<String, Long>()
    private val repository: GeneratedQuestionRepository = mockk {
        every { countByDrug(any()) } answers {
            val asked = firstArg<Collection<String>>()
            saved.filterKeys { it in asked }.map { (name, count) ->
                object : DrugCount {
                    override val drug = name
                    override val total = count
                }
            }
        }
    }
    private val rotation = DrugRotation(repository)
    private val drugs = (1..9).map { "drug$it" }

    private fun save(drug: String) {
        saved.merge(drug, 1L, Long::plus)
        rotation.release(drug)
    }

    @Test
    fun `there is nothing to pick from no drugs`() {
        assertThat(rotation.pick(emptyList())).isNull()
    }

    @Test
    fun `the drug with the fewest saved questions is picked`() {
        drugs.forEach { saved[it] = 3 }
        saved["drug4"] = 2

        assertThat(rotation.pick(drugs)).isEqualTo("drug4")
    }

    @Test
    fun `ties are broken at random`() {
        val first = List(50) { DrugRotation(repository).pick(drugs) }

        assertThat(first.distinct()).hasSizeGreaterThan(1)
    }

    @Test
    fun `eighteen saved questions give each of nine drugs two`() {
        repeat(18) { save(rotation.pick(drugs)!!) }

        assertThat(saved).hasSize(9)
        assertThat(saved.values).containsOnly(2L)
    }

    @Test
    fun `a drug that never saves does not block the others`() {
        repeat(90) {
            val drug = rotation.pick(drugs)!!
            if (drug != "drug1") save(drug)
        }

        assertThat(saved.values.sum()).isGreaterThanOrEqualTo(79)
    }

    @Test
    fun `picks made at the same time differ`() {
        val pool = Executors.newFixedThreadPool(drugs.size)
        try {
            val picks = pool.invokeAll(drugs.map { java.util.concurrent.Callable { rotation.pick(drugs) } })
                .map { it.get() }

            assertThat(picks).containsExactlyInAnyOrderElementsOf(drugs)
        } finally {
            pool.shutdown()
        }
    }

    @Test
    fun `saving a drug that was not picked here counts for nothing`() {
        rotation.release("drug1")
        val pair = listOf("drug1", "drug2")

        assertThat(List(2) { rotation.pick(pair) }).containsExactlyInAnyOrderElementsOf(pair)
    }

    @Test
    fun `saving one of two picks leaves the other counted`() {
        rotation.pick(listOf("drug1"))
        rotation.pick(listOf("drug1"))
        rotation.release("drug1")

        assertThat(rotation.pick(listOf("drug1", "drug2"))).isEqualTo("drug2")
    }

    @Test
    fun `a failed count leaves the picks made here to go by`() {
        every { repository.countByDrug(any()) } throws RuntimeException("DB error")

        val picks = List(9) { rotation.pick(drugs) }

        assertThat(picks).containsExactlyInAnyOrderElementsOf(drugs)
    }
}
