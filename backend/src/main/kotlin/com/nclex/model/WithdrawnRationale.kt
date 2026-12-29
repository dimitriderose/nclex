package com.nclex.model

import jakarta.persistence.*

@Entity
@Table(name = "withdrawn_rationales")
data class WithdrawnRationale(
    @Id
    @Column(name = "rationale_hash", length = 64)
    val rationaleHash: String
)
