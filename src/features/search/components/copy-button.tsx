"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

const COPIED_MS = 1600;

export function CopyButton({
  className,
  label,
  text,
}: {
  className?: string;
  /** What the button does, for screen readers. */
  label: string;
  text: string;
}) {
  const t = useTranslations("Search");
  const [copied, setCopied] = useState(false);
  const [canCopy, setCanCopy] = useState(false);

  useEffect(() => {
    // Browsers only offer the clipboard over HTTPS and on this computer.
    setCanCopy(Boolean(navigator.clipboard));
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timeoutId = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timeoutId);
  }, [copied]);

  if (!canCopy) {
    return null;
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={className}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
      aria-label={copied ? t("copied") : label}
    >
      {copied ? (
        <Check className="size-4.5 animate-in zoom-in-50 text-foreground duration-200" />
      ) : (
        <Copy className="size-4.5" strokeWidth={1.75} />
      )}
    </Button>
  );
}
