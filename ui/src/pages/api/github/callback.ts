import { handleOptionsRequest, setCorsHeaders } from "@/lib/api/cors";
import {
  buildBlockedPhishingCallbackHtml,
  buildOAuthCallbackCsp,
  buildStaticSecurityNoticeCsp,
  escapeHtml,
  generateCspNonce,
  isValidOAuthStateMatch,
  safeJsonForInlineScript,
  sanitizeOAuthErrorDescription,
  sanitizeOAuthErrorSlug,
  sanitizeOAuthState,
} from "@/lib/security/oauth-callback-html";

import type { NextApiRequest, NextApiResponse } from "next";

function setCallbackHtmlHeaders(res: NextApiResponse, nonce: string): void {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", buildOAuthCallbackCsp(nonce));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function sendBlockedPhishingNotice(res: NextApiResponse): void {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", buildStaticSecurityNoticeCsp());
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.status(400).send(buildBlockedPhishingCallbackHtml());
}

function sendPlainError(
  res: NextApiResponse,
  status: number,
  message: string
): void {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.status(status).send(message);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  // Handle OPTIONS request for CORS (GRASP requirement)
  if (req.method === "OPTIONS") {
    handleOptionsRequest(res, req);
    return;
  }

  // Set CORS headers (GRASP requirement)
  setCorsHeaders(res, req);

  // This is called by GitHub OAuth redirect
  // Exchange code for token server-side and post result to parent window
  const { code, state, error } = req.query;
  const cookieState = req.cookies.github_oauth_state;

  // If there's an error from GitHub, validate strictly before reflecting
  if (error !== undefined) {
    const safeError = sanitizeOAuthErrorSlug(error);
    if (!safeError) {
      return sendBlockedPhishingNotice(res);
    }
    const safeDesc = sanitizeOAuthErrorDescription(req.query.error_description);
    const nonce = generateCspNonce();
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Authentication</title>
</head>
<body>
  <script nonce="${nonce}">
    setTimeout(() => {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({
          type: 'GITHUB_OAUTH_CALLBACK',
          error: ${safeJsonForInlineScript(safeError)},
          errorDescription: ${safeJsonForInlineScript(safeDesc)}
        }, window.location.origin);
        setTimeout(() => window.close(), 1000);
      } else {
        window.location.href = '/settings/ssh-keys?error=' + encodeURIComponent(${safeJsonForInlineScript(
          safeError
        )});
      }
    }, 100);
  </script>
  <p>Authentication failed: ${escapeHtml(safeError)}</p>
</body>
</html>
    `;
    setCallbackHtmlHeaders(res, nonce);
    return res.status(200).send(html);
  }

  // Verify state token
  const stateStr = sanitizeOAuthState(state);
  if (!stateStr) {
    const nonce = generateCspNonce();
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Authentication</title>
</head>
<body>
  <script nonce="${nonce}">
    if (window.opener) {
      window.opener.postMessage({
        type: 'GITHUB_OAUTH_CALLBACK',
        error: 'State token missing'
      }, window.location.origin);
      setTimeout(() => window.close(), 500);
    } else {
      window.location.href = '/settings/ssh-keys?error=no_state';
    }
  </script>
  <p>State token missing...</p>
</body>
</html>
    `;
    setCallbackHtmlHeaders(res, nonce);
    return res.status(400).send(html);
  }

  // Enforce strict server-side state match: BOTH query state and HttpOnly state cookie
  // must be present and identical (prevents OAuth login CSRF when cookie is missing).
  const cookieStateStr = sanitizeOAuthState(cookieState);
  if (!isValidOAuthStateMatch(stateStr, cookieStateStr)) {
    console.warn(
      `⚠️ [GitHub OAuth] State missing or mismatch: hasCookie=${Boolean(
        cookieStateStr
      )}, query=${stateStr.substring(0, 8)}...`
    );
    return sendPlainError(
      res,
      400,
      "Invalid or expired OAuth session. Please restart GitHub login from gittr.space."
    );
  }

  // Clear one-time state cookie now that it has been verified
  const clearSecure =
    (process.env.GITHUB_REDIRECT_URI || "").startsWith("https://") ||
    req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `github_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
      clearSecure ? "; Secure" : ""
    }`
  );

  const codeStr = Array.isArray(code) ? code[0] : code;

  if (!codeStr) {
    const nonce = generateCspNonce();
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Authentication</title>
</head>
<body>
  <script nonce="${nonce}">
    if (window.opener) {
      window.opener.postMessage({
        type: 'GITHUB_OAUTH_CALLBACK',
        error: 'Authorization code missing'
      }, window.location.origin);
      setTimeout(() => window.close(), 500);
    } else {
      window.location.href = '/settings/ssh-keys?error=no_code';
    }
  </script>
  <p>No authorization code...</p>
</body>
</html>
    `;
    setCallbackHtmlHeaders(res, nonce);
    return res.status(400).send(html);
  }

  // Exchange code for token server-side
  try {
    const CLIENT_ID = process.env.GITHUB_CLIENT_ID || "";
    const CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || "";

    // Determine redirect URI - must match what was used in auth.ts
    // Use origin header if available, otherwise construct from host header
    const requestOrigin =
      req.headers.origin ||
      (req.headers.host ? `https://${req.headers.host}` : null);
    const REDIRECT_URI =
      process.env.GITHUB_REDIRECT_URI ||
      (requestOrigin ? `${requestOrigin}/api/github/callback` : null);

    console.log("[GitHub Callback] Redirect URI:", {
      fromEnv: !!process.env.GITHUB_REDIRECT_URI,
      requestOrigin,
      finalRedirectUri: REDIRECT_URI?.substring(0, 50) + "...",
      actualUrl: req.url,
    });

    if (!REDIRECT_URI) {
      throw new Error("GitHub OAuth redirect URI not configured");
    }

    if (!CLIENT_ID || !CLIENT_SECRET) {
      console.error("[GitHub OAuth] Missing credentials:", {
        hasClientId: !!CLIENT_ID,
        hasClientSecret: !!CLIENT_SECRET,
      });
      throw new Error(
        "GitHub OAuth not configured. Please set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET environment variables."
      );
    }

    console.log("[GitHub OAuth] Exchanging code for token...", {
      hasCode: !!codeStr,
      redirectUri: REDIRECT_URI,
    });

    // Exchange code for access token
    const tokenResponse = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: codeStr,
          redirect_uri: REDIRECT_URI,
        }),
      }
    );

    const tokenData = await tokenResponse.json();

    if (tokenData.error) {
      console.error("[GitHub OAuth] Token exchange error:", tokenData);
      throw new Error(
        tokenData.error_description ||
          tokenData.error ||
          "Failed to exchange code for token"
      );
    }

    if (!tokenData.access_token) {
      console.error("[GitHub OAuth] No access token in response:", tokenData);
      throw new Error("No access token received from GitHub");
    }

    const accessToken = tokenData.access_token;
    console.log(
      "[GitHub OAuth] Token exchange successful, fetching user profile..."
    );

    // Get user profile from GitHub
    const userResponse = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github.v3+json",
      },
    });

    if (!userResponse.ok) {
      const errorText = await userResponse.text();
      console.error("[GitHub OAuth] Failed to fetch user profile:", {
        status: userResponse.status,
        error: errorText,
      });
      throw new Error(
        `Failed to fetch GitHub profile: ${userResponse.status} ${errorText}`
      );
    }

    const userData = await userResponse.json();
    console.log("[GitHub OAuth] User profile fetched successfully:", {
      username: userData.login,
    });

    // Return HTML that posts success message to parent window
    const nonce = generateCspNonce();
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Authentication</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      background: #0f0f0f;
      color: #e0e0e0;
    }
    .container {
      text-align: center;
      padding: 2rem;
    }
    .spinner {
      border: 3px solid #333;
      border-top: 3px solid #9333ea;
      border-radius: 50%;
      width: 40px;
      height: 40px;
      animation: spin 1s linear infinite;
      margin: 0 auto 1rem;
    }
    @keyframes spin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="spinner"></div>
    <p>Completing authentication...</p>
  </div>
  <script nonce="${nonce}">
    (function() {
      setTimeout(() => {
        try {
          localStorage.setItem("gittr_github_token_v2", ${safeJsonForInlineScript(
            accessToken
          )});
          localStorage.setItem("gittr_github_profile", JSON.stringify({
            githubUsername: ${safeJsonForInlineScript(userData.login)},
            githubUrl: ${safeJsonForInlineScript(
              `https://github.com/${userData.login}`
            )},
            githubId: ${safeJsonForInlineScript(userData.id)},
            avatarUrl: ${safeJsonForInlineScript(userData.avatar_url)}
          }));
        } catch (storageError) {
          console.error('[OAuth Callback] Failed to store token in localStorage:', storageError);
        }

        const message = {
          type: 'GITHUB_OAUTH_CALLBACK',
          success: true,
          state: ${safeJsonForInlineScript(stateStr)},
          accessToken: ${safeJsonForInlineScript(accessToken)},
          githubUsername: ${safeJsonForInlineScript(userData.login)},
          githubUrl: ${safeJsonForInlineScript(
            `https://github.com/${userData.login}`
          )},
          githubId: ${safeJsonForInlineScript(userData.id)},
          avatarUrl: ${safeJsonForInlineScript(userData.avatar_url)}
        };

        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(message, window.location.origin);
            setTimeout(() => {
              if (window.opener && !window.opener.closed) {
                window.opener.postMessage(message, window.location.origin);
              }
            }, 500);

            const container = document.querySelector('.container');
            if (container) {
              container.innerHTML = '<p style="color: #4ade80; font-size: 1.2rem;">✓ Authentication successful!</p><p style="color: #9ca3af; margin-top: 1rem;">Closing window...</p>';
            }

            setTimeout(() => {
              window.close();
            }, 3000);
          } catch (e) {
            console.error('[OAuth Callback] Error posting message:', e);
            const container = document.querySelector('.container');
            if (container) {
              container.innerHTML = '<p style="color: #4ade80;">Authentication successful!</p><p style="color: #9ca3af;">Redirecting...</p>';
            }
            setTimeout(() => {
              window.location.href = '/settings/ssh-keys?success=true&fallback=localStorage';
            }, 2000);
          }
        } else {
          const container = document.querySelector('.container');
          if (container) {
            container.innerHTML = '<p style="color: #4ade80;">Authentication successful!</p><p style="color: #9ca3af;">Redirecting...</p>';
          }
          setTimeout(() => {
            window.location.href = '/settings/ssh-keys?success=true&fallback=localStorage';
          }, 2000);
        }
      }, 500);
    })();
  </script>
</body>
</html>
    `;

    setCallbackHtmlHeaders(res, nonce);
    return res.status(200).send(html);
  } catch (error: any) {
    console.error("GitHub OAuth error:", error);
    const errorMessage =
      error?.message || error?.toString() || "OAuth flow failed";
    const safeErrorJson = safeJsonForInlineScript(errorMessage);
    const nonce = generateCspNonce();
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Authentication</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      background: #0f0f0f;
      color: #e0e0e0;
    }
    .container {
      text-align: center;
      padding: 2rem;
    }
  </style>
</head>
<body>
  <div class="container">
    <p style="color: #f87171;">Authentication failed: ${escapeHtml(
      errorMessage
    )}</p>
  </div>
  <script nonce="${nonce}">
    (function() {
      setTimeout(() => {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({
            type: 'GITHUB_OAUTH_CALLBACK',
            error: ${safeErrorJson}
          }, window.location.origin);
          setTimeout(() => window.close(), 1000);
        } else {
          window.location.href = '/settings/ssh-keys?error=' + encodeURIComponent(${safeErrorJson});
        }
      }, 100);
    })();
  </script>
</body>
</html>
    `;
    setCallbackHtmlHeaders(res, nonce);
    return res.status(200).send(html);
  }
}
