import {
  deleteAccountProfile,
  getAccountsPayload,
  importAccountProfiles,
  saveAccountProfile,
} from "@/lib/bi-data";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = await getAccountsPayload();
  return Response.json(payload, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const url = new URL(request.url);
    if (url.searchParams.get("action") === "import") {
      const result = await importAccountProfiles(body.rows);
      return Response.json(result, {
        headers: {
          "Cache-Control": "private, no-store",
        },
      });
    }
    const payload = await saveAccountProfile(body);
    return Response.json(payload, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : "保存账号失败。" },
      {
        status: 400,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  try {
    const payload = await deleteAccountProfile(url.searchParams.get("username"));
    return Response.json(payload, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : "删除账号失败。" },
      {
        status: 400,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  }
}
