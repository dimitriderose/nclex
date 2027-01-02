package com.nclex.twofactor

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.auth.JwtUtil
import com.nclex.email.EmailSender
import com.nclex.passkey.SoftwareAuthenticator
import com.nclex.question.MutableClock
import com.nclex.scheduled.AccountDeletionJob
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.context.annotation.Primary
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.io.File
import java.net.URI
import java.time.Instant
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue

private const val PASSWORD = "password123"

/** Two-factor sign-in, required, through the real security chain and PostgreSQL. */
@SpringBootTest(
    properties = [
        "nclex.two-factor.required=true", "nclex.account-deletion.cron=-", "nclex.snapshot.cron=-",
        "nclex.answer-check.batch-size=0"
    ]
)
@AutoConfigureMockMvc
@Import(TwoFactorIntegrationTest.Mail::class)
@Testcontainers
class TwoFactorIntegrationTest {

    /** Keeps the subjects of what would have been emailed. */
    class Outbox : EmailSender {
        val sent = LinkedBlockingQueue<Pair<String, String>>()
        override val available = true
        override fun send(to: String, subject: String, text: String) {
            sent.add(to to subject)
        }
    }

    @TestConfiguration
    class Mail {
        @Bean
        @Primary
        fun outbox() = Outbox()
    }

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
    @Autowired private lateinit var jwtUtil: JwtUtil
    @Autowired private lateinit var totp: Totp
    @Autowired private lateinit var job: AccountDeletionJob
    @Autowired private lateinit var outbox: Outbox

    private val clock = MutableClock(Instant.now())

    private class Reply(val status: Int, val body: JsonNode, val cookies: Array<Cookie>) {
        val error: String get() = body["error"].asText()
        val message: String get() = body["message"].asText()
    }

    private class Person(val email: String, var cookies: Array<Cookie>) {
        lateinit var secret: ByteArray
        var codes: List<String> = emptyList()
    }

    @BeforeEach
    fun freshSettings() {
        totp.clock = clock
        // No admin's choice, so the property applies.
        jdbc.update("UPDATE app_settings SET two_factor_required = NULL")
    }

    // Each request comes from its own address unless a test says otherwise.
    private fun call(
        method: HttpMethod,
        url: String,
        cookies: Array<Cookie> = emptyArray(),
        body: Any? = null,
        ip: String? = null
    ): Reply {
        val n = synchronized(Companion) { ++clients }
        val builder = request(method, URI(url)).header("X-Real-IP", ip ?: "10.7.${n / 250}.${n % 250}")
        if (cookies.isNotEmpty()) builder.cookie(*cookies)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        val response = mvc.perform(builder).andReturn().response
        val text = response.contentAsString
        return Reply(
            response.status,
            if (text.startsWith("{") || text.startsWith("[")) json.readTree(text) else json.createObjectNode(),
            response.cookies
        )
    }

    private fun Reply.ok(): Reply {
        assertThat(status).`as`(body.toString()).isEqualTo(200)
        return this
    }

    private fun Reply.refused(status: Int, error: String): Reply {
        assertThat(this.status).`as`(body.toString()).isEqualTo(status)
        assertThat(this.error).isEqualTo(error)
        assertThat(cookies).isEmpty()
        return this
    }

    private fun register(): Person {
        val email = "${UUID.randomUUID()}@example.com"
        val reply = call(
            HttpMethod.POST, "/api/auth/register",
            body = mapOf("email" to email, "password" to PASSWORD, "ageConfirmed" to true)
        ).ok()
        return Person(email, reply.cookies)
    }

