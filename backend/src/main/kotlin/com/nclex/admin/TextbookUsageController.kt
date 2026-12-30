package com.nclex.admin

import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/admin/textbook-usage")
@PreAuthorize("hasRole('ADMIN')")
class TextbookUsageController(private val kpiService: KpiService) {

    @GetMapping
    fun textbookUsage(): List<TextbookUsageDto> = kpiService.textbookUsage()
}
