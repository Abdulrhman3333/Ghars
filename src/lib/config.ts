/** Single source of truth for the certificate label. Change it here only. */
export const CERTIFICATE_LABEL = 'شهادة غرس';
export const CERTIFICATE_LABEL_EN = 'Ghars Certificate';

export const APP_NAME = 'غَرْس';

export const CONTACT_METHODS = ['telegram', 'whatsapp', 'zoom', 'google_meet', 'other'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

export const PASSWORD_MIN_LENGTH = 8;

/** Default Mushaf page: Page 582 (Surah An-Naba' — سورة النبأ, start of Juz' 30). */
export const DEFAULT_MUSHAF_PAGE = 582;

