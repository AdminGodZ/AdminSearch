export const AUTOCOMPLETE_MAX_SUGGESTIONS = 8;
export const AUTOCOMPLETE_MIN_QUERY_LENGTH = 2;
export const AUTOCOMPLETE_MAX_QUERY_LENGTH = 128;
export const SEARCH_QUERY_MAX_LENGTH = 512;
export const SEARCH_CURSOR_MAX_LENGTH = 4096;
export const SEARCH_MAX_PAGE = 12;

/** Language tags the search accepts, such as "de" or "zh-Hant-TW". */
export const LANGUAGE_TAG = /^(?=.{2,16}$)[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu;
