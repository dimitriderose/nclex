package com.nclex.scheduled

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.boot.env.YamlPropertySourceLoader
import org.springframework.core.io.ClassPathResource
import org.springframework.mock.env.MockEnvironment
import org.springframework.scheduling.annotation.Scheduled
import kotlin.reflect.KClass

/** application.yml must use the keys the @Scheduled annotations read. */
class SchedulingPropertiesTest {

    // A MockEnvironment has no system variables, so only the file's defaults apply.
    private val environment = MockEnvironment().also { env ->
        YamlPropertySourceLoader().load("application", ClassPathResource("application.yml"))
            .forEach { env.propertySources.addLast(it) }
    }

    private fun cron(type: KClass<*>): String {
        val scheduled = type.java.declaredMethods.firstNotNullOf { it.getAnnotation(Scheduled::class.java) }
        return environment.resolveRequiredPlaceholders(scheduled.cron)
    }

    @Test
    fun `the cache refresh runs nightly unless CACHE_REFRESH_CRON says otherwise`() {
        assertThat(cron(ContentCacheRefreshService::class)).isEqualTo("0 30 2 * * *")

        environment.setProperty("CACHE_REFRESH_CRON", "-")

        assertThat(cron(ContentCacheRefreshService::class)).isEqualTo(Scheduled.CRON_DISABLED)
    }

    @Test
    fun `old audit rows are deleted nightly, apart from the other jobs, unless AUDIT_LOG_CRON says otherwise`() {
        assertThat(cron(AuditLogExpiryJob::class)).isEqualTo("0 30 3 * * *")
        assertThat(environment.resolveRequiredPlaceholders("\${nclex.audit-log.retention-days}")).isEqualTo("90")

        environment.setProperty("AUDIT_LOG_CRON", "-")

        assertThat(cron(AuditLogExpiryJob::class)).isEqualTo(Scheduled.CRON_DISABLED)
    }

    @Test
    fun `ANSWER_CHECK_INTERVAL_MS reaches the answer check job`() {
        val scheduled = BankAnswerCheckJob::class.java.declaredMethods
            .firstNotNullOf { it.getAnnotation(Scheduled::class.java) }
        assertThat(environment.resolveRequiredPlaceholders(scheduled.fixedDelayString)).isEqualTo("60000")

        environment.setProperty("ANSWER_CHECK_INTERVAL_MS", "5000")

        assertThat(environment.resolveRequiredPlaceholders(scheduled.fixedDelayString)).isEqualTo("5000")
        assertThat(environment.resolveRequiredPlaceholders(scheduled.initialDelayString)).isEqualTo("5000")
    }

    @Test
    fun `READINESS_SNAPSHOT_CRON reaches the snapshot job`() {
        environment.setProperty("READINESS_SNAPSHOT_CRON", "0 30 5 * * *")

        assertThat(cron(ReadinessSnapshotService::class)).isEqualTo("0 30 5 * * *")
    }
}
