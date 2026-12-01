/** NIP-34 default placeholder when no real description was set. */
import {
  GITTR_ANDROID_SUMMARY,
  isStaleGittrAbout,
} from "../repo/gittr-product-copy";

export function isPlaceholderRepositoryDescription(
  description: string | undefined | null,
  repoName: string
): boolean {
  const d = (description || "").trim();
  if (!d) return true;
  const slug = (repoName || "").trim().toLowerCase();
  if (!slug) return d.toLowerCase().startsWith("repository:");
  return (
    d.toLowerCase() === `repository: ${slug}` ||
    d.toLowerCase() === `repository:${slug}` ||
    d.toLowerCase().startsWith("imported from ")
  );
}

/** Empty, NIP-34 placeholder, or the retired gittr GitHub hub blurb. */
export function isUnusableRepositoryDescription(
  description: string | undefined | null,
  repoName: string
): boolean {
  return (
    isPlaceholderRepositoryDescription(description, repoName) ||
    isStaleGittrAbout(description)
  );
}

/**
 * GitHub refetch must not restore the old “Host your Git repositories…” About.
 * Keep a real local/Settings line; map the stale hub blurb to the product about.
 */
export function descriptionAfterForgeRefetch(
  incoming: string | undefined | null,
  existing: string | undefined | null,
  repoName: string
): string {
  const next = (incoming || "").trim();
  const prev = (existing || "").trim();
  const prevOk = !isUnusableRepositoryDescription(prev, repoName);
  if (isStaleGittrAbout(next)) {
    return prevOk ? prev : GITTR_ANDROID_SUMMARY;
  }
  if (next) {
    if (prevOk && isUnusableRepositoryDescription(next, repoName)) return prev;
    return next;
  }
  if (isStaleGittrAbout(prev)) return GITTR_ANDROID_SUMMARY;
  return prev;
}

/**
 * Repo descriptions are often plain text with decorative `---` separators
 * between languages. In Markdown, `text\n---` is a setext heading and the
 * About sidebar renders it huge. Neutralize those underlines (and soft-escape
 * ATX `#` headings) so About stays body-sized.
 */
export function sanitizeDescriptionForMarkdown(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    // Setext underline: only = or - (3+), optionally with spaces
    const isSetextUnderline =
      /^(=+|-+)\s*$/.test(trimmed) && trimmed.length >= 3;
    if (isSetextUnderline) {
      const prev = out.length > 0 ? (out[out.length - 1] ?? "").trim() : "";
      if (prev.length > 0) {
        // Paragraph break instead of promoting previous line to h1/h2
        if (out[out.length - 1] !== "") out.push("");
        continue;
      }
    }
    // Soft-escape ATX headings so "# Title" stays readable text in About
    if (/^#{1,6}\s+/.test(line)) {
      out.push(
        line.replace(
          /^(#{1,6})(\s+)/,
          (_m, hashes: string, sp: string) =>
            `${hashes
              .split("")
              .map(() => "\\#")
              .join("")}${sp}`
        )
      );
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

export function sidebarAboutText(
  description: string | undefined | null,
  repoName: string
): string {
  const d = (description || "").trim();
  const shown = isStaleGittrAbout(d) ? GITTR_ANDROID_SUMMARY : d;
  if (!shown || isPlaceholderRepositoryDescription(shown, repoName)) return "";
  return sanitizeDescriptionForMarkdown(shown);
}

/**
 * Prefer an owner-authored (non-placeholder) Nostr description over an empty
 * or placeholder local value. Never replace a real local description with a
 * placeholder event description. The retired gittr hub blurb is not “real”.
 */
export function preferOwnedDescription(
  current: string | undefined | null,
  fromEvent: string | undefined | null,
  repoName: string
): string {
  const eventDesc = (fromEvent || "").trim();
  const cur = (current || "").trim();
  const eventOk = !isUnusableRepositoryDescription(eventDesc, repoName);
  const curOk = !isUnusableRepositoryDescription(cur, repoName);
  if (eventOk) return eventDesc;
  if (curOk) return cur;
  if (isStaleGittrAbout(eventDesc) || isStaleGittrAbout(cur)) {
    return GITTR_ANDROID_SUMMARY;
  }
  return eventDesc || cur || "";
}

/**
 * Refetch and Settings Save write the About and stamp `aboutFromForgeAt`.
 * Keep that line while the announcement is older than the stamp.
 * A later announcement (newer created_at) replaces it.
 */
export function descriptionKeepingForgeRefetch(
  current: string | undefined | null,
  fromEvent: string | undefined | null,
  repoName: string,
  forgeAtSec: number,
  eventCreatedAtSec: number
): string {
  const cur = (current || "").trim();
  const forgeAt = Number(forgeAtSec) || 0;
  const eventAt = Number(eventCreatedAtSec) || 0;
  if (
    forgeAt > 0 &&
    (eventAt <= 0 || eventAt <= forgeAt) &&
    !isUnusableRepositoryDescription(cur, repoName)
  ) {
    return cur;
  }
  return preferOwnedDescription(current, fromEvent, repoName);
}

/** Repo cards (home, explore, repositories list): real blurb only, never "Imported from …". */
export function repoCardDescriptionText(
  description: string | undefined | null,
  repoName: string
): string {
  return sidebarAboutText(description, repoName);
}
