import { THEME_INIT_SCRIPT } from '../theme';

/**
 * The script that applies the saved theme before the page paints. Put it once in <head> of each app's root layout, with the
 * request's CSP nonce (the scripts' content-security-policy only runs scripts that carry it).
 */
export function ThemeScript({ nonce }: { nonce?: string }) {
  // Browsers hide a script's nonce from the page once it has run, which React reads as a mismatch with the server's HTML. It is
  // not one, so that single known difference is silenced here, on this element only.
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
    />
  );
}
