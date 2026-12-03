import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { Footer } from "@/components/site/footer";
import { PageHeader } from "@/components/site/page-header";

const SECTIONS = [
  "searchRequests",
  "browserStorage",
  "rateLimiting",
  "externalContent",
  "hosting",
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");

  return { title: t("privacyTitle") };
}

export default async function PrivacyPage() {
  const t = await getTranslations("Privacy");

  return (
    <main className="flex min-h-screen flex-col bg-background">
      <PageHeader />

      <div className="flex-1 px-6 py-16 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-3xl space-y-6">
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              {t("title")}
            </h1>
            <p className="text-sm leading-6 text-[var(--text-body)]">
              {t("intro")}
            </p>
          </div>

          {SECTIONS.map((section) => (
            <section key={section} className="space-y-3">
              <h2 className="text-lg font-medium text-foreground">
                {t(`${section}Title`)}
              </h2>
              <p className="text-sm leading-7 text-[var(--text-body)]">
                {t(`${section}Body`)}
              </p>
            </section>
          ))}

          <section className="space-y-3">
            <h2 className="text-lg font-medium text-foreground">
              {t("sourceTitle")}
            </h2>
            <p className="text-sm leading-7 text-[var(--text-body)]">
              {t.rich("sourceBody", {
                link: (chunks) => (
                  <a
                    href="https://github.com/AdminGodZ/AdminSearch"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="font-medium text-foreground underline underline-offset-4 transition-colors hover:text-foreground/70"
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </section>

          <p className="text-xs leading-5 text-[var(--text-soft)]">
            {t("lastUpdated")}
          </p>
        </div>
      </div>

      <Footer />
    </main>
  );
}
