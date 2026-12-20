export const APP_NAME = 'غَرْس';

export const CONTACT_METHODS = ['telegram', 'whatsapp', 'zoom', 'google_meet', 'other'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

export const PASSWORD_MIN_LENGTH = 8;
export const SUGGESTION_MAX_LENGTH = 2000;

/** Default Mushaf page: Page 582 (Surah An-Naba' — سورة النبأ, start of Juz' 30). */
export const DEFAULT_MUSHAF_PAGE = 582;
