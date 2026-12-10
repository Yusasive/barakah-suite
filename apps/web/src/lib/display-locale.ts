// The language plain helpers (showDate, messageFor) use outside React. The i18n bridge in the providers keeps it in
// step with the language the page is rendered in; until then, and in tests, it is English.
let current = 'en-NG';

export const displayLocale = (): string => current;
export function setDisplayLocale(intlLocale: string) {
  current = intlLocale;
}

// Month names are kept here, not asked of the browser: Chrome (desktop and Android) has no Hausa date data and quietly
// answers in US English. The Hausa names are CLDR's.
const MONTHS: Record<'en' | 'ha', Record<'short' | 'long', string[]>> = {
  en: {
    short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    long: [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
  },
  ha: {
    short: ['Jan', 'Fab', 'Mar', 'Afi', 'May', 'Yun', 'Yul', 'Agu', 'Sat', 'Okt', 'Nuw', 'Dis'],
    long: [
      'Janairu',
      'Faburairu',
      'Maris',
      'Afirilu',
      'Mayu',
      'Yuni',
      'Yuli',
      'Agusta',
      'Satumba',
      'Oktoba',
      'Nuwamba',
      'Disamba',
    ],
  },
};
const lang = (): 'en' | 'ha' => (current.startsWith('ha') ? 'ha' : 'en');

/** a month's name in the page's language; month is 1 to 12 */
export const monthName = (month: number, style: 'short' | 'long' = 'short'): string =>
  MONTHS[lang()][style][month - 1] ?? String(month);

/**
 * A calendar day (YYYY-MM-DD, or the date part of an ISO time read in Lagos) the way the app writes it:
 * short "7 Nov 2026" / "7 Nuw 2026", long "7 November 2026" / "7 Nuwamba, 2026".
 */
export function formatDay(day: string, style: 'short' | 'long' = 'short'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return day;
  const d = Number(m[3]);
  const name = monthName(Number(m[2]), style);
  return style === 'long' && lang() === 'ha' ? `${d} ${name}, ${m[1]}` : `${d} ${name} ${m[1]}`;
}

/** the calendar day an instant falls on in Lagos, written as formatDay writes it */
export const formatLagosDay = (at: Date | string, style: 'short' | 'long' = 'short'): string =>
  formatDay(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(at)),
    style,
  );

/** the time of day in Lagos, 24-hour "14:05" (the same in both languages) */
export const formatLagosTime = (at: Date | string): string =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  }).format(new Date(at));
