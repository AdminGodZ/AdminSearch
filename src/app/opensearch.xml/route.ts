import { resolveOrigin } from "@/server/visitor";

export const dynamic = "force-dynamic";

/**
 * Tells browsers how to search here and where suggestions for the address bar
 * come from. The addresses in it have to be complete.
 */
export function GET(request: Request) {
  const origin = resolveOrigin(request.headers);

  if (!origin) return new Response(null, { status: 400 });

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>AdminSearch</ShortName>
  <Description>Search with AdminSearch</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <Image width="16" height="16" type="image/x-icon">${origin}/favicon.ico</Image>
  <Url type="text/html" template="${origin}/search?q={searchTerms}"/>
  <Url type="application/x-suggestions+json" template="${origin}/api/autocomplete?format=opensearch&amp;q={searchTerms}"/>
</OpenSearchDescription>
`,
    {
      headers: {
        "cache-control": "no-store",
        "content-type": "application/opensearchdescription+xml; charset=utf-8",
      },
    },
  );
}
