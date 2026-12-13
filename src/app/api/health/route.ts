import { NextResponse } from "next/server";
import { ENGINE_IDS } from "@/lib/search-providers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      backend: "native",
      providers: ENGINE_IDS,
      tabs: ["all", "images", "videos", "news"],
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
