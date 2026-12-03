import { Settings } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";

import { LanguageSelect } from "@/components/site/language-select";
import { ThemeToggle } from "@/components/site/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type HeaderProps = ComponentProps<"header"> & {
  /** Forces white controls in dark mode, used over the home page backdrop. */
  inverted?: boolean;
};

export function Header({
  className,
  inverted = false,
  ...headerProps
}: HeaderProps) {
  const t = useTranslations("Header");
  const invertedClassName = inverted
    ? "dark:text-white dark:[&_svg]:text-white"
    : undefined;

  return (
    <header
      className={cn("flex w-full items-center", className)}
      {...headerProps}
    >
      <div className="flex w-full items-center justify-end gap-2 sm:gap-3">
        <LanguageSelect className={invertedClassName} />
        <ThemeToggle className={invertedClassName} />
        <Button
          asChild
          variant="chrome"
          size="header"
          className={cn("w-10 min-w-0 cursor-pointer px-0", invertedClassName)}
        >
          <Link href="/settings" aria-label={t("settings")}>
            <Settings className="size-4.5" />
          </Link>
        </Button>
      </div>
    </header>
  );
}
