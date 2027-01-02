package com.nclex.admin

import com.nclex.audit.AuditLogger
import com.nclex.auth.SignUpService
import com.nclex.repository.UserRepository
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.time.Instant
import java.util.UUID

data class WaitingAccountDto(val id: UUID, val email: String, val createdAt: Instant)

/** [waiting] can be non-empty with approval off, if it was switched off while accounts waited. */
data class AdminSignUpDto(val approvalRequired: Boolean, val waiting: List<WaitingAccountDto>)

data class SignUpLinkDto(val link: String)

/** The waiting accounts and the sign-up link. Approving and declining are in [AdminAccountController]. */
@RestController
@RequestMapping("/api/admin/signup")
@PreAuthorize("hasRole('ADMIN')")
class AdminSignUpController(
    private val signUpService: SignUpService,
    private val userRepository: UserRepository,
    private val auditLogger: AuditLogger
) {

    @GetMapping
    fun overview(): ResponseEntity<AdminSignUpDto> = ResponseEntity.ok(
        AdminSignUpDto(
            signUpService.approvalRequired,
            userRepository.findByApprovedAtIsNullOrderByCreatedAt()
                .map { WaitingAccountDto(it.id, it.email, it.createdAt) }
        )
    )

    // Apart from the overview, so that the code is sent only where the link is shown.
    @GetMapping("/link")
    fun link(): ResponseEntity<SignUpLinkDto> = noStore(signUpService.link())

    @PostMapping("/link")
    fun replaceLink(principal: Principal): ResponseEntity<SignUpLinkDto> {
        val link = signUpService.replaceLink()
        // Neither the code nor the link is logged.
        auditLogger.log(eventType = "ADMIN_SIGNUP_LINK_CHANGE", actorId = UUID.fromString(principal.name))
        return noStore(link)
    }

    private fun noStore(link: String) =
        ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(SignUpLinkDto(link))
}
