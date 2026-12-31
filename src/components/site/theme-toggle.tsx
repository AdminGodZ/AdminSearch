"use client";

import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { useThemeTransition } from "@/components/providers/use-theme-transition";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const t = useTranslations("ThemeToggle");
  const { resolvedTheme, setTheme } = useThemeTransition();

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      aria-label={t("label")}
    >
      <Sun className="size-5 dark:hidden" strokeWidth={1.75} />
      <Moon className="hidden size-5 dark:block" strokeWidth={1.75} />
    </Button>
  );
}
