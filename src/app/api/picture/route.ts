import { getPictureSource } from "@/features/search/lib/picture-address";
import { createFileRoute } from "@/features/search/server/file-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A picture that Google only gave the address of. */
export const GET = createFileRoute({
  getSource: getPictureSource,
  maxBytes: 256 * 1024,
  timeoutMs: 2_500,
  type: "image/",
});
