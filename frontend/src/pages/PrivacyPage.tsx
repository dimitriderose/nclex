import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { BackChevron } from '../components/BackChevron'
import { PRIVACY_CHANGE } from '../data/privacy-change'
import { hasTakenEffect, isMentioned, longDate, noticeText } from '../services/privacy-notice'
import '../components/PlaceHeader.css'
import '../styles/PrivacyPage.css'

const CONTACT = 'dimitri.derose@gmail.com'

const contact = <strong><a href={`mailto:${CONTACT}`}>{CONTACT}</a></strong>

/** The announced change, from its announcement until a month after it takes effect. */
function ChangeBox() {
  const change = PRIVACY_CHANGE
  if (!change || !isMentioned(change)) return null
  return (
    <div className="privacy-change">
      <h2>What {hasTakenEffect(change) ? 'changed' : 'changes'} on {longDate(change.effectiveOn)}</h2>
      <p>{noticeText(change)} You can download your data or delete your account in Settings.</p>
    </div>
  )
}

// A change to what the app stores, logs or sends to other companies must update this page.
export function PrivacyPage() {
  // "/" may open on case studies, so a student from Settings goes back there.
  const fromSettings = useLocation().state?.from === 'settings'
  useEffect(() => {
    document.title = 'NCLEX Trainer privacy policy'
    // The scroll position of the page before would otherwise carry over.
    document.documentElement.scrollTop = 0
    return () => { document.title = 'NCLEX Trainer' }
  }, [])

  return (
    <main className="privacy-page">
      <Link className="back-link" to={fromSettings ? '/settings' : '/'}>
        <BackChevron />{fromSettings ? 'Back to Settings' : 'Back to NCLEX Trainer'}
      </Link>
      <article>
        <h1>NCLEX Trainer privacy policy</h1>
        <p>Last updated: January 2, 2027</p>
        <ChangeBox />
        <p>
          NCLEX Trainer is a free study app for the NCLEX-RN exam. We collect what the app needs to run your account
          and track your studying. We don’t sell your information, show ads, or use tracking or analytics services.
        </p>
        <p>The app is run by Dimitri DeRose (“we”, “us”). For privacy questions or requests, write to {contact}.</p>
        <p>
          This policy covers only the copy of the app that Dimitri DeRose runs. The code is open source, so other
          people can run their own copies. Those copies are their responsibility.
        </p>

        <h2>Information we collect</h2>
        <p><strong>Your account</strong></p>
        <ul>
          <li>Your email address, and a display name if you add one.</li>
          <li>Your password, stored only as a one-way hash that we can’t read.</li>
          <li>
            If you create a passkey: its public key and ID, a device name such as “iPhone”, a use counter, and when
            it was created and last used. Your face, fingerprint or PIN never leaves your device.
          </li>
          <li>
            For two-factor sign-in: that it is set up, your authenticator app’s key, stored encrypted, and your
            recovery codes, stored only as a one-way hash that we can’t read.
          </li>
          <li>
            Your settings: exam date, daily study time and default question type, and which privacy notice you last
            closed.
          </li>
        </ul>
        <p><strong>Your studying</strong></p>
        <ul>
          <li>Questions you answered, whether you were right, and when.</li>
          <li>Practice exams and case studies: your answers, scores and time taken.</li>
          <li>
            Totals worked out from your answers, such as topic results, study streak and a readiness score. The
            readiness score is an estimate that only the administrator sees in the app, because it hasn’t been tested
            against real results. It doesn’t decide anything about you, and it is included when you download your
            data.
          </li>
          <li>Questions you flag, flashcards you save and your review schedule.</li>
          <li>Your place in the textbooks, bookmarks, highlights and notes.</li>
          <li>Problems you report with a question, and any comment you add.</li>
        </ul>
        <p><strong>Technical and security records</strong></p>
        <ul>
          <li>
            A log of account and study activity, such as signing in, changing your password or starting an exam.
            Sign-in, account and error entries include your IP address.
          </li>
          <li>If a page crashes: the error, the page address, your IP address and your browser type.</li>
          <li>Our server’s records of visits, which include IP addresses.</li>
        </ul>
        <p>
          Please don’t type information about real patients anywhere in the app. It isn’t designed to hold medical
          records.
        </p>

        <h2>How we use it</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">Why</th>
              <th scope="col">What we use</th>
              <th scope="col">Legal basis, where the law asks for one</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>To run your account and sync your studying</td>
              <td>Account and study information</td>
              <td>Needed to provide the service you signed up for</td>
            </tr>
            <tr>
              <td>To choose questions and build your study plan</td>
              <td>Study information and settings</td>
              <td>Needed to provide the service you signed up for</td>
            </tr>
            <tr>
              <td>To answer you in Voice, and write case studies and flashcards</td>
              <td>What you say or type, and the study information listed under Claude below</td>
              <td>Needed to provide the features you choose to use</td>
            </tr>
            <tr>
              <td>To keep accounts safe, prevent misuse and fix faults</td>
              <td>Technical and security records</td>
              <td>Our legitimate interest in a safe, working app</td>
            </tr>
            <tr>
              <td>To correct questions and see how the app is used and what it costs</td>
              <td>Question reports, activity log and study totals</td>
              <td>Our legitimate interest in improving the app</td>
            </tr>
          </tbody>
        </table>
        <p>
          You need an email address and password to have an account. Everything else you enter is optional, though
          some features won’t work without it.
        </p>

        <h2>Who receives it</h2>
        <p>We share information only with the companies that help run the app, or when the law requires it.</p>
        <p>
          <strong>Anthropic, which makes the Claude AI.</strong> Claude writes practice questions, case studies and
          flashcards, and answers you in Voice. We don’t send Claude your name, email address or IP address. We send:
        </p>
        <ul>
          <li>
            <strong>For Voice:</strong> the text of what you say or type, up to six recent messages from the same
            conversation, and the question on your screen. Once you’ve answered it, your answer is included. We also
            send a summary of your progress, such as results by topic, streak, questions missed today, flagged
            topics, today’s study plan and days until your exam.
          </li>
          <li><strong>For case studies:</strong> the topic you type.</li>
          <li><strong>For flashcards:</strong> the question and its explanation.</li>
          <li>
            <strong>For practice questions:</strong> what kind of question is needed, such as the topic, type and
            difficulty.
          </li>
        </ul>
        <p>
          Anything personal you say or type in these places is sent too, so leave out what you don’t want to share.
          Anthropic says it deletes this content within 30 days, apart from exceptions such as legal duties and
          misuse, and doesn’t train its models on it without our permission. See{' '}
          <a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-commercial-api-data">
            Anthropic’s retention policy
          </a>.
        </p>
        <p>
          <strong>Amazon Web Services, which hosts the app.</strong> The app, its database, its server logs and backup
          copies of the database are kept on Amazon Web Services’ servers. See the{' '}
          <a href="https://aws.amazon.com/privacy/">AWS privacy notice</a>.
        </p>
        <p>
          <strong>The app’s administrator.</strong> An administrator can see your email address, exam date, study
          results and activity log, and can open a read-only view of the app as you see it. Each time that view is
          opened, it is logged.
        </p>

        <h2>Voice and your microphone</h2>
        <p>
          Voice listens only after you turn on the microphone and allow it in your browser. Once you tap Start
          talking or turn on hands-free, the microphone stays on while Voice thinks, and it listens again after each
          reply until you end the conversation or turn it off. In Chrome or Edge on a computer, with one of the
          app’s natural voices, it may also stay on while Voice speaks, so that you can talk to interrupt. You can
          also type instead.
        </p>
        <ul>
          <li>
            <strong>Your browser turns your speech into text.</strong> Depending on the browser, your audio may be
            sent to its maker, such as Google or Apple, under that company’s privacy policy. Our servers receive the
            text, not the recording.
          </li>
          <li>
            <strong>We don’t save Voice conversations to your account.</strong> The conversation is cleared when you
            leave or reload the page. Anthropic’s retention, described above, still applies.
          </li>
          <li>
            <strong>The app’s natural voices run on our own server.</strong> If you pick an online voice in Voice
            settings instead, the words it speaks go to that voice’s maker, such as Google or Microsoft.
          </li>
        </ul>

        <h2>Cookies and information kept on your device</h2>
        <p>
          We use two cookies, <code>nclex_token</code> and <code>nclex_refresh</code>, only to keep you signed in.
          The longest lasts 7 days and is renewed while you use the app.
        </p>
        <p>
          The app also stores information in your browser so that it loads quickly and works offline. This includes
          app files, practice questions, your review questions, bookmarks, highlights and notes, and changes waiting
          to sync. While you are signed in, it also includes your email address and display name.
        </p>
        <p>
          Signing out doesn’t erase your saved study information from that browser. On a shared device, clear the
          browser’s data for this site after signing out.
        </p>
        <p>
          We don’t track you across other websites, so the app doesn’t respond differently to “Do Not Track” or
          similar browser signals. Voice may suggest YouTube links. If you open one, YouTube’s own policy applies.
          Settings and the error screen link to GitHub. Anything you post there is public, and GitHub’s own policy
          applies.
        </p>

        <h2>How long we keep it</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">Information</th>
              <th scope="col">Kept until</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Account and study information</td>
              <td>Your account is deleted</td>
            </tr>
            <tr>
              <td>Bookmarks and highlights you delete, with their notes</td>
              <td>
                What you wrote or highlighted is erased when the deletion syncs. An empty marker stays until your
                account is deleted, so your other devices remove them too
              </td>
            </tr>
            <tr>
              <td>Activity log entries linked to your account</td>
              <td>They are 90 days old, or your account is deleted if that is sooner</td>
            </tr>
            <tr>
              <td>Log entries not linked to an account, such as failed sign-ins with an IP address</td>
              <td>They are 90 days old</td>
            </tr>
            <tr>
              <td>Server logs, which can include your IP address</td>
              <td>About 90 days after they are written</td>
            </tr>
            <tr>
              <td>Backup copies of the database</td>
              <td>30 days. If new backups stop working, the last few are kept until they work again</td>
            </tr>
            <tr>
              <td>Question reports</td>
              <td>
                We no longer need them. Your account link is removed when your account is deleted, but your comment
                stays
              </td>
            </tr>
          </tbody>
        </table>

        <h2>Deleting your account</h2>
        <p>
          You can delete your account in Settings. You are signed out at once, and your account is deleted 30 days
          later. Until then you can cancel by signing in with your email address and password.
        </p>
        <p>
          After 30 days, your account, your study information and the log entries linked to you are permanently
          deleted. The exceptions are in the table above. Backup copies made before then still hold them, until those
          copies are 30 days old.
        </p>
        <p>
          Information saved in a browser is removed from the one where you asked for the deletion. On any other
          device, clear the browser’s data for this site.
        </p>

        <h2>Your choices and rights</h2>
        <p>
          You can view your progress and change your name, email address and study settings in the app at any time.
          You can also delete individual flags, bookmarks, highlights, notes and passkeys, and download a copy of
          your data in Settings.
        </p>
        <p>Depending on where you live, you may have the right to:</p>
        <ul>
          <li>get a copy of your information, including in a form you can move elsewhere</li>
          <li>correct or delete it</li>
          <li>object to or limit how we use it</li>
          <li>withdraw a permission you gave, such as microphone access in your browser settings</li>
        </ul>
        <p>
          To use any of these rights, write to {contact}. We’ll answer within 30 days. We may ask you to show that
          the account is yours, and we won’t treat you differently for asking.
        </p>
        <p>
          If you are in the European Economic Area, the UK or Switzerland, you can also complain to your data
          protection authority.
        </p>

        <h2>Where your information is processed</h2>
        <p>
          We and the companies above may process your information in the United States and other countries, whose
          privacy laws may differ from yours. Where the law requires it, we rely on safeguards such as standard
          contractual clauses for these transfers.
        </p>

        <h2>Security</h2>
        <p>
          Passwords are hashed, sign-in cookies can’t be read by scripts on the page, and repeated sign-in attempts
          are limited. No online service is completely secure. If a breach affects your information, we’ll tell you
          and the authorities where the law requires it.
        </p>

        <h2>Age limit</h2>
        <p>
          The app is for people aged 18 and over. We don’t knowingly collect information from anyone younger. If you
          think someone under 18 has made an account, write to us and we’ll delete it.
        </p>

        <h2>Changes to this policy</h2>
        <p>
          We’ll post any change on this page with a new date. If a change is significant, we’ll also show a
          notice in the app before it takes effect.
        </p>
      </article>
    </main>
  )
}
