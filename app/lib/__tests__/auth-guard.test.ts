import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  NO_STORE_HEADERS,
  buildClearAuthHeaders,
  getTokenFromRequest,
  isJwtExpired,
  isLoggedOutCookie,
} from "../auth.server.ts";

function makeDummyJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

describe("auth.server logout & back-navigation guard helpers", () => {
  it("exports strict Cache-Control no-store headers to prevent BFCache back-restoration", () => {
    assert.ok(NO_STORE_HEADERS["Cache-Control"].includes("no-store"));
    assert.ok(NO_STORE_HEADERS["Cache-Control"].includes("no-cache"));
    assert.ok(NO_STORE_HEADERS["Cache-Control"].includes("must-revalidate"));
    assert.equal(NO_STORE_HEADERS.Pragma, "no-cache");
    assert.equal(NO_STORE_HEADERS.Expires, "0");
  });

  it("buildClearAuthHeaders expires session, refresh_token, user_info and sets logged_out=1", () => {
    const headers = buildClearAuthHeaders({ markLoggedOut: true });
    assert.ok(headers.get("Cache-Control")?.includes("no-store"));

    const setCookies = headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith("session=; ") && c.includes("Max-Age=0")));
    assert.ok(setCookies.some((c) => c.startsWith("refresh_token=; ") && c.includes("Max-Age=0")));
    assert.ok(setCookies.some((c) => c.startsWith("user_info=; ") && c.includes("Max-Age=0")));
    assert.ok(setCookies.some((c) => c.startsWith("logged_out=1; ") && c.includes("Max-Age=86400")));
  });

  it("detects logged_out=1 cookie accurately on incoming requests", () => {
    const reqLoggedOut = new Request("http://localhost:5173/thong-tin-thi-sinh", {
      headers: { Cookie: "theme=light; logged_out=1" },
    });
    assert.equal(isLoggedOutCookie(reqLoggedOut), true);

    const reqFreshGuest = new Request("http://localhost:5173/thong-tin-thi-sinh");
    assert.equal(isLoggedOutCookie(reqFreshGuest), false);
  });

  it("rejects expired JWTs in getTokenFromRequest and accepts active JWTs", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeDummyJwt({ user_id: 101, user_role: "candidate", exp: nowSec - 60 });
    const activeJwt = makeDummyJwt({ user_id: 101, user_role: "candidate", exp: nowSec + 3600 });

    assert.equal(isJwtExpired({ exp: nowSec - 1 }), true);
    assert.equal(isJwtExpired({ exp: nowSec + 60 }), false);

    const reqExpired = new Request("http://localhost:5173/dang-ky-thi", {
      headers: { Cookie: `session=${expiredJwt}` },
    });
    assert.equal(getTokenFromRequest(reqExpired), null);

    const reqActive = new Request("http://localhost:5173/dang-ky-thi", {
      headers: { Cookie: `session=${activeJwt}` },
    });
    assert.equal(getTokenFromRequest(reqActive), activeJwt);
  });
});
