package com.nclex.model

import jakarta.persistence.*

/** The single row that holds the current sign-up link's code; null until one is first made. */
@Entity
@Table(name = "signup_code")
class SignUpCode(
    @Id
    val id: Short = 1,

    @Column(length = 64)
    var code: String? = null
)
