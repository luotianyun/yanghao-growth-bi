declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    DASHBOARD_AUTH_MODE?: "password";
    DASHBOARD_PASSWORD?: string;
  }
}
