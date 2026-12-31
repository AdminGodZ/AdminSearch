import type { Metadata } from "next";
import { getMessages, getTranslations } from "next-intl/server";

import { ScopedIntlClientProvider } from "@/components/providers/scoped-intl-client-provider";
import { Footer } from "@/components/site/footer";
import { PageHeader } from "@/components/site/page-header";
import { SettingsPageClient } from "@/features/settings/components/settings-page-client";
import { engineGroupKeys } from "@/features/settings/lib/preferences";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  pickClientMessages,
  ROUTE_CLIENT_MESSAGE_NAMESPACES,
} from "@/i18n/client-messages";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");

  return { title: t("settingsTitle") };
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ engines?: string }>;
}) {
  const [messages, preferences, params] = await Promise.all([
    getMessages(),
    getPersistedPreferences(),
    searchParams,
  ]);
  const initialEngineGroup = engineGroupKeys.find(
    (key) => key === params.engines,
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="flex flex-1 flex-col">
        <ScopedIntlClientProvider
          messages={pickClientMessages(
            messages,
            ROUTE_CLIENT_MESSAGE_NAMESPACES.settings,
          )}
        >
          <SettingsPageClient
            key={initialEngineGroup ?? "settings"}
            initialEngineGroup={initialEngineGroup}
            initialPreferences={preferences}
          />
        </ScopedIntlClientProvider>
      </main>
      <Footer />
    </div>
  );
}
