"use client";

import { useEffect } from "react";

const KEY = "civ_session_renewed_at";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Renews the sign-in cookie in this browser about once a day. Pages ask who is
 * signed in from the web server, which cannot pass a renewed cookie on to the
 * browser; this short call from the browser itself can. A player who keeps
 * playing therefore stays signed in for good.
 */
export function KeepSignedIn() {
  useEffect(() => {
    let last = 0;
    try {
      last = Number(localStorage.getItem(KEY)) || 0;
    } catch {
      // Storage can be refused; renewing every visit is fine then.
    }
    if (Date.now() - last < DAY_MS) return;
    void fetch("/api/auth/renew", { method: "POST" })
      .then((response) => {
        if (!response.ok) return;
        try {
          localStorage.setItem(KEY, String(Date.now()));
        } catch {
          // As above.
        }
      })
      .catch(() => undefined);
  }, []);
  return null;
}
