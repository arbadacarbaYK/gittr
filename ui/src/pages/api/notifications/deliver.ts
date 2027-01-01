import { rateLimiters } from "@/app/api/middleware/rate-limit";
import {
  handlePaymentOptionsRequest,
  setPaymentCorsHeaders,
} from "@/lib/api/cors";
import {
  consentAllowsEvent,
  getNotificationConsent,
} from "@/lib/notifications/notification-consent-store";
import {
  USER_TRIGGERED_EVENT_KEYS,
  checkActorNotificationRateLimit,
  containsEmbeddedUrl,
  hasValidInternalNotifySecret,
  isAllowedNotificationUrl,
  verifyNotificationNip98Auth,
} from "@/lib/notifications/deliver-security";
import { sendPlatformNostrNotification } from "@/lib/notifications/platform-nostr-dm";
import { DEFAULT_PREFS, type EventKey } from "@/lib/notifications/prefs";
import { sendTelegramDmToChat } from "@/lib/notifications/telegram-outbound";

import type { NextApiRequest, NextApiResponse } from "next";

const EVENT_KEYS = new Set<string>(Object.keys(DEFAULT_PREFS.events));

/**
 * Deliver a notification to a recipient using THEIR registered consent
 * (not the actor's browser localStorage).
 *
 * Unified authenticated delivery endpoint:
 * - Server / bots (`cve-bot`, internal services): `x-gittr-internal-secret`
 * - Logged-in UI users (`sendNotification`): NIP-98 (`Authorization: Nostr <base64(kind 27235)>`)
 *
 * Always requires explicit opt-in consent in `notifications-consent.json`,
 * strict non-`/api/` `gittr.space` URL allowlisting, and per-actor rate limits.
 *
 * POST { recipientPubkey, eventType, title, message, url? }
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method === "OPTIONS") {
    handlePaymentOptionsRequest(res, req);
    return;
  }
  setPaymentCorsHeaders(res, req);

  if (req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const isInternal = hasValidInternalNotifySecret({
    configuredSecret: process.env.GITTR_INTERNAL_NOTIFY_SECRET,
    headerSecret: req.headers["x-gittr-internal-secret"],
    authorizationHeader: req.headers.authorization,
  });

  let actorPubkey: string | null = null;
  if (!isInternal) {
    const nip98 = verifyNotificationNip98Auth({
      authorizationHeader: req.headers.authorization,
      expectedPath: "/api/notifications/deliver",
    });
    if (!nip98.ok) {
      return res.status(401).json({
        error: "unauthorized",
        message: "Valid internal secret or signed NIP-98 Nostr auth required",
        reason: nip98.reason,
      });
    }
    actorPubkey = nip98.pubkey;
  }

  const rateLimitResult = await rateLimiters.notifications(req as any);
  if (rateLimitResult) {
    return res.status(429).json(JSON.parse(await rateLimitResult.text()));
  }

  const { recipientPubkey, eventType, title, message, url } = req.body || {};

  if (!recipientPubkey || !eventType || !title || !message) {
    return res.status(400).json({
      error: "missing_params",
      message: "Missing recipientPubkey, eventType, title, or message",
    });
  }

  if (!EVENT_KEYS.has(String(eventType))) {
    return res.status(400).json({ error: "invalid_event_type" });
  }

  const key = String(eventType) as EventKey;
  if (!isInternal && !USER_TRIGGERED_EVENT_KEYS.has(key)) {
    return res.status(403).json({
      error: "forbidden_event_type",
      message: "This notification type can only be dispatched by gittr services",
    });
  }

  const titleText = String(title);
  const messageText = String(message);
  const urlText = url ? String(url) : undefined;
  if (
    titleText.length > 300 ||
    messageText.length > 3500 ||
    (urlText && urlText.length > 2000)
  ) {
    return res.status(400).json({ error: "payload_too_large" });
  }

  if (
    !isInternal &&
    (containsEmbeddedUrl(titleText) || containsEmbeddedUrl(messageText))
  ) {
    return res.status(400).json({
      error: "embedded_url_not_allowed",
      message: "Use the url field for gittr.space links",
    });
  }

  const allowedOrigins = [
    "https://gittr.space",
    process.env.NEXT_PUBLIC_SITE_URL,
  ].filter(Boolean) as string[];
  if (!isAllowedNotificationUrl(urlText, allowedOrigins)) {
    return res.status(400).json({
      error: "invalid_url",
      message: "Notification URL must target a non-API page on gittr.space",
    });
  }

  if (!isInternal && actorPubkey) {
    const actorRate = checkActorNotificationRateLimit(
      actorPubkey,
      String(recipientPubkey)
    );
    if (!actorRate.allowed) {
      return res.status(429).json({
        error: "rate_limited",
        reason: actorRate.reason,
      });
    }
  }

  const consent = getNotificationConsent(String(recipientPubkey));

  // Explicit opt-in ONLY — never send unsolicited platform DMs to unregistered pubkeys.
  if (!consent) {
    return res.status(200).json({
      status: "skipped",
      reason: "no_consent_record",
      eventType: key,
    });
  }

  if (!consentAllowsEvent(consent, key)) {
    return res.status(200).json({
      status: "skipped",
      reason: "event_disabled",
      eventType: key,
    });
  }

  const wantNostr = Boolean(consent.nostr);
  const wantTelegram = Boolean(consent.telegram);

  if (!wantNostr && !wantTelegram) {
    return res.status(200).json({
      status: "skipped",
      reason: "all_channels_off",
    });
  }

  const results: Record<string, unknown> = {};

  if (wantNostr) {
    try {
      const sent = await sendPlatformNostrNotification({
        recipientPubkey: String(recipientPubkey),
        title: titleText,
        message: messageText,
        url: urlText,
      });
      if (sent.ok) {
        results.nostr = {
          status: 200,
          body: {
            status: sent.mode === "sent" ? "ok" : "use_user_key",
          },
        };
      } else {
        results.nostr = {
          status: sent.error === "invalid_recipient" ? 400 : 500,
          body: { error: sent.error },
        };
      }
    } catch (e: any) {
      results.nostr = { error: e?.message || String(e) };
    }
  }

  if (wantTelegram) {
    const userId = consent?.telegramUserId;
    if (!userId) {
      results.telegram = { skipped: "no_telegram_userid" };
    } else {
      try {
        const sent = await sendTelegramDmToChat({
          chatId: userId,
          title: titleText,
          message: messageText,
          url: urlText,
        });
        results.telegram = sent.ok
          ? {
              status: 200,
              body: {
                status: "ok",
                message: "Telegram DM sent",
                messageId: sent.messageId,
              },
            }
          : {
              status: 500,
              body: { error: sent.error },
            };
      } catch (e: any) {
        results.telegram = { error: e?.message || String(e) };
      }
    }
  }

  const nostrFailed =
    wantNostr &&
    !(
      results.nostr &&
      typeof results.nostr === "object" &&
      (results.nostr as { status?: number }).status === 200
    );
  const telegramFailed =
    wantTelegram &&
    !(
      results.telegram &&
      typeof results.telegram === "object" &&
      ((results.telegram as { skipped?: string }).skipped ||
        (results.telegram as { status?: number }).status === 200)
    );

  let status: "ok" | "partial" | "failed" = "ok";
  if (nostrFailed || telegramFailed) {
    status =
      wantNostr && wantTelegram && !(nostrFailed && telegramFailed)
        ? "partial"
        : "failed";
  }

  return res.status(200).json({
    status,
    eventType: key,
    channels: { nostr: wantNostr, telegram: wantTelegram },
    results,
  });
}
