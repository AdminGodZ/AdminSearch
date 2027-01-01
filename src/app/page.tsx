import type { Metadata } from "next";
import { headers } from "next/headers";
import { after } from "next/server";
import { getMessages } from "next-intl/server";

import { ScopedIntlClientProvider } from "@/components/providers/scoped-intl-client-provider";
import { Brand } from "@/components/site/brand";
import { Footer } from "@/components/site/footer";
import { PageHeader } from "@/components/site/page-header";
import { HomeSearchFormClient } from "@/features/search/components/home-search-form-client";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  pickClientMessages,
  ROUTE_CLIENT_MESSAGE_NAMESPACES,
} from "@/i18n/client-messages";
import { warmUpBrowserLane } from "@/server/engines/browser";

export const metadata: Metadata = {
  title: {
    absolute: "AdminSearch",
  },
};

export default async function Home() {
  const [requestHeaders, messages, preferences] = await Promise.all([
    headers(),
    getMessages(),
    getPersistedPreferences(),
  ]);

  // A search will probably follow, and Google's browser needs a few seconds
  // to start. Only browsers send this header, so crawlers start nothing.
  if (
    preferences.engines.general.has("google") &&
    requestHeaders.has("sec-fetch-site")
  ) {
    after(warmUpBrowserLane);
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader isHome />

      {/* The space above and below keeps the field a little over the middle. */}
      <main className="flex flex-1 flex-col items-center px-4 pb-6 before:flex-[2] after:flex-[3]">
        <h1>
          <Brand className="text-[38px] sm:text-[52px]" />
        </h1>
        <div className="mt-8 w-full max-w-[600px] sm:mt-10">
          <ScopedIntlClientProvider
            messages={pickClientMessages(
              messages,
              ROUTE_CLIENT_MESSAGE_NAMESPACES.home,
            )}
          >
            <HomeSearchFormClient initialPreferences={preferences} />
          </ScopedIntlClientProvider>
        </div>
      </main>

      <Footer />
    </div>
  );
}
