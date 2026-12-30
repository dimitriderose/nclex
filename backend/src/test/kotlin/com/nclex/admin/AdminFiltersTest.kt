package com.nclex.admin

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class AdminFiltersTest {

    @Test
    fun `a CSV cell is quoted when it must be and never starts a formula`() {
        assertThat(csvCell("a@b.com")).isEqualTo("a@b.com")
        assertThat(csvCell("")).isEmpty()
        assertThat(csvCell("a,\"b\"@c.com")).isEqualTo("\"a,\"\"b\"\"@c.com\"")
        assertThat(csvCell("two\nlines")).isEqualTo("\"two\nlines\"")
        listOf("=", "+", "-", "@").forEach { assertThat(csvCell("${it}x")).isEqualTo("'${it}x") }
        assertThat(csvCell("=1,2")).isEqualTo("\"'=1,2\"")
    }
}
