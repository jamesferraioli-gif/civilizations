/** What the API needs to know about a person who signed in with Google. */
export interface GoogleProfile {
  /** Google's permanent id for the account. */
  sub: string;
  email: string;
  emailVerified: boolean;
}

/** Google sign-in. The API depends on this interface, so tests use a stand-in. */
export interface GoogleClient {
  /** Where to send the browser to start signing in. */
  authorizationUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string;
  /** Exchanges the code Google sent back for the person's profile. */
  fetchProfile(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<GoogleProfile>;
}

/** The real client: authorization code flow with PKCE. */
export function googleClient(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}): GoogleClient {
  const send = options.fetch ?? fetch;

  return {
    authorizationUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: options.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },

    async fetchProfile({ code, codeVerifier, redirectUri }) {
      const tokenResponse = await send("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: options.clientId,
          client_secret: options.clientSecret,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenResponse.ok) {
        throw new Error(`Google token exchange failed with HTTP ${tokenResponse.status}`);
      }
      const { access_token: accessToken } = (await tokenResponse.json()) as {
        access_token?: string;
      };
      if (!accessToken) throw new Error("Google token exchange returned no access token");

      const profileResponse = await send("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!profileResponse.ok) {
        throw new Error(`Google profile request failed with HTTP ${profileResponse.status}`);
      }
      const profile = (await profileResponse.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean | string;
      };
      if (!profile.sub || !profile.email) throw new Error("Google profile had no id or email");

      return {
        sub: profile.sub,
        email: profile.email,
        emailVerified: profile.email_verified === true || profile.email_verified === "true",
      };
    },
  };
}
