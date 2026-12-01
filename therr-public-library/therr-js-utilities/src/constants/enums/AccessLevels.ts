enum AccessLevels {
  DEFAULT = 'user.default', // Added on sign-up from web or mobile app
  DASHBOARD_SIGNUP = 'user.dashboard.default', // Added on sign-up from web dashboard
  DASHBOARD_SUBSCRIBER_BASIC = 'user.dashboard.subscriber.basic', // Added in Payment processor webhooks when user subscribes
  DASHBOARD_SUBSCRIBER_PRO = 'user.dashboard.subscriber.pro', // Added in Payment processor webhooks when user subscribes
  DASHBOARD_SUBSCRIBER_PREMIUM = 'user.dashboard.subscriber.premium', // Added in Payment processor webhooks when user subscribes
  DASHBOARD_SUBSCRIBER_AGENCY = 'user.dashboard.subscriber.agency', // Added in Payment processor webhooks when user subscribes
  /**
   * Added after successfully verifying email before required user properties are included
   */
  EMAIL_VERIFIED_MISSING_PROPERTIES = 'user.verified.email.missing.props',
  EMAIL_VERIFIED = 'user.verified.email', // Added after successfully verifying email and required user properties are included
  MOBILE_VERIFIED = 'user.verified.mobile', // Added after successfully verify phone number
  SUPER_ADMIN = 'user.admin.super', // Added manually to Therr admins
  ORGANIZATIONS_ADMIN = 'user.organizations.admin', // Default role for organization creator
  ORGANIZATIONS_BILLING = 'user.organizations.billing', // Assigned by organization admin when adding a billing user
  ORGANIZATIONS_MANAGER = 'user.organizations.manager', // Assigned by organization admin when adding a manager user
  ORGANIZATIONS_READ = 'user.organizations.read', // Assigned by organization admin when adding a read only user
  ORGANIZATIONS_SUBSCRIBER = 'user.organizations.subscriber', // Assigned by white-label organization admin when adding a subscriber/customer
  API_ACCESS = 'user.api.access', // Granted to dashboard subscribers to enable API key management
  /**
   * Added after a verified Google Play subscription to Friends with Habits Plus
   * (users-service habitsPremium handler), and removed when the subscription
   * lapses or is refunded — by the daily digest's reconcile pass and the Play
   * RTDN handler (users-service handlers/helpers/subscriptionReconcile.ts). Distinct from HABITS_LIFETIME so a lapse revocation
   * never catches a one-time founder; gates read both via
   * `hasHabitsPremiumEntitlement` rather than testing either directly.
   */
  HABITS_PREMIUM = 'user.habits.premium',
  /**
   * Added after a verified Google Play purchase of the one-time founder
   * "free for life" product (the Founder Pass), or by the referral reward.
   * Deliberately distinct from HABITS_PREMIUM: a lapsed subscription loses
   * HABITS_PREMIUM, and someone who paid once for life must never be caught by
   * that. Removed only when Play voids (refunds) the founder purchase and no
   * other grant stands behind it. Gates read both via
   * `hasHabitsPremiumEntitlement` rather than testing either directly.
   */
  HABITS_LIFETIME = 'user.habits.lifetime',
  /**
   * Marks a store-review or QA account (e.g. the login handed to Google Play review).
   * Granted by users-service from the TEST_ACCOUNT_EMAILS env var, never by sign-up.
   * Content these accounts create is kept off every surface real users can reach, and
   * users-service periodically purges it. Read via `isTestAccount`, not directly.
   * See docs/TEST_ACCOUNTS.md.
   */
  TEST_ACCOUNT = 'user.test.account',
}

export default AccessLevels;
