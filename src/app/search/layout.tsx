import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";

import { ScopedIntlClientProvider } from "@/components/providers/scoped-intl-client-provider";
import { Footer } from "@/components/site/footer";
import { SearchShell } from "@/features/search/components/search-shell";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  pickClientMessages,
  ROUTE_CLIENT_MESSAGE_NAMESPACES,
} from "@/i18n/client-messages";

export default async function SearchLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [messages, preferences] = await Promise.all([
    getMessages(),
    getPersistedPreferences(),
  ]);

  return (
    <div className="flex min-h-dvh flex-col">
      <ScopedIntlClientProvider
        messages={pickClientMessages(
          messages,
          ROUTE_CLIENT_MESSAGE_NAMESPACES.search,
        )}
      >
        <SearchShell initialPreferences={preferences}>{children}</SearchShell>
      </ScopedIntlClientProvider>
      <Footer />
    </div>
  );
}
