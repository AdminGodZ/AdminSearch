import { SETTINGS_COOKIE_NAME } from "@/features/settings/lib/preferences";
import {
  type AppearanceMode,
  appearanceModes,
} from "@/features/settings/lib/themes";

/**
 * Hands the stored appearance to next-themes, which prefers its local storage
 * entry over its default: an old entry would carry a session-only appearance
 * into the next session.
 *
 * The cookie is read when the script runs. The value the page was rendered
 * with may be outdated by then, and writing it would undo a choice made in
 * another tab while this one was loading.
 */
export function getAppearanceScript(renderedMode: AppearanceMode) {
  return [
    `let mode=${JSON.stringify(renderedMode)};`,
    "try{",
    `const cookie=/(?:^|; )${SETTINGS_COOKIE_NAME}=([^;]*)/.exec(document.cookie);`,
    "const stored=JSON.parse(decodeURIComponent(cookie[1])).settings.theme;",
    `if(${JSON.stringify(appearanceModes)}.includes(stored))mode=stored`,
    "}catch{}",
    'try{localStorage.setItem("theme",mode)}catch{}',
  ].join("");
}
