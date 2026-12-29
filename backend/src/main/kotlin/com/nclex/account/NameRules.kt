package com.nclex.account

/** Invisible characters, such as bidi overrides, could disguise a name; lone surrogates can't be stored. */
private val FORBIDDEN_NAME_CATEGORIES = setOf(Character.CONTROL, Character.FORMAT, Character.SURROGATE).map { it.toInt() }
/** Joins emoji such as family or flag sequences. */
private const val ZERO_WIDTH_JOINER = 0x200D

fun hasHiddenCharacters(name: String): Boolean =
    name.codePoints().anyMatch { it != ZERO_WIDTH_JOINER && Character.getType(it) in FORBIDDEN_NAME_CATEGORIES }

/** Empty, or nothing but joiners. */
fun showsNothing(name: String): Boolean = name.codePoints().allMatch { it == ZERO_WIDTH_JOINER }
