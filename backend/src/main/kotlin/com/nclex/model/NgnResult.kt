package com.nclex.model

import jakarta.persistence.*
import java.time.Instant
import java.util.UUID

@Entity
@Table(name = "ngn_results")
data class NgnResult(
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    val id: UUID = UUID.randomUUID(),

    @Column(name = "user_id", nullable = false)
    val userId: UUID,

    @Column(name = "case_id", nullable = false)
    val caseId: String,

    @Column(name = "question_id", nullable = false)
    val questionId: String,

    @Column(nullable = false)
    val topic: String,

    @Column(name = "ncjmm_step")
    val ncjmmStep: String? = null,

    @Column(nullable = false)
    val score: Int,

    @Column(name = "max_score", nullable = false)
    val maxScore: Int,

    @Column(name = "answered_at", nullable = false, updatable = false)
    val answeredAt: Instant,

    /** Client Needs category; null when the client sent none. */
    @Column
    val category: String? = null
)
