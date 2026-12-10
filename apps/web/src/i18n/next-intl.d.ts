import type en from './messages/en.json';

// English is the source of every key: t('…') is checked against it at compile time.
declare module 'next-intl' {
  interface AppConfig {
    Messages: typeof en;
  }
}
