package com.nclex.annotations

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

/** A page has one bookmark row, whichever clientId a device sends for it. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-"])
@Testcontainers
class BookmarkSyncTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
        }
    }

    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var controller: AnnotationsController

    private fun newStudent(): UUID {
        val userId = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
        return userId
    }

    private fun sync(userId: UUID, vararg items: BookmarkSyncItem) =
        controller.syncBookmarks(
            BookmarkSyncRequest(items.toList()),
            MockHttpServletRequest().apply { setAttribute("userId", userId) }
        ).body!!.bookmarks

    private fun add(clientId: String, label: String = clientId) =
        BookmarkSyncItem("upsert", clientId, "book-1", 5, label)

    private fun remove(clientId: String) = BookmarkSyncItem("delete", clientId, "book-1", 5)

    private fun rows(userId: UUID) =
        jdbc.queryForList("SELECT client_id, label, deleted_at FROM bookmarks WHERE user_id = ?", userId)

    private fun assertOneLiveRow(userId: UUID, clientId: String, label: String) {
        val row = rows(userId).single()
        assertThat(row["client_id"]).isEqualTo(clientId)
        assertThat(row["label"]).isEqualTo(label)
        assertThat(row["deleted_at"]).isNull()
    }

    @Test
    fun `a page deleted and added again under a new id takes the new id`() {
        val userId = newStudent()
        sync(userId, add("first"))
        sync(userId, remove("first"))

        val returned = sync(userId, add("second"))

        assertThat(returned.single().clientId).isEqualTo("second")
        assertOneLiveRow(userId, "second", "second")
    }

    @Test
    fun `two devices bookmarking the same page share one row`() {
        val userId = newStudent()
        sync(userId, add("phone"))

        val returned = sync(userId, add("laptop"))

        assertThat(returned.single().clientId).isEqualTo("laptop")
        assertOneLiveRow(userId, "laptop", "laptop")
    }

    @Test
    fun `two ids for one new page in the same batch make one row`() {
        val userId = newStudent()

        val returned = sync(userId, add("phone"), add("laptop"))

        assertThat(returned.single().clientId).isEqualTo("laptop")
        assertOneLiveRow(userId, "laptop", "laptop")
    }

    @Test
    fun `a delete and a new id for the same page in one batch revive the row`() {
        val userId = newStudent()
        sync(userId, add("first"))

        sync(userId, remove("first"), add("second"))

        assertOneLiveRow(userId, "second", "second")
    }

    @Test
    fun `a bookmark added again under a new id can be deleted by that id`() {
        val userId = newStudent()
        sync(userId, add("first"))
        sync(userId, remove("first"))
        sync(userId, add("second"))

        sync(userId, remove("second"))

        assertThat(rows(userId).single()["deleted_at"]).isNotNull()
    }

    @Test
    fun `a late delete under the old id leaves the bookmark added again`() {
        val userId = newStudent()
        sync(userId, add("first"))
        sync(userId, remove("first"))
        sync(userId, add("second"))

        sync(userId, remove("first"))

        assertOneLiveRow(userId, "second", "second")
    }

    @Test
    fun `a delete of the old id after the new id in one batch deletes the page`() {
        val userId = newStudent()
        sync(userId, add("first"))

        sync(userId, add("second"), remove("first"))

        assertThat(rows(userId).single()["deleted_at"]).isNotNull()
    }
}
