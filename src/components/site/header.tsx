import { Settings } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { ThemeToggle } from "@/components/site/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function HeaderActions({ className }: { className?: string }) {
  const t = useTranslations("Header");

  return (
    <div
      data-top-row=""
      className={cn("-mr-2 flex shrink-0 items-center gap-0.5", className)}
    >
      <ThemeToggle />
      <Button asChild variant="ghost" size="icon">
        <Link href="/settings" prefetch aria-label={t("settings")}>
          <Settings className="size-5" strokeWidth={1.75} />
        </Link>
      </Button>
    </div>
  );
}
