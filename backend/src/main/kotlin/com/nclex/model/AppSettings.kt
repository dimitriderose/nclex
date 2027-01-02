package com.nclex.model

import jakarta.persistence.*

/** The single row of what an admin has chosen for the whole site. */
@Entity
@Table(name = "app_settings")
class AppSettings(
    @Id
    val id: Short = 1,

    /** Null until an admin chooses. */
    @Column(name = "two_factor_required")
    var twoFactorRequired: Boolean? = null
)
