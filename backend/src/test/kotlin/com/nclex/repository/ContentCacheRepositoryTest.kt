package com.nclex.repository

import com.nclex.model.ContentCache
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
// The refresh job calls the repository with no transaction open, so the test must not supply one.
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class ContentCacheRepositoryTest {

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
            registry.add("spring.flyway.enabled") { "true" }
            registry.add("spring.jpa.hibernate.ddl-auto") { "validate" }
        }
    }

    @Autowired private lateinit var repository: ContentCacheRepository

    @Test
    fun `deleteExpired works outside a transaction`() {
        repository.deleteAll()
        val now = Instant.now()
        repository.save(ContentCache(contentKey = "old", source = "rxnorm", expiresAt = now.minusSeconds(60)))
        repository.save(ContentCache(contentKey = "new", source = "rxnorm", expiresAt = now.plusSeconds(60)))

        assertThat(repository.findUnexpiredKeys(listOf("old", "new", "none"), now)).containsExactly("new")
        assertThat(repository.deleteExpired(now)).isEqualTo(1)
        assertThat(repository.findAll().map { it.contentKey }).containsExactly("new")
    }

    @Test
    fun `deleteKeysNotIn works outside a transaction and keeps the listed keys`() {
        repository.deleteAll()
        val expiresAt = Instant.now().plusSeconds(60)
        for (key in listOf("rxnorm:warfarin", "medlineplus:Falls", "rxnorm:insulin", "planted")) {
            repository.save(ContentCache(contentKey = key, source = "rxnorm", expiresAt = expiresAt))
        }

        assertThat(repository.deleteKeysNotIn(listOf("rxnorm:warfarin", "medlineplus:Falls", "rxnorm:absent")))
            .isEqualTo(2)
        assertThat(repository.findAll().map { it.contentKey })
            .containsExactlyInAnyOrder("rxnorm:warfarin", "medlineplus:Falls")
    }
}
