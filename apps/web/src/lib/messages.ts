import { ApiError } from './api';

/** What to tell a person for each failure the API can name. Screens use the API's own message unless one is better said here. */
const SAY: Record<string, string> = {
  INVALID_CREDENTIALS:
    'E-mail or password is not correct. After 5 failed attempts your account is locked for 15 minutes.',
  ACCOUNT_LOCKED: 'Too many attempts. Try again in 15 minutes, or reset your password.',
  EMAIL_NOT_VERIFIED: 'Confirm your e-mail first. We can send the link again.',
  SUBSCRIPTION_READ_ONLY:
    'Your subscription has lapsed, so you can view and export but not change records. Choose a plan to carry on.',
  USER_LIMIT_REACHED: 'Your plan has no free seats. Upgrade to add more people.',
  MODULE_NOT_IN_PLAN: 'This part of Barakah Suite is not in your plan.',
  FORBIDDEN: 'You do not have permission to do that.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  HTTP_429: 'Too many requests. Wait a moment and try again.',
};

/** Why a Google sign-in did not finish, by the code the API puts in the address it sends people back with. */
const GOOGLE_SAY: Record<string, string> = {
  GOOGLE_CANCELLED:
    'Google sign-in was cancelled. You can try again or use your e-mail and password.',
  GOOGLE_EMAIL_UNVERIFIED:
    'Google has not verified that e-mail address, so we cannot use it to sign you in.',
  GOOGLE_MISMATCH:
    'A different Google account is already linked to this e-mail address. Sign in with that one, or use your password.',
  GOOGLE_IN_USE: 'That Google account is already linked to another person.',
  ACCOUNT_DISABLED: 'This account is disabled. Contact support.',
  // Which step of the round trip broke. The first one is the usual reason it works on a computer but not on a phone.
  GOOGLE_NO_COOKIE:
    'Your browser did not keep the sign-in that was started. This usually happens when the page was opened inside another app (WhatsApp, Facebook, Gmail) or when cookies are blocked. Open this site in Chrome or Safari, allow cookies, and try again.',
  GOOGLE_EXPIRED: 'That sign-in took too long or has expired. Please try again.',
  GOOGLE_STATE:
    'That sign-in did not match the one started from this page. Please try again from here.',
  GOOGLE_EXCHANGE:
    'Google would not complete the sign-in. Please try again, and tell us if it keeps happening.',
  // Google said yes, but this browser did not stay signed in afterwards.
  GOOGLE_SESSION:
    'You signed in with Google, but your browser did not stay signed in. Check that cookies are allowed for this site, open it in Chrome or Safari rather than inside another app, and try again.',
};
export const googleErrorMessage = (code: string): string =>
  GOOGLE_SAY[code] ?? 'We could not sign you in with Google. Please try again.';

export function messageFor(e: unknown): string {
  if (e instanceof ApiError) return SAY[e.code] ?? e.message;
  if (e instanceof TypeError)
    return 'We could not reach the server. Check your connection; nothing was lost.';
  return 'Something went wrong. Nothing was lost; please try again.';
}

/** A request reference to quote to support, only for failures that are ours. */
export const referenceFor = (e: unknown): string | undefined =>
  e instanceof ApiError && e.status >= 500 ? e.requestId : undefined;

/** The password rules the API reports by code, in words. */
const PASSWORD_ISSUE: Record<string, string> = {
  TOO_SHORT: 'Use at least 10 characters.',
  TOO_COMMON: 'That password is too common. Choose something less guessable.',
  NEEDS_LETTER_AND_DIGIT: 'Include at least one letter and one number.',
  REPEATED: 'Do not repeat one character.',
  CONTAINS_EMAIL: 'Do not use your e-mail name inside the password.',
};
export const passwordProblems = (e: unknown): string[] =>
  e instanceof ApiError && e.code === 'WEAK_PASSWORD'
    ? e.errors.map((x) => PASSWORD_ISSUE[x.code] ?? x.message)
    : [];
