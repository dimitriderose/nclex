export interface PrivacyChange {
  /** yyyy-mm-dd. Accounts created on or after it are not shown the pop-up. */
  announcedOn: string
  /** yyyy-mm-dd, when the change takes effect. Also how a closed notice is remembered. */
  effectiveOn: string
  /** The notice's text before effectiveOn. */
  before: string
  /** The notice's text from effectiveOn. */
  after: string
}

// null: nothing to announce. To announce a change, fill this in at least 30 days before
// effectiveOn, and update the policy page (pages/PrivacyPage.tsx) in the same change.
export const PRIVACY_CHANGE = null as PrivacyChange | null