    private fun userId(person: Person): UUID =
        jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, person.email)!!

    private fun login(person: Person, password: String = PASSWORD, ip: String? = null) =
        call(HttpMethod.POST, "/api/auth/login", body = mapOf("email" to person.email, "password" to password), ip = ip)

    private fun ticket(person: Person): String {
        val reply = login(person)
        assertThat(reply.status).isEqualTo(202)
        assertThat(reply.cookies).isEmpty()
        return reply.body["secondStep"]["ticket"].asText()
    }

    private fun methods(person: Person): List<String> = login(person).body["secondStep"]["methods"].map { it.asText() }

    private fun secondStep(ticket: String, code: String, ip: String? = null) =
        call(HttpMethod.POST, "/api/auth/second-step", body = mapOf("ticket" to ticket, "code" to code), ip = ip)

    private fun recovery(ticket: String, code: String, ip: String? = null) =
        call(HttpMethod.POST, "/api/auth/second-step/recovery", body = mapOf("ticket" to ticket, "code" to code), ip = ip)

    /** A code the server has not seen: each is from a later step than the last. */
    private fun freshCode(person: Person): String {
        clock.advance(30)
        return code(person)
    }

    private fun code(person: Person) = totp.codeAt(person.secret, totp.currentStep())

    // Six digits that are none of the three accepted now.
    private fun wrongCode(person: Person): String {
        val right = (-1L..1L).map { totp.codeAt(person.secret, totp.currentStep() + it) }
        return listOf("000000", "111111", "222222", "333333").first { it !in right }
    }

    private fun me(cookies: Array<Cookie>) = call(HttpMethod.GET, "/api/auth/me", cookies).body

    private fun status(person: Person) = call(HttpMethod.GET, "/api/account/two-factor", person.cookies).ok().body

    private fun startApp(person: Person, password: String = PASSWORD) =
        call(HttpMethod.POST, "/api/account/two-factor/app", person.cookies, mapOf("currentPassword" to password))

    private fun confirm(person: Person, setupId: String, code: String) = call(
        HttpMethod.POST, "/api/account/two-factor/app/confirm", person.cookies,
        mapOf("setupId" to setupId, "code" to code)
    )

    private fun addApp(person: Person) {
        val setup = startApp(person).ok().body
        person.secret = decodeBase32(setup["secret"].asText())
        confirm(person, setup["setupId"].asText(), freshCode(person)).ok()
    }

    private fun recoveryCodes(person: Person, password: String? = PASSWORD) = call(
        HttpMethod.POST, "/api/account/two-factor/recovery-codes", person.cookies,
        mapOf("currentPassword" to password)
    )

    private fun complete(person: Person, code: String? = person.codes.firstOrNull()) = call(
        HttpMethod.POST, "/api/account/two-factor/complete", person.cookies, code?.let { mapOf("recoveryCode" to it) }
    )

    private fun newCodes(person: Person): List<String> =
        recoveryCodes(person).ok().body["codes"].map { it.asText() }

    private fun finishSetup(person: Person) {
        person.codes = newCodes(person)
        person.cookies = complete(person).ok().cookies
    }

    private fun setUpWithApp(person: Person = register()): Person {
        addApp(person)
        finishSetup(person)
        return person
    }

    private fun addPasskey(person: Person, key: SoftwareAuthenticator = SoftwareAuthenticator()): SoftwareAuthenticator {
        val options = call(
            HttpMethod.POST, "/api/account/passkeys/options", person.cookies,
            mapOf("currentPassword" to PASSWORD, "label" to "Phone")
        ).ok().body
        call(
            HttpMethod.POST, "/api/account/passkeys", person.cookies,
            mapOf(
                "ceremonyId" to options["ceremonyId"].asText(),
                "credential" to key.create(options["publicKey"]),
                "label" to "Phone"
            )
        ).ok()
        return key
    }

    private fun passkeySignIn(key: SoftwareAuthenticator): Reply {
        val options = call(HttpMethod.POST, "/api/auth/passkey/options").ok().body
        key.counter++
        return call(
            HttpMethod.POST, "/api/auth/passkey/login",
            body = mapOf("ceremonyId" to options["ceremonyId"].asText(), "credential" to key.get(options["publicKey"]))
        )
    }

    private fun passkeyIds(person: Person): List<String> =
        call(HttpMethod.GET, "/api/account/passkeys", person.cookies).ok().body.map { it["id"].asText() }

    private fun deletePasskey(person: Person, id: String) =
        call(HttpMethod.DELETE, "/api/account/passkeys/$id", person.cookies)

    private fun admin(): Person {
        val admin = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", admin.email)
        admin.cookies = login(admin).ok().cookies
        return setUpWithApp(admin)
    }

    private fun column(person: Person, name: String): Any? =
        jdbc.queryForMap("SELECT $name AS value FROM users WHERE email = ?", person.email)["value"]

    private fun codeCount(person: Person): Int = jdbc.queryForObject(
        "SELECT count(*) FROM recovery_codes WHERE user_id = ?", Int::class.java, userId(person)
    )!!

    private fun countingPasskeys(person: Person): Int = jdbc.queryForObject(
        "SELECT count(*) FROM webauthn_credentials WHERE user_id = ? AND factor_rp_id = 'localhost'",
        Int::class.java, userId(person)
    )!!

    private fun audit(person: Person, event: String): List<String> = jdbc.queryForList(
        "SELECT metadata::text FROM audit_log WHERE event_type = ? AND user_id = ?",
        String::class.java, event, userId(person)
    )

    private fun decodeBase32(text: String): ByteArray {
        val bits = text.map { "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(it).toString(2).padStart(5, '0') }
            .joinToString("")
        return bits.chunked(8).filter { it.length == 8 }.map { it.toInt(2).toByte() }.toByteArray()
    }

    @Test
    fun `full setup with an authenticator app`() {
        val person = register()
        val other = login(person).ok().cookies
        assertThat(me(person.cookies)["twoFactorSetupRequired"].asBoolean()).isTrue()
        assertThat(status(person).toString())
            .isEqualTo("""{"setUp":false,"appSetUpAt":null,"passkeyReady":false,"recoveryCodesLeft":0,"required":true}""")

        complete(person).refused(409, "ConflictException")
        startApp(person, "wrong-password").refused(400, "ValidationException")

        val setup = startApp(person).ok().body
        val secret = setup["secret"].asText()
        person.secret = decodeBase32(secret)
        assertThat(person.secret).hasSize(20)
        assertThat(setup["uri"].asText())
            .isEqualTo("otpauth://totp/NCLEX%20Trainer:${person.email}?secret=$secret&issuer=NCLEX%20Trainer")
        val setupId = setup["setupId"].asText()
        confirm(person, setupId, wrongCode(person)).refused(400, "WrongCodeException")
        confirm(person, "unknown", code(person)).refused(400, "ValidationException")
        assertThat(column(person, "totp_secret")).isNull()

        val confirmed = confirm(person, setupId, code(person)).ok().body
        assertThat(confirmed["setUp"].asBoolean()).isFalse()
        assertThat(confirmed["appSetUpAt"].isNull).isFalse()
        assertThat(column(person, "totp_secret") as String).isNotBlank().doesNotContain(secret)
        // The setup is used up.
        confirm(person, setupId, freshCode(person)).refused(400, "ValidationException")

        complete(person).refused(409, "ConflictException")
        recoveryCodes(person, null).refused(400, "ValidationException")
        val replaced = newCodes(person)
        val codes = newCodes(person)
        person.codes = codes
        // Only a code from the set now stored finishes it.
        for (code in listOf(null, "AAAA-AAAA", replaced.first())) {
            val reply = complete(person, code).refused(409, "ConflictException")
            assertThat(reply.message).isEqualTo("These recovery codes have been replaced. Make new ones and save those.")
        }
        assertThat(codes).hasSize(10).doesNotHaveDuplicates()
            .allMatch { it.matches(Regex("[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}")) }
        assertThat(jdbc.queryForList("SELECT code_hash FROM recovery_codes WHERE user_id = ?", String::class.java, userId(person)))
            .hasSize(10).allMatch { it.startsWith("\$2a\$10\$") }

        val done = complete(person).ok()
        assertThat(done.body["setUp"].asBoolean()).isTrue()
        assertThat(done.body["recoveryCodesLeft"].asInt()).isEqualTo(10)
        assertThat(done.cookies.map { it.name }).contains(JwtUtil.COOKIE_NAME, JwtUtil.REFRESH_COOKIE_NAME)
        assertThat(me(done.cookies)["twoFactorSetupRequired"].asBoolean()).isFalse()
        call(HttpMethod.GET, "/api/stats", done.cookies).ok()
        call(HttpMethod.POST, "/api/auth/refresh", done.cookies).ok()

        // The other sessions were made with only a password.
        for (old in listOf(other, person.cookies)) {
            assertThat(call(HttpMethod.GET, "/api/stats", old).status).isEqualTo(401)
            assertThat(call(HttpMethod.POST, "/api/auth/refresh", old).status).isEqualTo(401)
        }

        // Again: nothing is revoked and no session is made.
        person.cookies = done.cookies
        val again = complete(person, null).ok()
        assertThat(again.cookies).isEmpty()
        call(HttpMethod.GET, "/api/stats", done.cookies).ok()

        assertThat(audit(person, "AUTH_AUTHENTICATOR_SET_UP")).hasSize(1)
        assertThat(audit(person, "AUTH_RECOVERY_CODES_CREATED")).hasSize(2)
        assertThat(audit(person, "AUTH_TWO_FACTOR_SET_UP")).hasSize(1)
        val logged = jdbc.queryForList("SELECT metadata::text FROM audit_log", String::class.java).joinToString()
        assertThat(logged).doesNotContain(secret, *codes.toTypedArray())

        val export = call(HttpMethod.GET, "/api/account/export", done.cookies).ok().body
        assertThat(export["account"]["twoFactorSetUpAt"].isNull).isFalse()
        assertThat(export["account"]["authenticatorSetUpAt"].isNull).isFalse()
        assertThat(export.toString()).doesNotContain(secret, column(person, "totp_secret") as String)
    }

    @Test
    fun `until setup is finished a session can only do setup`() {
        val person = register()

        for ((method, url) in listOf(
            HttpMethod.GET to "/api/stats",
            HttpMethod.GET to "/api/account/export",
            HttpMethod.PUT to "/api/account/password",
            HttpMethod.PUT to "/api/account/profile",
            HttpMethod.DELETE to "/api/account/passkeys/${UUID.randomUUID()}",
            HttpMethod.PATCH to "/api/account/passkeys/${UUID.randomUUID()}"
        )) {
            val reply = call(method, url, person.cookies).refused(403, "TwoFactorSetupRequired")
            assertThat(reply.message).isEqualTo("Set up two-factor sign-in to continue.")
        }
        assertThat(passkeyIds(person)).isEmpty()
        status(person)
        call(HttpMethod.GET, "/api/health", person.cookies).ok()

        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", person.email)
        val admin = login(person).ok().cookies
        call(HttpMethod.GET, "/api/admin/users", admin).refused(403, "TwoFactorSetupRequired")

        // A temporary password is dealt with first.
        jdbc.update("UPDATE users SET must_change_password = true WHERE email = ?", person.email)
        call(HttpMethod.GET, "/api/account/two-factor", admin).refused(403, "PasswordChangeRequired")
        call(HttpMethod.GET, "/api/stats", admin).refused(403, "PasswordChangeRequired")
        val changed = call(
            HttpMethod.PUT, "/api/account/password", admin,
            mapOf("currentPassword" to PASSWORD, "newPassword" to "another-password1")
        ).ok().cookies
        call(HttpMethod.GET, "/api/stats", changed).refused(403, "TwoFactorSetupRequired")

        call(HttpMethod.POST, "/api/auth/logout", changed).ok()
    }

    @Test
    fun `sign-in with a code, which cannot be used again`() {
        val person = register()
        addApp(person)
        val confirmingCode = code(person)
        finishSetup(person)

        val reply = login(person)
        assertThat(reply.status).isEqualTo(202)
        assertThat(reply.cookies).isEmpty()
        assertThat(reply.body["email"].asText()).isEqualTo(person.email)
        assertThat(reply.body["secondStep"]["methods"].map { it.asText() }).containsExactly("APP")
        val ticket = reply.body["secondStep"]["ticket"].asText()
        // The code that confirmed the app has been used.
        secondStep(ticket, confirmingCode).refused(400, "WrongCodeException")

        val code = freshCode(person)
        val signedIn = secondStep(ticket, "${code.take(3)} ${code.drop(3)}").ok()
        assertThat(signedIn.body["email"].asText()).isEqualTo(person.email)
        assertThat(me(signedIn.cookies)["authenticated"].asBoolean()).isTrue()
        call(HttpMethod.GET, "/api/stats", signedIn.cookies).ok()
        assertThat(audit(person, "USER_LOGIN").map { json.readTree(it)["method"].asText() }).containsExactly("app")

        // The ticket is used up, and so is the code.
        secondStep(ticket, freshCode(person)).refused(400, "SecondStepExpiredException")
        val used = code(person)
        secondStep(ticket(person), used).ok()
        val replayed = secondStep(ticket(person), used).refused(400, "WrongCodeException")
        assertThat(replayed.message).isEqualTo("That code isn't right. Check it and try again.")
        assertThat(audit(person, "AUTH_SECOND_STEP_FAILED")).hasSize(2).allMatch { "app" in it && used !in it }
    }

    @Test
    fun `a ticket is void after five wrong codes, and wrong codes are limited per student and address`() {
        val person = setUpWithApp()
        val home = "10.50.0.1"
        val first = ticket(person)
        repeat(5) { secondStep(first, wrongCode(person), home).refused(400, "WrongCodeException") }
        secondStep(first, freshCode(person)).refused(400, "SecondStepExpiredException")

        // Another address, as the per-address limit of the endpoint is also five here.
        val work = "10.50.0.2"
        val second = ticket(person)
        repeat(5) { secondStep(second, wrongCode(person), work).refused(400, "WrongCodeException") }

        // Right codes are not counted, however many there are.
        val phone = "10.50.0.3"
        repeat(12) { secondStep(ticket(person), freshCode(person), phone).ok() }
    }

    @Test
    fun `wrong app codes are limited from one address and from all, without blocking recovery codes`() {
        val person = setUpWithApp()
        makeOptional()
        // Confirmations have no limit of their own per address, so the code limits show alone.
        fun wrongFrom(ip: String, times: Int) =
            repeat(times) { turnOff(person, mapOf("code" to wrongCode(person)), ip).refused(400, "WrongCodeException") }

        wrongFrom("10.60.0.1", 10)
        turnOff(person, mapOf("code" to freshCode(person)), "10.60.0.1").refused(429, "RateLimitException")
        secondStep(ticket(person), freshCode(person), "10.60.0.1").refused(429, "RateLimitException")
        // The owner, elsewhere, is not affected until the student's own limit is reached.
        secondStep(ticket(person), freshCode(person), "10.60.0.9").ok()

        wrongFrom("10.60.0.2", 10)
        wrongFrom("10.60.0.3", 10)
        secondStep(ticket(person), freshCode(person), "10.60.0.9").refused(429, "RateLimitException")
        recovery(ticket(person), person.codes.first(), "10.60.0.1").ok()
    }

    @Test
    fun `wrong recovery codes are limited per address only`() {
        val person = setUpWithApp()
        makeOptional()
        val stranger = "10.61.0.1"
        repeat(10) {
            turnOff(person, mapOf("recoveryCode" to "AAAA-AAAA"), stranger).refused(400, "WrongCodeException")
        }

        recovery(ticket(person), person.codes[0], stranger).refused(429, "RateLimitException")
        recovery(ticket(person), person.codes[0]).ok()
        // The app's codes have a count of their own.
        secondStep(ticket(person), freshCode(person), stranger).ok()
    }

    @Test
    fun `the address limit of the second step counts wrong tries only`() {
        val person = setUpWithApp()
        val ip = "10.99.0.1"
        repeat(6) { secondStep(ticket(person), freshCode(person), ip).ok() }
        repeat(5) { secondStep("unknown", "000000", ip).refused(400, "SecondStepExpiredException") }
        secondStep("unknown", "000000", ip).refused(429, "RateLimitException")
        call(HttpMethod.POST, "/api/auth/second-step", body = emptyMap<String, String>())
            .refused(400, "SecondStepExpiredException")

        // A right password on an account that may no longer sign in is no wrong try either.
        val ticket = ticket(person)
        jdbc.update("UPDATE users SET deletion_requested_at = now() WHERE email = ?", person.email)
        repeat(6) { secondStep(ticket, freshCode(person), "10.99.0.2").refused(403, "AccountDeactivatedException") }
    }

    @Test
    fun `the account is checked again at the second step`() {
        val person = setUpWithApp()
        var ticket = ticket(person)
        jdbc.update("UPDATE users SET token_version = token_version + 1 WHERE email = ?", person.email)
        secondStep(ticket, freshCode(person)).refused(400, "SecondStepExpiredException")

        ticket = ticket(person)
        jdbc.update("UPDATE users SET deletion_requested_at = now() WHERE email = ?", person.email)
        secondStep(ticket, freshCode(person)).refused(403, "AccountDeactivatedException")
    }

    @Test
    fun `a recovery code signs in once`() {
        val person = setUpWithApp()
        val (first, second) = person.codes

        val signedIn = recovery(ticket(person), " ${first.lowercase().replace("-", " ")} ").ok()
        call(HttpMethod.GET, "/api/stats", signedIn.cookies).ok()
        person.cookies = signedIn.cookies
        assertThat(status(person)["recoveryCodesLeft"].asInt()).isEqualTo(9)
        assertThat(audit(person, "USER_LOGIN").map { json.readTree(it)["method"].asText() })
            .containsExactly("recovery_code")

        val refused = recovery(ticket(person), first).refused(400, "WrongCodeException")
        assertThat(refused.message).isEqualTo("That recovery code isn't right, or has been used.")
        recovery(ticket(person), "123").refused(400, "WrongCodeException")
        recovery(ticket(person), second.replace("-", "")).ok()
        assertThat(column(person, "two_factor_at")).isNotNull()
    }

    @Test
    fun `new recovery codes need the password and replace the old ones, and so does a new phone`() {
        val person = setUpWithApp()
        val old = person.codes.first()
        recoveryCodes(person, "wrong-password").refused(400, "ValidationException")
        val codes = newCodes(person)
        recovery(ticket(person), old).refused(400, "WrongCodeException")
        recovery(ticket(person), codes.first()).ok()

        val oldPhone = person.secret
        val setup = startApp(person).ok().body
        // The old phone works until the new one has proved itself.
        secondStep(ticket(person), freshCode(person)).ok()
        person.secret = decodeBase32(setup["secret"].asText())
        confirm(person, setup["setupId"].asText(), freshCode(person)).ok()
        clock.advance(30)
        secondStep(ticket(person), totp.codeAt(oldPhone, totp.currentStep())).refused(400, "WrongCodeException")
        secondStep(ticket(person), code(person)).ok()
    }

    private fun breakKey(person: Person) = jdbc.update(
        "UPDATE users SET totp_secret = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE email = ?", person.email
    )

    @Test
    fun `an unreadable key counts as no app, so a recovery code asks for setup again`() {
        val person = setUpWithApp()
        breakKey(person)

        assertThat(methods(person)).isEmpty()
        secondStep(ticket(person), freshCode(person)).refused(400, "WrongCodeException")
        val signedIn = recovery(ticket(person), person.codes.first()).ok()

        assertThat(me(signedIn.cookies)["twoFactorSetupRequired"].asBoolean()).isTrue()
        for (name in listOf("two_factor_at", "totp_secret", "totp_enabled_at")) {
            assertThat(column(person, name)).`as`(name).isNull()
        }
        assertThat(codeCount(person)).isZero()
        person.cookies = signedIn.cookies
        setUpWithApp(person)
    }

    @Test
    fun `beside a passkey an unreadable app is left out and the passkey stays needed`() {
        val person = register()
        addPasskey(person)
        addApp(person)
        finishSetup(person)
        breakKey(person)

        assertThat(methods(person)).containsExactly("PASSKEY")
        assertThat(status(person)["appSetUpAt"].isNull).isTrue()
        deletePasskey(person, passkeyIds(person).single()).refused(409, "ConflictException")
        recovery(ticket(person), person.codes.first()).ok()
        assertThat(column(person, "two_factor_at")).isNotNull()
    }

    @Test
    fun `a passkey is enough for setup and signs in without a code`() {
        val person = register()
        val key = addPasskey(person)
        assertThat(status(person)["passkeyReady"].asBoolean()).isTrue()
        finishSetup(person)

        assertThat(methods(person)).containsExactly("PASSKEY")
        secondStep(ticket(person), "000000").refused(400, "WrongCodeException")
        val signedIn = passkeySignIn(key).ok()
        call(HttpMethod.GET, "/api/stats", signedIn.cookies).ok()
    }

    @Test
    fun `the last passkey stays while it is the only second step`() {
        val person = register()
        addPasskey(person)
        finishSetup(person)
        val only = passkeyIds(person).single()

        val refused = deletePasskey(person, only).refused(409, "ConflictException")
        assertThat(refused.message)
            .isEqualTo("This is your only second step. Set up an authenticator app or create another passkey first.")

        addPasskey(person)
        assertThat(deletePasskey(person, only).status).isEqualTo(204)
        addApp(person)
        assertThat(deletePasskey(person, passkeyIds(person).single()).status).isEqualTo(204)
    }

    @Test
    fun `passkeys from before do not count until they are used`() {
        val person = register()
        val key = addPasskey(person)
        jdbc.update("UPDATE webauthn_credentials SET factor_rp_id = NULL WHERE user_id = ?", userId(person))

        assertThat(status(person)["passkeyReady"].asBoolean()).isFalse()
        recoveryCodes(person).refused(409, "ConflictException")
        complete(person).refused(409, "ConflictException")

        person.cookies = passkeySignIn(key).ok().cookies
        assertThat(status(person)["passkeyReady"].asBoolean()).isTrue()
        finishSetup(person)
    }

    @Test
    fun `the migration leaves the passkeys there already are not counting`() {
        fun flyway(target: String) = Flyway.configure()
            .dataSource(postgres.jdbcUrl, postgres.username, postgres.password)
            .schemas("upgrade")
            .target(target)
            .load()
        jdbc.execute("DROP SCHEMA IF EXISTS upgrade CASCADE")
        flyway("40").migrate()
        val id = UUID.randomUUID()
        jdbc.update("INSERT INTO upgrade.users (id, email, password_hash) VALUES (?, 'old@example.com', 'hash')", id)
        jdbc.update("INSERT INTO upgrade.webauthn_credentials (user_id, credential_id, public_key) VALUES (?, 'c', 'k')", id)

        flyway("41").migrate()

        assertThat(
            jdbc.queryForObject("SELECT factor_rp_id FROM upgrade.webauthn_credentials", String::class.java)
        ).isNull()
        assertThat(
            jdbc.queryForObject("SELECT count(*) FROM upgrade.users WHERE two_factor_at IS NULL", Int::class.java)
        ).isEqualTo(1)
        jdbc.execute("DROP SCHEMA upgrade CASCADE")
    }

    private fun changeDomain(person: Person) = jdbc.update(
        "UPDATE webauthn_credentials SET factor_rp_id = 'old.example.com' WHERE user_id = ?", userId(person)
    )

    private fun resetPassword(person: Person): Reply {
        val version = column(person, "token_version") as Int
        return call(
            HttpMethod.POST, "/api/auth/reset-password",
            body = mapOf("token" to jwtUtil.createPasswordResetToken(userId(person), version), "newPassword" to PASSWORD)
        ).ok()
    }

    @Test
    fun `an emailed password reset keeps the passkeys of someone with two-factor sign-in`() {
        val person = register()
        val key = addPasskey(person)
        finishSetup(person)

        val reply = resetPassword(person)

        assertThat(reply.message).isEqualTo("Password reset. Sign in with your new password.")
        assertThat(column(person, "two_factor_at")).isNotNull()
        assertThat(codeCount(person)).isEqualTo(10)
        assertThat(methods(person)).containsExactly("PASSKEY")
        passkeySignIn(key).ok()
    }

    @Test
    fun `an emailed password reset removes the passkeys when the app remains`() {
        val person = setUpWithApp()
        val key = addPasskey(person)

        val reply = resetPassword(person)

        assertThat(reply.message).contains("passkeys were deleted")
        assertThat(passkeySignIn(key).status).isEqualTo(401)
        assertThat(methods(person)).containsExactly("APP")
    }

    @Test
    fun `a passkey from another domain does not count until it is used here`() {
        val person = register()
        val key = addPasskey(person)
        finishSetup(person)
        changeDomain(person)

        assertThat(methods(person)).isEmpty()
        assertThat(status(person)["passkeyReady"].asBoolean()).isFalse()

        // A software passkey answers for the current domain, as one still working here would.
        passkeySignIn(key).ok()
        assertThat(methods(person)).containsExactly("PASSKEY")
    }

    @Test
    fun `a recovery code with nothing else left asks for setup again where it is required`() {
        val person = register()
        addPasskey(person)
        finishSetup(person)
        changeDomain(person)

        val signedIn = recovery(ticket(person), person.codes.first()).ok()

        assertThat(me(signedIn.cookies)["twoFactorSetupRequired"].asBoolean()).isTrue()
        assertThat(column(person, "two_factor_at")).isNull()
        assertThat(codeCount(person)).isZero()
        login(person).ok()
    }

    @Test
    fun `where it is optional it stays on with the codes that are left`() {
        val person = register()
        addPasskey(person)
        finishSetup(person)
        changeDomain(person)
        makeOptional()

        recovery(ticket(person), person.codes.first()).ok()

        assertThat(column(person, "two_factor_at")).isNotNull()
        assertThat(codeCount(person)).isEqualTo(10)
        assertThat(methods(person)).isEmpty()
        recovery(ticket(person), person.codes.last()).ok()
    }

    @Test
    fun `finishing setup is told to the owner once`() {
        val person = register()
        addApp(person)
        finishSetup(person)
        complete(person).ok()

        // Sent on another thread; a second one would follow closely.
        Thread.sleep(1_000)
        assertThat(outbox.sent.filter { it.first == person.email && it.second.startsWith("Two-factor") }).hasSize(1)
    }

    @Test
    fun `an admin cannot remove their own second step by deleting passkeys`() {
        val admin = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", admin.email)
        admin.cookies = login(admin).ok().cookies
        addPasskey(admin)
        val url = "/api/admin/users/${userId(admin)}/passkeys"
        finishSetup(admin)

        val refused = call(HttpMethod.DELETE, url, admin.cookies).refused(400, "ValidationException")
        assertThat(refused.message).isEqualTo("You can't reset your own two-factor sign-in")
        assertThat(passkeyIds(admin)).hasSize(1)

        // With an app there is still a second step, so they may go.
        addApp(admin)
        call(HttpMethod.DELETE, url, admin.cookies).ok()
        assertThat(column(admin, "two_factor_at")).isNotNull()
    }

    @Test
    fun `the server command resets two-factor sign-in`() {
        val person = setUpWithApp()
        addPasskey(person)
        val script = File("../deploy/aws/nclex.sh").readText()
        val sql = script.substringAfter("reset-two-factor)").substringAfter("<<'SQL'\n").substringBefore("\nSQL\n")

        val found = jdbc.queryForList(sql.replace(":'email'", "?"), String::class.java, person.email.uppercase())

        assertThat(found).containsExactly(person.email)
        assertThat(column(person, "two_factor_at")).isNull()
        assertThat(column(person, "totp_secret")).isNull()
        assertThat(codeCount(person)).isZero()
        person.cookies = login(person).ok().cookies
        assertThat(passkeyIds(person)).isEmpty()
    }

    @Test
    fun `an admin resets a student's two-factor sign-in`() {
        val admin = admin()
        val student = setUpWithApp()
        val key = addPasskey(student)
        val url = "/api/admin/users/${userId(student)}/two-factor/reset"
        assertThat(call(HttpMethod.GET, "/api/admin/users/${userId(student)}", admin.cookies).body["twoFactorSetUp"].asBoolean())
            .isTrue()
        assertThat(call(HttpMethod.POST, url, student.cookies).status).isEqualTo(403)
        assertThat(call(HttpMethod.POST, url).status).isEqualTo(401)
        call(HttpMethod.POST, "/api/admin/users/${userId(admin)}/two-factor/reset", admin.cookies)
            .refused(400, "ValidationException")
        val ticket = ticket(student)

        val reset = call(HttpMethod.POST, url, admin.cookies).ok()

        assertThat(reset.body["twoFactorSetUp"].asBoolean()).isFalse()
        for (name in listOf("two_factor_at", "totp_secret", "totp_enabled_at", "totp_last_step")) {
            assertThat(column(student, name)).`as`(name).isNull()
        }
        assertThat(codeCount(student)).isZero()
        assertThat(jdbc.queryForObject(
            "SELECT count(*) FROM webauthn_credentials WHERE user_id = ?", Int::class.java, userId(student)
        )).isZero()
        assertThat(call(HttpMethod.GET, "/api/stats", student.cookies).status).isEqualTo(401)
        assertThat(call(HttpMethod.POST, "/api/auth/refresh", student.cookies).status).isEqualTo(401)
        secondStep(ticket, freshCode(student)).refused(400, "SecondStepExpiredException")
        assertThat(audit(student, "ADMIN_TWO_FACTOR_RESET")).hasSize(1)

        val signedIn = login(student).ok()
        assertThat(me(signedIn.cookies)["twoFactorSetupRequired"].asBoolean()).isTrue()
        // It may have been on the lost phone.
        assertThat(passkeySignIn(key).status).isEqualTo(401)
    }

    @Test
    fun `revoking every passkey resets two-factor only when there is no app`() {
        val admin = admin()
        val withApp = setUpWithApp()
        addPasskey(withApp)
        val passkeyOnly = register()
        addPasskey(passkeyOnly)
        finishSetup(passkeyOnly)

        for (person in listOf(withApp, passkeyOnly)) {
            call(HttpMethod.DELETE, "/api/admin/users/${userId(person)}/passkeys", admin.cookies).ok()
        }

        assertThat(column(withApp, "two_factor_at")).isNotNull()
        assertThat(codeCount(withApp)).isEqualTo(10)
        assertThat(column(passkeyOnly, "two_factor_at")).isNull()
        assertThat(codeCount(passkeyOnly)).isZero()
        assertThat(audit(withApp, "ADMIN_TWO_FACTOR_RESET")).isEmpty()
        assertThat(audit(passkeyOnly, "ADMIN_TWO_FACTOR_RESET")).hasSize(1)
    }

    @Test
    fun `deleting an account removes its recovery codes`() {
        val person = setUpWithApp()
        val id = userId(person)
        call(HttpMethod.POST, "/api/account/delete", person.cookies, mapOf("confirmEmail" to person.email)).ok()
        jdbc.update("UPDATE users SET deletion_scheduled_at = now() - interval '1 day' WHERE id = ?", id)

        job.processScheduledDeletions()

        assertThat(jdbc.queryForObject("SELECT count(*) FROM recovery_codes WHERE user_id = ?", Int::class.java, id)).isZero()
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Int::class.java, id)).isZero()
    }

    private fun switch(admin: Person, required: Boolean?, confirm: Any? = null) = call(
        HttpMethod.PUT, "/api/admin/two-factor", admin.cookies, mapOf("required" to required, "confirm" to confirm)
    )

    private fun siteRequires(admin: Person): Boolean =
        call(HttpMethod.GET, "/api/admin/two-factor", admin.cookies).ok().body["required"].asBoolean()

    private fun makeOptional() = jdbc.update("UPDATE app_settings SET two_factor_required = false")

    private fun turnOff(person: Person, proof: Any, ip: String? = null) =
        call(HttpMethod.POST, "/api/account/two-factor/turn-off", person.cookies, proof, ip)

    private fun passkeyProof(key: SoftwareAuthenticator): Map<String, Any> {
        val options = call(HttpMethod.POST, "/api/auth/passkey/options").ok().body
        key.counter++
        return mapOf("ceremonyId" to options["ceremonyId"].asText(), "credential" to key.get(options["publicKey"]))
    }

    private fun assertOff(person: Person) {
        for (name in listOf("two_factor_at", "totp_secret", "totp_enabled_at", "totp_last_step")) {
            assertThat(column(person, name)).`as`(name).isNull()
        }
        assertThat(codeCount(person)).isZero()
    }

    @Test
    fun `an admin makes it optional and required again, changing nobody's setup`() {
        val admin = admin()
        val student = setUpWithApp()
        val newcomer = register()
        assertThat(siteRequires(admin)).isTrue()
        assertThat(call(HttpMethod.GET, "/api/admin/two-factor", student.cookies).status).isEqualTo(403)
        assertThat(switch(student, false, mapOf("code" to freshCode(student))).status).isEqualTo(403)

        switch(admin, null).refused(400, "ValidationException")
        switch(admin, false).refused(400, "ValidationException")
        switch(admin, false, mapOf("code" to freshCode(admin), "recoveryCode" to admin.codes.first()))
            .refused(400, "ValidationException")
        switch(admin, false, mapOf("code" to wrongCode(admin))).refused(400, "WrongCodeException")
        assertThat(siteRequires(admin)).isTrue()

        val code = freshCode(admin)
        assertThat(switch(admin, false, mapOf("code" to code)).ok().body["required"].asBoolean()).isFalse()
        // Nothing to confirm when nothing changes.
        switch(admin, false).ok()

        assertThat(siteRequires(admin)).isFalse()
        assertThat(me(newcomer.cookies)["twoFactorSetupRequired"].asBoolean()).isFalse()
        call(HttpMethod.GET, "/api/stats", newcomer.cookies).ok()
        assertThat(status(newcomer)["required"].asBoolean()).isFalse()
        assertThat(login(student).status).isEqualTo(202)
        assertThat(column(student, "two_factor_at")).isNotNull()

        // Requiring it again needs no second step, and counts from the next request.
        assertThat(switch(admin, true).ok().body["required"].asBoolean()).isTrue()
        call(HttpMethod.GET, "/api/stats", newcomer.cookies).refused(403, "TwoFactorSetupRequired")
        assertThat(me(newcomer.cookies)["twoFactorSetupRequired"].asBoolean()).isTrue()
        call(HttpMethod.GET, "/api/stats", student.cookies).ok()

        fun events(event: String) = jdbc.queryForList(
            "SELECT count(*) FROM audit_log WHERE event_type = ? AND actor_id = ?", Int::class.java, event, userId(admin)
        ).single()
        assertThat(events("ADMIN_TWO_FACTOR_OPTIONAL")).isEqualTo(1)
        assertThat(events("ADMIN_TWO_FACTOR_REQUIRED")).isEqualTo(1)
    }

    @Test
    fun `turned on and off for yourself while it is optional`() {
        makeOptional()
        val person = register()
        val other = login(person).ok().cookies
        turnOff(person, mapOf("code" to "000000")).refused(409, "ConflictException")

        addApp(person)
        finishSetup(person)
        assertThat(login(person).status).isEqualTo(202)
        assertThat(call(HttpMethod.GET, "/api/stats", other).status).isEqualTo(401)

        val second = secondStep(ticket(person), freshCode(person)).ok().cookies
        turnOff(person, emptyMap<String, String>()).refused(400, "ValidationException")
        turnOff(person, mapOf("code" to code(person))).refused(400, "WrongCodeException")
        val ticket = ticket(person)
        val off = turnOff(person, mapOf("code" to freshCode(person))).ok().body

        assertThat(off["setUp"].asBoolean()).isFalse()
        assertThat(off["appSetUpAt"].isNull).isTrue()
        assertOff(person)
        // Other sessions stay.
        call(HttpMethod.GET, "/api/stats", second).ok()
        secondStep(ticket, "000000").refused(400, "SecondStepExpiredException")
        login(person).ok()
        assertThat(audit(person, "AUTH_TWO_FACTOR_TURNED_OFF")).hasSize(1)
    }

    @Test
    fun `a recovery code confirms turning it off`() {
        val person = setUpWithApp()
        turnOff(person, mapOf("recoveryCode" to person.codes.first())).refused(409, "ConflictException")
        makeOptional()

        val refused = turnOff(person, mapOf("recoveryCode" to "AAAA-AAAA")).refused(400, "WrongCodeException")
        assertThat(refused.message).isEqualTo("That recovery code isn't right, or has been used.")
        turnOff(person, mapOf("recoveryCode" to person.codes.first())).ok()

        assertOff(person)
    }

    @Test
    fun `only the student's own passkey confirms turning it off, and it starts no session`() {
        makeOptional()
        val person = register()
        val key = addPasskey(person)
        finishSetup(person)
        val someoneElse = addPasskey(register())

        val refused = turnOff(person, passkeyProof(someoneElse)).refused(400, "WrongCodeException")
        assertThat(refused.message).isEqualTo("That passkey didn't work. Try again.")
        turnOff(person, passkeyProof(SoftwareAuthenticator().also { it.userHandle = key.userHandle }))
            .refused(400, "WrongCodeException")
        turnOff(person, mapOf("ceremonyId" to "unknown", "credential" to emptyMap<String, String>()))
            .refused(400, "WrongCodeException")
        assertThat(column(person, "two_factor_at")).isNotNull()

        val off = turnOff(person, passkeyProof(key)).ok()

        assertThat(off.cookies).isEmpty()
        assertThat(off.body["passkeyReady"].asBoolean()).isTrue()
        assertOff(person)
        assertThat(passkeyIds(person)).hasSize(1)
    }

    private fun assertNoApp(person: Person) {
        for (name in listOf("totp_secret", "totp_enabled_at", "totp_last_step")) {
            assertThat(column(person, name)).`as`(name).isNull()
        }
    }

    @Test
    fun `an app from a setup never finished is dropped when a passkey is made`() {
        val person = register()
        addApp(person)

        addPasskey(person)

        assertNoApp(person)
    }

    @Test
    fun `an app from a setup never finished is dropped when a passkey signs in`() {
        val person = register()
        val key = addPasskey(person)
        addApp(person)

        person.cookies = passkeySignIn(key).ok().cookies

        assertNoApp(person)
    }

    @Test
    fun `a set up app stays when a passkey is made or used`() {
        val person = setUpWithApp()

        passkeySignIn(addPasskey(person)).ok()

        assertThat(column(person, "totp_secret")).isNotNull()
    }

    @Test
    fun `the owner is told of changes after setup`() {
        val person = register()
        makeOptional()
        addApp(person)
        finishSetup(person)
        addApp(person)
        person.codes = newCodes(person)
        turnOff(person, mapOf("recoveryCode" to person.codes.first())).ok()

        // Sent on other threads. Only the notice of setup covers what came before it.
        Thread.sleep(1_000)
        assertThat(outbox.sent.filter { it.first == person.email }.map { it.second }).containsExactlyInAnyOrder(
            "Two-factor sign-in was set up for your NCLEX Trainer account",
            "The authenticator app for your NCLEX Trainer account was changed",
            "New recovery codes were made for your NCLEX Trainer account",
            "Two-factor sign-in was turned off for your NCLEX Trainer account"
        )
    }
}
