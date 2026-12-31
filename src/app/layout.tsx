import type { Metadata } from "next";
import { Wix_Madefor_Text } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { InputModality } from "@/components/providers/input-modality";
import { ThemePreferencesSync } from "@/components/providers/theme-preferences-sync";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { getAppearanceScript } from "@/features/settings/lib/appearance-script";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  GLOBAL_CLIENT_MESSAGE_NAMESPACES,
  pickClientMessages,
} from "@/i18n/client-messages";
import "./globals.css";

const madefor = Wix_Madefor_Text({
  subsets: ["latin"],
  variable: "--font-madefor",
});
const DEFAULT_METADATA_BASE = "http://localhost:3000";

function getMetadataBase() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_APP_URL ?? DEFAULT_METADATA_BASE;

  if (!URL.canParse(configuredUrl)) {
    return new URL(DEFAULT_METADATA_BASE);
  }

  const metadataBase = new URL(configuredUrl);

  return metadataBase.protocol === "http:" || metadataBase.protocol === "https:"
    ? metadataBase
    : new URL(DEFAULT_METADATA_BASE);
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");

  return {
    metadataBase: getMetadataBase(),
    title: {
      default: "AdminSearch",
      template: "AdminSearch - %s",
    },
    description: t("description"),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [locale, messages, preferences] = await Promise.all([
    getLocale(),
    getMessages(),
    getPersistedPreferences(),
  ]);

  return (
    <html
      lang={locale}
      // Next.js then jumps to the top of a new page instead of scrolling there.
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`min-h-full font-sans ${madefor.variable}`}
    >
      <body className="min-h-screen bg-background text-foreground antialiased">
        {/* Browsers offer AdminSearch as a search engine because of this. */}
        <link
          rel="search"
          type="application/opensearchdescription+xml"
          title="AdminSearch"
          href="/opensearch.xml"
        />
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: The script is fixed except for one of three appearance modes.
          dangerouslySetInnerHTML={{
            __html: `{${getAppearanceScript(preferences.settings.theme)}}`,
          }}
        />
        <NextIntlClientProvider
          messages={pickClientMessages(
            messages,
            GLOBAL_CLIENT_MESSAGE_NAMESPACES,
          )}
        >
          <ThemeProvider
            attribute="class"
            defaultTheme={preferences.settings.theme}
            enableSystem
          >
            <InputModality />
            <ThemePreferencesSync />
            {children}
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
