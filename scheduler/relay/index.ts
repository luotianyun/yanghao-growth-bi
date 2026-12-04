type RelayEnv = {
  DASHBOARD_REFRESH_URL: string;
  SITE_ACCESS_TOKEN?: string;
  DASHBOARD_PASSWORD?: string;
};

export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/api/refresh") {
      return new Response("Not Found", { status: 404 });
    }
    const upstreamHeaders = new Headers({ "Content-Type": "application/json" });
    if (env.SITE_ACCESS_TOKEN) upstreamHeaders.set("OAI-Sites-Authorization", `Bearer ${env.SITE_ACCESS_TOKEN}`);
    if (env.DASHBOARD_PASSWORD) upstreamHeaders.set("Authorization", `Basic ${btoa(`admin:${env.DASHBOARD_PASSWORD}`)}`);
    const response = await fetch(env.DASHBOARD_REFRESH_URL, {
      method: "POST",
      headers: upstreamHeaders,
      body: request.body,
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
    });
    if (request.headers.get("X-Refresh-Diagnostic") !== "1") return response;
    const trace = await (await fetch("https://www.cloudflare.com/cdn-cgi/trace")).text();
    const headers = new Headers(response.headers);
    headers.set("X-Refresh-Relay-Colo", trace.match(/^colo=(.*)$/m)?.[1] ?? "unknown");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<RelayEnv>;
