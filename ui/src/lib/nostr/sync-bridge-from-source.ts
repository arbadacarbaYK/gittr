import { getBridgeAuthHeaders } from "./bridge-auth";

export type SyncFromSourceResult = {
  success: boolean;
  syncedFrom?: string;
  branch?: string;
  headCommit?: string | null;
  refs?: Array<{ ref: string; commit: string }>;
  error?: string;
  details?: string;
  status?: number;
  /** Seconds to wait when status is 429. */
  retryAfterSeconds?: number;
};

/**
 * Force the bridge bare mirror to match an upstream forge tip (exact SHAs).
 */
export async function syncBridgeFromSource(opts: {
  ownerPubkey: string;
  repo: string;
  sourceUrl: string;
  branch?: string;
  pubkey: string;
  signer: (event: any) => Promise<any>;
  authEvent?: any;
  /**
   * Server refuses the fetch unless every gittr branch tip is already on
   * that address. Does not delete an empty repo or copy a different history.
   */
  onlyIfSameTips?: boolean;
}): Promise<SyncFromSourceResult> {
  const headers = await getBridgeAuthHeaders(
    opts.pubkey,
    opts.signer,
    opts.repo
  );
  headers.set("Content-Type", "application/json");
  if (opts.authEvent) {
    try {
      const b64 =
        typeof btoa === "function"
          ? btoa(unescape(encodeURIComponent(JSON.stringify(opts.authEvent))))
          : Buffer.from(JSON.stringify(opts.authEvent), "utf8").toString(
              "base64"
            );
      headers.set("X-Nostr-Auth-Event", b64);
    } catch {
      // keep Authorization header only
    }
  }

  const res = await fetch("/api/nostr/repo/sync-from-source", {
    method: "POST",
    headers,
    body: JSON.stringify({
      ownerPubkey: opts.ownerPubkey,
      repo: opts.repo,
      sourceUrl: opts.sourceUrl,
      branch: opts.branch,
      onlyIfSameTips: opts.onlyIfSameTips === true,
    }),
  });

  const json = (await res.json().catch(() => ({}))) as SyncFromSourceResult & {
    error?: string;
    details?: string;
    retry_after?: number;
    retryAfter?: number;
  };
  if (!res.ok) {
    const retryRaw = Number(json.retry_after ?? json.retryAfter);
    return {
      success: false,
      error: json.error || `HTTP ${res.status}`,
      details: json.details,
      status: res.status,
      retryAfterSeconds: Number.isFinite(retryRaw) ? retryRaw : undefined,
    };
  }
  return { ...json, success: true, status: res.status };
}
