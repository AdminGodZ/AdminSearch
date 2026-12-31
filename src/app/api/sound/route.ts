import { getSoundSource } from "@/features/search/lib/sound-address";
import { createFileRoute } from "@/features/search/server/file-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A spoken word or the sound of an animal. */
export const GET = createFileRoute({
  getSource: getSoundSource,
  maxBytes: 512 * 1024,
  timeoutMs: 4_000,
  type: "audio/",
});
