package com.nclex.model

import jakarta.persistence.*
import java.time.Instant

@Entity
@Table(name = "pulled_case_studies")
data class PulledCaseStudy(
    @Id
    @Column(name = "case_id")
    val caseId: String,

    @Column(name = "pulled_at", nullable = false, updatable = false)
    val pulledAt: Instant = Instant.now()
)
