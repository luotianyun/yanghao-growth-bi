import { getDashboardPayload } from "@/lib/bi-data";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const payload = await getDashboardPayload(url.searchParams.get("snapshotDate"));
  return Response.json(payload, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
