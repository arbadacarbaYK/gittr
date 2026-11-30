/**
 * Hub share pictures.
 * Messengers only keep a still, so the push is drawn as a sequence, not a video.
 * Apps, Pages, and Repos use a crop of the real page. The other hubs use the
 * site's own type: orange on near-black, same as gittr.space.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const W = 1200;
const H = 630;
const ORANGE = "#f7931a";
const INK = "#f2f4f8";
const MUTED = "#c2c7d0";
const BG = "#0b0f14";
const PANEL = "#12181f";
const LINE = "#39404a";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "og-assets");

type LogoSpot = { left: number; top: number; size: number };

type ShotCard = {
  kind: "shot";
  title: string;
  lines: [string, string];
  steps: [string, string, string];
  file: string;
};

type PanelCard = {
  kind: "panel";
  title: string;
  lines: [string, string];
  steps: [string, string, string];
  panels: { title: string; line: string; button: string }[];
};

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function fontStyle(): Promise<string> {
  try {
    const regular = await readFile(
      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    );
    const bold = await readFile(
      "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    );
    return `<style>
      @font-face { font-family: "Gittr Sans"; src: url("data:font/ttf;base64,${regular.toString(
        "base64"
      )}") format("truetype"); font-weight: 400; }
      @font-face { font-family: "Gittr Sans"; src: url("data:font/ttf;base64,${bold.toString(
        "base64"
      )}") format("truetype"); font-weight: 700; }
    </style>`;
  } catch {
    return "";
  }
}

function shell(glow: string, body: string, fonts: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="glow" cx="32%" cy="46%" r="58%">
      <stop offset="0%" stop-color="${glow}"/>
      <stop offset="55%" stop-color="#10131b"/>
      <stop offset="100%" stop-color="#07080d"/>
    </radialGradient>
  </defs>
  ${fonts}
  <rect width="${W}" height="${H}" fill="#07080d"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${body}
</svg>`;
}

function homeScene(fonts: string): string {
  const nodes = [
    [770, 300, 7, "#f7931a"],
    [667, 458, 5, "#ffb347"],
    [179, 449, 6, "#ffffff"],
    [91, 287, 4, "#f7931a"],
    [208, 133, 5, "#ffb347"],
    [671, 145, 8, "#f7931a"],
    [460, 78, 4, "#ffffff"],
    [980, 250, 5, "#ffb347"],
    [1040, 390, 6, "#f7931a"],
    [300, 520, 4, "#ffffff"],
  ];
  const dots = nodes
    .map(
      ([x, y, r, fill]) =>
        `<circle cx="${x}" cy="${y}" r="${
          Number(r) + 7
        }" fill="${fill}" fill-opacity="0.18"/>
         <circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
    )
    .join("");
  return shell(
    "#3a2410",
    `
    <ellipse cx="430" cy="305" rx="150" ry="98" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.25"/>
    <ellipse cx="430" cy="305" rx="248" ry="166" fill="none" stroke="#f7931a" stroke-opacity="0.7" stroke-width="1.75"/>
    <ellipse cx="430" cy="305" rx="345" ry="228" fill="none" stroke="#ffb347" stroke-opacity="0.45" stroke-width="1.4" stroke-dasharray="2 12"/>
    <path d="M250 120 A345 228 0 0 1 760 160" fill="none" stroke="#f7931a" stroke-width="3.5" stroke-linecap="round" opacity="0.95"/>
    <circle cx="760" cy="160" r="6" fill="#fff4e5"/>
    <path d="M120 400 A248 166 0 0 0 430 471" fill="none" stroke="#ffb347" stroke-width="2.5" stroke-linecap="round" opacity="0.85"/>
    ${dots}
    `,
    fonts
  );
}

function productSvg(card: ShotCard | PanelCard, fonts: string): string {
  const sentence = card.lines
    .map(
      (line, index) =>
        `<text x="56" y="${
          168 + index * 36
        }" fill="${MUTED}" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="24">${esc(
          line
        )}</text>`
    )
    .join("");
  const steps = card.steps
    .map((step, index) => {
      const x = 72 + index * 176;
      const last = index === card.steps.length - 1;
      return `<text x="${x}" y="360" text-anchor="middle" fill="${
        last ? ORANGE : INK
      }" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="22" font-weight="700">${esc(
        step
      )}</text>`;
    })
    .join("");
  const panels =
    card.kind === "panel"
      ? card.panels
          .map((panel, index) => {
            const y = 48 + index * 186;
            return `<g transform="translate(630 ${y})">
              <rect width="514" height="170" rx="16" fill="${PANEL}" stroke="${LINE}"/>
              <text x="28" y="52" fill="${ORANGE}" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="700">${esc(
              panel.title
            )}</text>
              <text x="28" y="90" fill="${MUTED}" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="20">${esc(
              panel.line
            )}</text>
              <rect x="28" y="112" width="210" height="36" rx="8" fill="${ORANGE}"/>
              <text x="133" y="136" text-anchor="middle" fill="#1a1208" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="700">${esc(
                panel.button
              )}</text>
            </g>`;
          })
          .join("")
      : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${fonts}
  <rect width="${W}" height="${H}" fill="${BG}"/>
  <rect width="${W}" height="6" fill="${ORANGE}"/>
  <text x="56" y="108" fill="${ORANGE}" font-family="Gittr Sans, DejaVu Sans, sans-serif" font-size="48" font-weight="700">${esc(
    card.title
  )}</text>
  ${sentence}
  <line x1="72" y1="300" x2="424" y2="300" stroke="${ORANGE}" stroke-width="3" stroke-linecap="round"/>
  <circle cx="72" cy="300" r="6" fill="${ORANGE}"/>
  <circle cx="248" cy="300" r="6" fill="${ORANGE}"/>
  <circle cx="424" cy="300" r="7" fill="${INK}"/>
  ${steps}
  ${panels}
</svg>`;
}

const SHOTS: Record<string, ShotCard> = {
  apps: {
    kind: "shot",
    title: "Apps on Nostr",
    lines: ["Installable software, announced", "from the git that built it."],
    steps: ["the git", "push", "listed"],
    file: "apps.png",
  },
  pages: {
    kind: "shot",
    title: "Published sites",
    lines: ["Push the repository.", "The site is live to open."],
    steps: ["the git", "push", "live site"],
    file: "pages.png",
  },
  explore: {
    kind: "shot",
    title: "Repos on Nostr",
    lines: ["Public gits, from any forge.", "One directory."],
    steps: ["any forge", "announce", "find it"],
    file: "explore.png",
  },
};

const PANELS: Record<string, PanelCard> = {
  new: {
    kind: "panel",
    title: "Create or import",
    lines: ["Bring a repository onto Nostr,", "or start a new one."],
    steps: ["import", "or create", "announced"],
    panels: [
      {
        title: "Import a URL",
        line: "GitHub, GitLab, or Codeberg",
        button: "Enter URL",
      },
      {
        title: "Create one",
        line: "A new empty repository",
        button: "Enter a name",
      },
      {
        title: "Bulk import",
        line: "Many repos, in one go",
        button: "Choose repos",
      },
    ],
  },
  help: {
    kind: "panel",
    title: "Help",
    lines: ["Clone it, file an issue,", "or open a pull request."],
    steps: ["clone", "issue", "pull request"],
    panels: [
      {
        title: "Clone",
        line: "SSH or HTTPS, from the repo",
        button: "git clone",
      },
      {
        title: "Issues",
        line: "Talk about the work on the repo",
        button: "Open an issue",
      },
      {
        title: "Pull requests",
        line: "Land a change on the git",
        button: "Open a PR",
      },
    ],
  },
  bounty: {
    kind: "panel",
    title: "Bounty hunt",
    lines: ["Sats sit on an open issue.", "A merged pull request pays them."],
    steps: ["issue", "pull request", "sats"],
    panels: [
      {
        title: "The issue",
        line: "Someone puts sats on it",
        button: "Fund",
      },
      {
        title: "The pull request",
        line: "The fix gets written",
        button: "Open a PR",
      },
      {
        title: "Paid",
        line: "Sats move when it lands",
        button: "Merged",
      },
    ],
  },
  "nostr-git": {
    kind: "panel",
    title: "Nostr git",
    lines: ["A forge can go offline.", "The git stays findable."],
    steps: ["the git", "announce", "still yours"],
    panels: [
      {
        title: "The forge",
        line: "It can go down, or take a repo away",
        button: "Not the only copy",
      },
      {
        title: "Announced",
        line: "The git stays on Nostr",
        button: "Still findable",
      },
      {
        title: "Yours",
        line: "Repos, pages, and apps",
        button: "One push",
      },
    ],
  },
};

async function roundedShot(
  file: string,
  width: number
): Promise<{ buffer: Buffer; height: number }> {
  const source = sharp(join(ASSETS, file));
  const meta = await source.metadata();
  const height = Math.max(
    1,
    Math.round(((meta.height || 1) / (meta.width || 1)) * width)
  );
  const resized = await sharp(join(ASSETS, file))
    .resize(width, height)
    .png()
    .toBuffer();
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="1" y="1" width="${
      width - 2
    }" height="${height - 2}" rx="16" fill="#fff"/></svg>`
  );
  const buffer = await sharp(resized)
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
  return { buffer, height };
}

const HOME_LOGO: LogoSpot = { left: 300, top: 175, size: 270 };

export async function renderHubScenePng(id: string): Promise<Buffer> {
  const fonts = await fontStyle();
  const logo = await sharp(join(process.cwd(), "public", "logo.svg"))
    .png()
    .toBuffer()
    .catch(() => null);

  if (id === "home" || (!SHOTS[id] && !PANELS[id])) {
    const base = await sharp(Buffer.from(homeScene(fonts)))
      .png()
      .toBuffer();
    const layers: { input: Buffer; left: number; top: number }[] = [];
    if (logo) {
      const mark = await sharp(logo)
        .resize(HOME_LOGO.size, HOME_LOGO.size, { fit: "contain" })
        .png()
        .toBuffer();
      layers.push({ input: mark, left: HOME_LOGO.left, top: HOME_LOGO.top });
    }
    try {
      const signature = await sharp(
        join(process.cwd(), "public", "brand", "gittr-signature.png")
      )
        .resize(280, undefined, { fit: "inside" })
        .png()
        .toBuffer();
      layers.push({ input: signature, left: 880, top: 448 });
    } catch {
      /* orbit still reads as the homepage */
    }
    if (layers.length === 0) return base;
    return sharp(base).composite(layers).png().toBuffer();
  }

  const card = SHOTS[id] ?? PANELS[id]!;
  const base = await sharp(Buffer.from(productSvg(card, fonts)))
    .png()
    .toBuffer();
  const layers: { input: Buffer; left: number; top: number }[] = [];
  try {
    const lockup = await sharp(
      join(process.cwd(), "public", "brand", "gittr-lockup.png")
    )
      .resize(280, undefined, { fit: "inside" })
      .png()
      .toBuffer();
    layers.push({ input: lockup, left: 56, top: 400 });
  } catch {
    /* the page title still names the card */
  }
  if (card.kind === "shot") {
    const shot = await roundedShot(card.file, 520);
    layers.push({
      input: shot.buffer,
      left: 640,
      top: Math.max(80, Math.round((H - shot.height) / 2)),
    });
  }
  return sharp(base).composite(layers).png().toBuffer();
}
