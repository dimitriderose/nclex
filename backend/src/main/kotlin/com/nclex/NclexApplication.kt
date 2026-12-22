package com.nclex

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.autoconfigure.mail.MailSenderAutoConfiguration
import org.springframework.boot.runApplication

// The mail sender is built by EmailConfig; keep Boot's spring.mail.* auto-configuration out of it.
@SpringBootApplication(exclude = [MailSenderAutoConfiguration::class])
class NclexApplication

fun main(args: Array<String>) {
    runApplication<NclexApplication>(*args)
}
