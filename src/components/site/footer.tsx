import Link from "next/link";
import { useTranslations } from "next-intl";

import { LanguageSelect } from "@/components/site/language-select";

const linkClassName =
  "rounded-full px-3 py-2 transition-colors hover:text-foreground";

export function Footer() {
  const t = useTranslations("Footer");

  return (
    <footer className="flex h-14 shrink-0 items-center justify-between px-1 text-[13px] text-muted-foreground md:px-3">
      <LanguageSelect />
      <nav className="flex items-center">
        <Link href="/privacy" prefetch className={linkClassName}>
          {t("privacy")}
        </Link>
        <a
          href="https://github.com/AdminGodZ/AdminSearch"
          target="_blank"
          rel="noreferrer noopener"
          aria-label={t("sourceCodeAria")}
          className={linkClassName}
        >
          {t("sourceCode")}
        </a>
      </nav>
    </footer>
  );
}
