package com.nclex.textbook

/** One instance for all tests, as loading the books takes a moment. */
val sharedTextbooks: TextbookService by lazy { TextbookService() }
