package com.nclex.passkey

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.auth.JwtUtil
import com.nclex.scheduled.AccountDeletionJob
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.ResultActionsDsl
import org.springframework.test.web.servlet.request
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.sql.DriverManager
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private const val PASSWORD = "password123"
private const val REFUSED = "Could not sign in with that passkey."

/** Passkeys through the real application context, security chain, library and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-"])
@AutoConfigureMockMvc
@Testcontainers
class PasskeyIntegrationTest {

    companion object {
        // Static: the rate-limit buckets outlive each test instance.
        private var clients = 0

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

    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var json: ObjectMapper
    @Autowired private lateinit var job: AccountDeletionJob
    @Autowired private lateinit var jwtUtil: JwtUtil
    @Autowired private lateinit var transactions: PlatformTransactionManager

    private inner class Student(val email: String, var cookies: Array<Cookie>)

    // Each request comes from its own address unless a test says otherwise.
    private fun call(
        method: HttpMethod,
        url: String,
        body: Any? = null,
        cookies: Array<Cookie> = emptyArray(),
        ip: String = "10.1.${clients / 250}.${++clients % 250}"
    ): ResultActionsDsl = mvc.request(method, url) {
        header("X-Real-IP", ip)
        if (body != null) {
            contentType = MediaType.APPLICATION_JSON
            content = body as? String ?: json.writeValueAsString(body)
        }
        if (cookies.isNotEmpty()) cookie(*cookies)
    }

    private fun ResultActionsDsl.body(): JsonNode = json.readTree(andReturn().response.contentAsString)

    private fun ResultActionsDsl.ok(): ResultActionsDsl = andExpect { status { isOk() } }

    private fun register(): Student {
        val email = "${UUID.randomUUID()}@example.com"
        val result = call(HttpMethod.POST, "/api/auth/register", mapOf("email" to email, "password" to PASSWORD, "ageConfirmed" to true)).ok()
        return Student(email, result.andReturn().response.cookies)
    }

    private fun admin(): Student {
        val student = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", student.email)
        student.cookies = passwordLogin(student.email).ok().andReturn().response.cookies
        return student
    }

    private fun passwordLogin(email: String, password: String = PASSWORD) =
        call(HttpMethod.POST, "/api/auth/login", mapOf("email" to email, "password" to password))

    private fun userId(email: String): UUID =
        jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!

    private fun passkeyCount(email: String): Int = jdbc.queryForObject(
        "SELECT count(*) FROM webauthn_credentials WHERE user_id = ?", Int::class.java, userId(email)
    )!!

    private fun registrationOptions(student: Student, password: String = PASSWORD, label: String = "My phone") = call(
        HttpMethod.POST, "/api/account/passkeys/options",
        mapOf("currentPassword" to password, "label" to label), student.cookies
    )

    private fun finish(student: Student, ceremonyId: String, credential: Any, label: String = "My phone") = call(
        HttpMethod.POST, "/api/account/passkeys",
        mapOf("ceremonyId" to ceremonyId, "credential" to credential, "label" to label), student.cookies
    )

    private fun addPasskey(student: Student, key: SoftwareAuthenticator = SoftwareAuthenticator()): SoftwareAuthenticator {
        val options = registrationOptions(student).ok().body()
        finish(student, options["ceremonyId"].asText(), key.create(options["publicKey"])).ok()
        return key
    }

    private fun signInOptions(): JsonNode = call(HttpMethod.POST, "/api/auth/passkey/options").ok().body()

    private fun submit(options: JsonNode, credential: Any, ip: String? = null) = mapOf(
        "ceremonyId" to options["ceremonyId"].asText(), "credential" to credential
    ).let { body ->
        if (ip == null) call(HttpMethod.POST, "/api/auth/passkey/login", body)
        else call(HttpMethod.POST, "/api/auth/passkey/login", body, ip = ip)
    }

    private fun signIn(key: SoftwareAuthenticator): ResultActionsDsl {
        val options = signInOptions()
        return submit(options, key.get(options["publicKey"]))
    }

    private fun ResultActionsDsl.refused() = andExpect {
        status { isUnauthorized() }
        jsonPath("$.error") { value("UnauthorizedException") }
        jsonPath("$.message") { value(REFUSED) }
        cookie { doesNotExist("nclex_token") }
    }

    // The one refusal the app answers by telling the device to drop the passkey.
    private fun ResultActionsDsl.unknownPasskey() = andExpect {
        status { isUnauthorized() }
        jsonPath("$.error") { value("UnknownPasskeyException") }
        jsonPath("$.message") {
            value("That passkey is no longer on your account. Sign in with your password, then create a new one in Settings.")
        }
        cookie { doesNotExist("nclex_token") }
    }

    private fun ResultActionsDsl.invalid(message: String) = andExpect {
        status { isBadRequest() }
        jsonPath("$.message") { value(message) }
    }

    private fun me(cookies: Array<Cookie>) = call(HttpMethod.GET, "/api/auth/me", cookies = cookies).body()

    private fun refresh(cookies: Array<Cookie>) = call(HttpMethod.POST, "/api/auth/refresh", cookies = cookies)

    private fun passkeys(student: Student) =
        call(HttpMethod.GET, "/api/account/passkeys", cookies = student.cookies).ok().body()

    @Test
    fun `a passkey does not sign in an account that is waiting for approval`() {
        val student = register()
        val key = addPasskey(student)
        jdbc.update("UPDATE users SET approved_at = NULL WHERE email = ?", student.email)

        key.counter = 1
        signIn(key).andExpect {
            status { isForbidden() }
            jsonPath("$.error") { value("AccountAwaitingApprovalException") }
            cookie { doesNotExist("nclex_token") }
            cookie { doesNotExist("nclex_refresh") }
        }
    }

    @Test
    fun `a student adds a passkey and signs in with it`() {
        val student = register()
        val options = registrationOptions(student).ok().body()
        val publicKey = options["publicKey"]
        assertThat(publicKey["rp"]["id"].asText()).isEqualTo("localhost")
        assertThat(publicKey["rp"]["name"].asText()).isEqualTo("NCLEX Trainer")
        assertThat(publicKey["user"]["name"].asText()).isEqualTo(student.email)
        assertThat(publicKey["user"]["id"].asText()).isEqualTo(userHandle(userId(student.email)).base64Url)
        assertThat(publicKey["authenticatorSelection"]["residentKey"].asText()).isEqualTo("required")
        assertThat(publicKey["authenticatorSelection"]["userVerification"].asText()).isEqualTo("required")
        assertThat(publicKey["attestation"].asText()).isEqualTo("none")
        // ES256, EdDSA and RS256, in the order of preference.
        assertThat(publicKey["pubKeyCredParams"].map { it["alg"].asInt() }).containsExactly(-7, -8, -257)

        val key = SoftwareAuthenticator()
        finish(student, options["ceremonyId"].asText(), key.create(publicKey), "  My phone  ").ok()
            .andExpect { jsonPath("$.label") { value("My phone") } }

        val listed = passkeys(student)
        assertThat(listed).hasSize(1)
        assertThat(listed[0].fieldNames().asSequence().toSet()).containsExactlyInAnyOrder("id", "label", "createdAt", "lastUsedAt", "credentialId")
        assertThat(listed[0]["credentialId"].asText()).isEqualTo(key.credentialId)
        assertThat(listed[0]["lastUsedAt"].isNull).isTrue()

        val signInOptions = signInOptions()
        assertThat(signInOptions["publicKey"]["userVerification"].asText()).isEqualTo("required")
        assertThat(signInOptions["publicKey"].has("allowCredentials")).isFalse()

        key.counter = 7
        val cookies = submit(signInOptions, key.get(signInOptions["publicKey"])).ok()
            .andExpect { jsonPath("$.email") { value(student.email) } }
            .andReturn().response.cookies
        assertThat(me(cookies)["email"].asText()).isEqualTo(student.email)
        refresh(cookies).ok()
        assertThat(passkeys(student)[0]["lastUsedAt"].isNull).isFalse()
        assertThat(jdbc.queryForObject("SELECT sign_count FROM webauthn_credentials WHERE credential_id = ?", Long::class.java, key.credentialId))
            .isEqualTo(7)

        val audit = jdbc.queryForObject(
            "SELECT metadata::text FROM audit_log WHERE event_type = 'USER_LOGIN' AND user_id = ?", String::class.java, userId(student.email)
        )!!
        assertThat(json.readTree(audit)).isEqualTo(json.readTree("""{"method":"passkey"}"""))
    }

    @Test
    fun `adding a passkey needs the current password and excludes the ones already held`() {
        val student = register()
        registrationOptions(student, "wrongPassword").invalid("Current password is incorrect")

        val key = addPasskey(student)
        val excluded = registrationOptions(student).ok().body()["publicKey"]["excludeCredentials"]
        assertThat(excluded.map { it["id"].asText() }).containsExactly(key.credentialId)

        repeat(2) { registrationOptions(student, "wrongPassword") }
        registrationOptions(student).andExpect { status { isTooManyRequests() } }
    }

    @Test
    fun `a password reset removes the passkeys`() {
        val student = register()
        val key = addPasskey(student)
        val version = jdbc.queryForObject("SELECT token_version FROM users WHERE email = ?", Int::class.java, student.email)!!

        val token = jwtUtil.createPasswordResetToken(userId(student.email), version)
        call(HttpMethod.POST, "/api/auth/reset-password", mapOf("token" to token, "newPassword" to "newPassword123")).ok()

        assertThat(passkeyCount(student.email)).isZero()
        signIn(key).unknownPasskey()
    }

    @Test
    fun `a name that would be refused is refused before the device makes a passkey`() {
        val student = register()

        registrationOptions(student, label = "  ").invalid("Passkey name must be 1 to 60 characters")
        registrationOptions(student, label = "a\u202Eb").invalid("Passkey name can't contain hidden or control characters")
    }

    @Test
    fun `passkey management needs a signed-in student`() {
        call(HttpMethod.GET, "/api/account/passkeys").andExpect { status { isUnauthorized() } }
        call(HttpMethod.POST, "/api/account/passkeys/options", mapOf("currentPassword" to PASSWORD))
            .andExpect { status { isUnauthorized() } }
    }

    @Test
    fun `a ceremony answers only once, even after a failure`() {
        val student = register()
        val options = registrationOptions(student).ok().body()
        val id = options["ceremonyId"].asText()
        val bad = SoftwareAuthenticator(origin = "https://evil.example")
        finish(student, id, bad.create(options["publicKey"])).invalid("Couldn't create a passkey. Please try again.")
        finish(student, id, SoftwareAuthenticator().create(options["publicKey"]))
            .invalid("That took too long. Please try again.")
        finish(student, "unknown", SoftwareAuthenticator().create(options["publicKey"]))
            .invalid("That took too long. Please try again.")

        val key = addPasskey(student)
        val signIn = signInOptions()
        val answer = key.get(signIn["publicKey"])
        submit(signIn, answer).ok()
        submit(signIn, answer).refused()

        val second = signInOptions()
        key.tamperSignature = true
        submit(second, key.get(second["publicKey"])).refused()
        key.tamperSignature = false
        submit(second, key.get(second["publicKey"])).refused()

        // An answer to one challenge does not answer another.
        submit(signInOptions(), key.get(signInOptions()["publicKey"])).refused()
    }

    @Test
    fun `registration refuses a wrong origin, a wrong site and a missing user check`() {
        val student = register()
        val wrong = listOf(
            SoftwareAuthenticator(origin = "http://localhost:3001"),
            SoftwareAuthenticator(origin = "http://sub.localhost:3000"),
            SoftwareAuthenticator(rpId = "evil.example"),
            SoftwareAuthenticator().apply { userVerified = false }
        )
        for (key in wrong) {
            val options = registrationOptions(student).ok().body()
            finish(student, options["ceremonyId"].asText(), key.create(options["publicKey"]))
                .invalid("Couldn't create a passkey. Please try again.")
        }
        assertThat(passkeyCount(student.email)).isZero()
    }

    @Test
    fun `sign-in refuses anything that does not check out`() {
        val student = register()
        val key = addPasskey(student)
        val other = addPasskey(register())

        key.origin = "https://evil.example"
        signIn(key).refused()
        key.origin = "http://localhost:3000"
        key.rpId = "evil.example"
        signIn(key).refused()
        key.rpId = "localhost"
        key.userVerified = false
        signIn(key).refused()
        key.userVerified = true
        key.tamperSignature = true
        signIn(key).refused()
        key.tamperSignature = false

        // Someone else's account named in the answer, or none, or nonsense.
        val own = key.userHandle
        for (handle in listOf(other.userHandle, null, "AAAA", userHandle(UUID.randomUUID()).base64Url)) {
            key.userHandle = handle
            signIn(key).refused()
        }
        key.userHandle = own

        // A passkey that was never registered.
        signIn(SoftwareAuthenticator().apply { userHandle = own }).unknownPasskey()
        signIn(SoftwareAuthenticator().apply { userHandle = userHandle(UUID.randomUUID()).base64Url }).unknownPasskey()
        signIn(key).ok()
    }

    @Test
    fun `input that cannot be read is the sender's mistake`() {
        val student = register()
        for (url in listOf("/api/auth/passkey/login", "/api/account/passkeys")) {
            call(HttpMethod.POST, url, "{not json", student.cookies).andExpect { status { isBadRequest() } }
        }
        call(HttpMethod.DELETE, "/api/account/passkeys/not-an-id", cookies = student.cookies)
            .andExpect { status { isBadRequest() } }

        for (credential in listOf<Any?>(null, "text", emptyMap<String, Any>(), mapOf("id" to "!!", "type" to "public-key"))) {
            call(HttpMethod.POST, "/api/auth/passkey/login", mapOf("ceremonyId" to signInOptions()["ceremonyId"].asText(), "credential" to credential))
                .refused()
            val id = registrationOptions(register()).ok().body()["ceremonyId"].asText()
            finish(student, id, credential ?: "").andExpect { status { isBadRequest() } }
        }
        call(HttpMethod.POST, "/api/auth/passkey/login", emptyMap<String, Any>()).refused()
    }

    @Test
    fun `a registration belongs to one student and one password`() {
        val student = register()
        val other = register()
        val key = SoftwareAuthenticator()

        val options = registrationOptions(student).ok().body()
        finish(other, options["ceremonyId"].asText(), key.create(options["publicKey"]))
            .invalid("That took too long. Please try again.")

        val before = registrationOptions(student).ok().body()
        student.cookies = call(
            HttpMethod.PUT, "/api/account/password",
            mapOf("currentPassword" to PASSWORD, "newPassword" to "newPassword1"), student.cookies
        ).ok().andReturn().response.cookies
        finish(student, before["ceremonyId"].asText(), key.create(before["publicKey"]))
            .invalid("Couldn't create a passkey. Please try again.")
        assertThat(passkeyCount(student.email)).isZero()
        assertThat(passkeyCount(other.email)).isZero()
    }

    @Test
    fun `the same credential cannot be registered twice`() {
        val key = addPasskey(register())
        val other = register()
        val options = registrationOptions(other).ok().body()

        finish(other, options["ceremonyId"].asText(), key.create(options["publicKey"]))
            .invalid("Couldn't create a passkey. Please try again.")
    }

    @Test
    fun `a counter that does not move forward is refused`() {
        val key = addPasskey(register())
        // Passkeys that sync between devices keep no counter.
        signIn(key).ok()
        signIn(key).ok()

        key.counter = 5
        signIn(key).ok()
        signIn(key).refused()
        key.counter = 4
        signIn(key).refused()
        key.counter = 6
        signIn(key).ok()
    }

    // The first look for the passkey must not be what the checks after the lock then see.
    @Test
    fun `a sign-in that waited for the account sees what was saved meanwhile`() {
        val student = register()
        val key = addPasskey(student)
        fun signInBehind(change: String): ResultActionsDsl {
            val options = signInOptions()
            val answer = key.get(options["publicKey"])
            val pool = Executors.newSingleThreadExecutor()
            try {
                // Holds the account, as another sign-in or a rename does, and saves while this one waits.
                val pending = TransactionTemplate(transactions).execute {
                    jdbc.queryForList("SELECT id FROM users WHERE id = ? FOR UPDATE", userId(student.email))
                    val waiting = pool.submit(Callable { submit(options, answer) })
                    awaitLockWait()
                    jdbc.update("UPDATE webauthn_credentials SET $change WHERE credential_id = ?", key.credentialId)
                    waiting
                }!!
                return pending.get(10, TimeUnit.SECONDS)
            } finally {
                pool.shutdownNow()
            }
        }

        key.counter = 5
        signInBehind("sign_count = 9").refused()

        key.counter = 10
        signInBehind("device_name = 'Renamed'").ok()
        assertThat(passkeys(student)[0]["label"].asText()).isEqualTo("Renamed")
    }

    private fun awaitLockWait() {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        // On its own connection: a transaction sees one snapshot of pg_stat_activity.
        DriverManager.getConnection(postgres.jdbcUrl, postgres.username, postgres.password).use { connection ->
            val waiting = connection.prepareStatement("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'")
            while (waiting.executeQuery().run { next(); getInt(1) } == 0) {
                check(System.nanoTime() < deadline) { "The sign-in never waited for the account" }
                Thread.sleep(20)
            }
        }
    }

    @Test
    fun `deactivated and pending-deletion accounts are refused as with a password`() {
        val admin = admin()
        val student = register()
        val key = addPasskey(student)
        call(HttpMethod.POST, "/api/account/delete", mapOf("confirmEmail" to student.email), student.cookies).ok()

        fun sameRefusal(error: String) {
            val byPassword = passwordLogin(student.email).andExpect { status { isForbidden() } }.body()
            val byPasskey = signIn(key).andExpect {
                status { isForbidden() }
                cookie { doesNotExist("nclex_token") }
            }.body()
            assertThat(byPasskey["error"].asText()).isEqualTo(error)
            assertThat(byPasskey["message"]).isEqualTo(byPassword["message"])
        }
        sameRefusal("AccountPendingDeletionException")

        call(HttpMethod.POST, "/api/admin/users/${userId(student.email)}/soft-delete", cookies = admin.cookies).ok()
        sameRefusal("AccountPendingDeletionException")

        call(HttpMethod.POST, "/api/account/cancel-deletion", mapOf("email" to student.email, "password" to PASSWORD)).ok()
        sameRefusal("AccountDeactivatedException")
    }

    @Test
    fun `a passkey still works after the email changes`() {
        val student = register()
        val key = addPasskey(student)
        val email = "${UUID.randomUUID()}@example.com"
        call(HttpMethod.PUT, "/api/account/email", mapOf("currentPassword" to PASSWORD, "newEmail" to email), student.cookies).ok()

        signIn(key).ok().andExpect { jsonPath("$.email") { value(email) } }
    }

    @Test
    fun `a student renames and removes their own passkeys only`() {
        val student = register()
        val stranger = register()
        val key = addPasskey(student)
        val url = "/api/account/passkeys/${passkeys(student)[0]["id"].asText()}"

        call(HttpMethod.PATCH, url, mapOf("label" to "Mine"), stranger.cookies).andExpect { status { isNotFound() } }
        call(HttpMethod.DELETE, url, cookies = stranger.cookies).andExpect { status { isNotFound() } }

        call(HttpMethod.PATCH, url, mapOf("label" to " Work laptop "), student.cookies).ok()
            .andExpect { jsonPath("$.label") { value("Work laptop") } }
        call(HttpMethod.PATCH, url, mapOf("label" to "📱".repeat(60)), student.cookies).ok()
        for (label in listOf("", "   ", "‍", "a".repeat(61))) {
            call(HttpMethod.PATCH, url, mapOf("label" to label), student.cookies)
                .invalid("Passkey name must be 1 to 60 characters")
        }
        call(HttpMethod.PATCH, url, mapOf("label" to "a‮b"), student.cookies)
            .invalid("Passkey name can't contain hidden or control characters")

        signIn(key).ok()
        call(HttpMethod.DELETE, url, cookies = student.cookies).andExpect { status { isNoContent() } }
        assertThat(passkeys(student)).isEmpty()
        signIn(key).unknownPasskey()
    }

    @Test
    fun `a spent or unknown challenge says nothing about whether the passkey exists`() {
        val key = SoftwareAuthenticator().apply { userHandle = userHandle(UUID.randomUUID()).base64Url }
        val options = signInOptions()
        submit(options, key.get(options["publicKey"])).unknownPasskey()

        submit(options, key.get(options["publicKey"])).refused()
        val never = mapOf("ceremonyId" to "unknown", "credential" to key.get(options["publicKey"]))
        call(HttpMethod.POST, "/api/auth/passkey/login", never).refused()
    }

    @Test
    fun `a student can hold ten passkeys`() {
        val student = register()
        val pending = registrationOptions(student).ok().body()
        repeat(10) {
            jdbc.update(
                "INSERT INTO webauthn_credentials (user_id, credential_id, public_key) VALUES (?, ?, 'p')",
                userId(student.email), UUID.randomUUID().toString()
            )
        }
        val full = "You can have up to 10 passkeys. Delete one to create another."

        finish(student, pending["ceremonyId"].asText(), SoftwareAuthenticator().create(pending["publicKey"])).invalid(full)
        registrationOptions(student).invalid(full)
        // A row without a label still lists.
        assertThat(passkeys(student)[0]["label"].asText()).isEqualTo("Passkey")
    }

    @Test
    fun `an admin sees and revokes passkeys, ending every session`() {
        val admin = admin()
        val student = register()
        val key = addPasskey(student)
        addPasskey(student)
        val session = signIn(key).ok().andReturn().response.cookies
        val url = "/api/admin/users/${userId(student.email)}/passkeys"

        call(HttpMethod.GET, url, cookies = student.cookies).andExpect { status { isForbidden() } }
        call(HttpMethod.DELETE, url, cookies = student.cookies).andExpect { status { isForbidden() } }
        val seen = call(HttpMethod.GET, url, cookies = admin.cookies).ok().body()
        assertThat(seen).hasSize(2)
        assertThat(seen[0].has("credentialId")).isFalse()

        call(HttpMethod.DELETE, url, cookies = admin.cookies).ok().andExpect { jsonPath("$.credentialCount") { value(2) } }

        assertThat(passkeyCount(student.email)).isZero()
        signIn(key).unknownPasskey()
        refresh(session).andExpect { status { isUnauthorized() } }
        refresh(student.cookies).andExpect { status { isUnauthorized() } }
        assertThat(me(session)["authenticated"].asBoolean()).isFalse()
        val audit = jdbc.queryForMap(
            "SELECT actor_id, metadata->>'credentialCount' AS count FROM audit_log WHERE event_type = 'ADMIN_PASSKEY_REVOKE' AND user_id = ?",
            userId(student.email)
        )
        assertThat(audit["actor_id"]).isEqualTo(userId(admin.email))
        assertThat(audit["count"]).isEqualTo("2")

        val unknown = "/api/admin/users/${UUID.randomUUID()}/passkeys"
        call(HttpMethod.GET, unknown, cookies = admin.cookies).andExpect { status { isNotFound() } }
        call(HttpMethod.DELETE, unknown, cookies = admin.cookies).andExpect { status { isNotFound() } }
    }

    @Test
    fun `deleting an account removes its passkeys`() {
        val student = register()
        val key = addPasskey(student)
        val id = userId(student.email)
        call(HttpMethod.POST, "/api/account/delete", mapOf("confirmEmail" to student.email), student.cookies).ok()
        jdbc.update("UPDATE users SET deletion_scheduled_at = now() - interval '1 minute' WHERE id = ?", id)

        job.processScheduledDeletions()

        assertThat(jdbc.queryForObject("SELECT count(*) FROM webauthn_credentials WHERE user_id = ?", Int::class.java, id)).isZero()
        signIn(key).unknownPasskey()
    }

    @Test
    fun `passkey sign-ins and options are limited per address, apart from password logins`() {
        val student = register()
        val key = addPasskey(student)
        val ip = "203.0.113.50"
        val options = signInOptions()

        repeat(5) { submit(options, key.get(options["publicKey"]), ip) }
        val next = signInOptions()
        submit(next, key.get(next["publicKey"]), ip).andExpect { status { isTooManyRequests() } }
        call(HttpMethod.POST, "/api/auth/login", mapOf("email" to student.email, "password" to PASSWORD), ip = ip).ok()

        repeat(60) { call(HttpMethod.POST, "/api/auth/passkey/options", ip = ip).ok() }
        call(HttpMethod.POST, "/api/auth/passkey/options", ip = ip).andExpect { status { isTooManyRequests() } }
    }
}
