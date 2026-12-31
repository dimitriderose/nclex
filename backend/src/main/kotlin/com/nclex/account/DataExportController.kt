package com.nclex.account

import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.config.extractUserId
import com.nclex.config.resolveClientIp
import com.nclex.exception.RateLimitException
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.CacheControl
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

private const val FILE_NAME = "nclex-trainer-data.json"

/** Under /api/account, which view-as is refused, so only the student can download their data. */
@RestController
@RequestMapping("/api/account/export")
class DataExportController(
    private val dataExportService: DataExportService,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger
) {

    @GetMapping
    fun export(httpRequest: HttpServletRequest): ResponseEntity<DataExport> {
        val userId = extractUserId(httpRequest)
        if (!rateLimitService.tryConsumeExport(userId.toString())) {
            throw RateLimitException("You've downloaded your data several times this hour. Please try again later.")
        }
        val export = dataExportService.export(userId)
        auditLogger.log("AUTH_DATA_EXPORTED", userId, ipAddress = resolveClientIp(httpRequest))

        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(FILE_NAME).build().toString())
            .cacheControl(CacheControl.noStore())
            .contentType(MediaType.APPLICATION_JSON)
            .body(export)
    }
}
