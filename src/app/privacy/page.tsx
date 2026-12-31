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
    <div className="flex min-h-dvh flex-col">
      <PageHeader />

      <main className="flex-1 px-4 pt-6 pb-16 md:pt-8 md:pr-6 md:pl-[204px]">
        <div className="max-w-[652px] text-[15px] leading-[1.7] text-body">
          <h1 className="text-[32px] leading-10 font-semibold tracking-[-0.03em] text-foreground">
            {t("title")}
          </h1>
          <p className="mt-3">{t("intro")}</p>

          {SECTIONS.map((section) => (
            <section key={section} className="mt-9">
              <h2 className="text-lg leading-7 font-medium tracking-[-0.011em] text-foreground">
                {t(`${section}Title`)}
              </h2>
              <p className="mt-1.5">{t(`${section}Body`)}</p>
            </section>
          ))}

          <section className="mt-9">
            <h2 className="text-lg leading-7 font-medium tracking-[-0.011em] text-foreground">
              {t("sourceTitle")}
            </h2>
            <p className="mt-1.5">
              {t.rich("sourceBody", {
                link: (chunks) => (
                  <a
                    href="https://github.com/AdminGodZ/AdminSearch"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-link underline-offset-3 hover:underline"
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </section>

          <p className="mt-9 text-[13px] text-muted-foreground">
            {t("lastUpdated")}
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
