// The language plain helpers (showDate, messageFor) use outside React. The i18n bridge in the providers keeps it in
// step with the language the page is rendered in; until then, and in tests, it is English.
let current = 'en-NG';

export const displayLocale = (): string => current;
export function setDisplayLocale(intlLocale: string) {
  current = intlLocale;
}
