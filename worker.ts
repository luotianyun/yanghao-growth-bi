import { timingSafeEqual } from "node:crypto";
import appWorker from "vinext/server/app-router-entry";

type WorkerEnv = Cloudflare.Env & NonNullable<Parameters<typeof appWorker.fetch>[1]>;

export default {
  fetch(request, env, context) {
    // Sites supplies its own access gate. The standalone deployment sends
    // every request through this password check.
    if (env.DASHBOARD_AUTH_MODE === "password") {
      const password = env.DASHBOARD_PASSWORD;
      if (!password) return new Response("Dashboard access is not configured", { status: 503 });
      const encoder = new TextEncoder();
      const supplied = encoder.encode(request.headers.get("Authorization") ?? "");
      const expected = encoder.encode(`Basic ${btoa(`admin:${password}`)}`);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return new Response("Sign in to access the dashboard", {
          status: 401,
          headers: { "WWW-Authenticate": 'Basic realm="Growth BI", charset="UTF-8"', "Cache-Control": "no-store" },
        });
      }
      const origin = request.headers.get("Origin");
      if (request.method !== "GET" && request.method !== "HEAD" && origin && origin !== new URL(request.url).origin) {
        return new Response("Forbidden", { status: 403 });
      }
    }
    return appWorker.fetch(request, env, context);
  },
} satisfies ExportedHandler<WorkerEnv>;
