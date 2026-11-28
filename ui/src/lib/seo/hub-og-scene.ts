/**
 * Hub share pictures are drawings, not a title with a logo.
 * Messengers only keep a still PNG, so each page is one frame of a scene:
 * orbits, imports merging, a wall of repos, a launcher, site windows.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const W = 1200;
const H = 630;

type LogoSpot = { left: number; top: number; size: number };

function shell(glow: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="glow" cx="50%" cy="50%" r="58%">
      <stop offset="0%" stop-color="${glow}"/>
      <stop offset="55%" stop-color="#10131b"/>
      <stop offset="100%" stop-color="#07080d"/>
    </radialGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="45%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#07080d"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${body}
</svg>`;
}

function starfield(): string {
  const stars: string[] = [];
  const pts = [
    [80, 70],
    [140, 180],
    [220, 90],
    [640, 60],
    [720, 140],
    [860, 80],
    [980, 160],
    [1100, 90],
    [1040, 240],
    [90, 420],
    [160, 540],
    [1080, 480],
    [1140, 360],
    [40, 300],
    [900, 520],
  ];
  for (const [x, y] of pts) {
    stars.push(
      `<circle cx="${x}" cy="${y}" r="1.4" fill="#ffffff" fill-opacity="0.45"/>`
    );
  }
  return stars.join("");
}

function homeScene(): string {
  const nodes = [
    [770, 300, 7, "#2db4aa"],
    [667, 458, 5, "#a855f7"],
    [179, 449, 6, "#ffffff"],
    [91, 287, 4, "#2db4aa"],
    [208, 133, 5, "#a855f7"],
    [671, 145, 8, "#2db4aa"],
    [460, 78, 4, "#ffffff"],
    [980, 250, 5, "#a855f7"],
    [1040, 390, 6, "#2db4aa"],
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
    "#2a2158",
    `
    ${starfield()}
    <ellipse cx="430" cy="305" rx="150" ry="98" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.25"/>
    <ellipse cx="430" cy="305" rx="248" ry="166" fill="none" stroke="#2db4aa" stroke-opacity="0.55" stroke-width="1.75"/>
    <ellipse cx="430" cy="305" rx="345" ry="228" fill="none" stroke="#a855f7" stroke-opacity="0.4" stroke-width="1.4" stroke-dasharray="2 12"/>
    <path d="M250 120 A345 228 0 0 1 760 160" fill="none" stroke="#2db4aa" stroke-width="3.5" stroke-linecap="round" opacity="0.95"/>
    <circle cx="760" cy="160" r="6" fill="#eafffb"/>
    <path d="M120 400 A248 166 0 0 0 430 471" fill="none" stroke="#a855f7" stroke-width="2.5" stroke-linecap="round" opacity="0.8"/>
    ${dots}
    `
  );
}

function forgeMark(kind: "gh" | "gl" | "cb"): string {
  if (kind === "gh") {
    return `<circle cx="36" cy="36" r="36" fill="#161b22"/>
      <g transform="translate(10,10) scale(0.52)">
        <path fill="#e8eaed" d="M48.9 0C21.8 0 0 22 0 49.2c0 21.8 14 40.2 33.4 46.7 2.4.5 3.3-1 3.3-2.4 0-1.1 0-5 0-9.1-13.6 2.9-16.4-5.9-16.4-5.9-2.2-5.7-5.4-7.2-5.4-7.2-4.4-3 .3-3 .3-3 4.9.3 7.5 5.1 7.5 5.1 4.4 7.5 11.5 5.3 14.3 4.1.4-3.2 1.7-5.3 3.1-6.6-10.8-1.1-22.3-5.4-22.3-24.3 0-5.4 1.9-9.8 5-13.2-.5-1.2-2.2-6.3.5-13 0 0 4.1-1.3 13.4 5 3.9-1.1 8.1-1.6 12.2-1.6s8.3.6 12.2 1.6c9.3-6.4 13.4-5 13.4-5 2.7 6.8 1 11.8.5 13 3.2 3.4 5 7.8 5 13.2 0 18.9-11.4 23.1-22.3 24.3 1.8 1.5 3.3 4.5 3.3 9.1 0 6.6 0 11.8 0 13.5 0 1.3.9 2.9 3.3 2.4C83.7 89.4 97.7 71 97.7 49.2 97.7 22 75.8 0 48.9 0z"/>
      </g>`;
  }
  if (kind === "gl") {
    return `<circle cx="36" cy="36" r="36" fill="#e24329"/>
      <path fill="#ffffff" d="M36 14l8 16h-6l-2 8-2-8h-6z"/>
      <path fill="#fff3" d="M22 30h28L36 54z"/>`;
  }
  return `<circle cx="36" cy="36" r="36" fill="#2185d0"/>
    <path fill="#ffffff" d="M16 44l12-22 8 12 6-8 14 18z"/>`;
}

function newScene(): string {
  return shell(
    "#14343a",
    `
    ${starfield()}
    <path d="M150 150 C 340 140, 520 250, 760 300" fill="none" stroke="#e8eaed" stroke-opacity="0.55" stroke-width="2.5"/>
    <path d="M150 315 C 360 315, 540 300, 760 308" fill="none" stroke="#e24329" stroke-opacity="0.8" stroke-width="2.5"/>
    <path d="M150 480 C 340 470, 540 360, 760 320" fill="none" stroke="#2185d0" stroke-opacity="0.85" stroke-width="2.5"/>
    <circle cx="280" cy="168" r="4" fill="#ffffff"/>
    <circle cx="430" cy="210" r="5" fill="#2db4aa"/>
    <circle cx="560" cy="255" r="4" fill="#ffffff"/>
    <circle cx="340" cy="315" r="4" fill="#e24329"/>
    <circle cx="520" cy="308" r="5" fill="#ffffff"/>
    <circle cx="300" cy="450" r="4" fill="#7ec8f0"/>
    <circle cx="470" cy="390" r="5" fill="#2185d0"/>
    <circle cx="640" cy="340" r="4" fill="#ffffff"/>
    <g transform="translate(48,114)">${forgeMark("gh")}</g>
    <g transform="translate(48,279)">${forgeMark("gl")}</g>
    <g transform="translate(48,444)">${forgeMark("cb")}</g>
    `
  );
}

function repoCard(
  x: number,
  y: number,
  rot: number,
  opacity: number,
  accent: string
): string {
  return `<g transform="translate(${x} ${y}) rotate(${rot})" opacity="${opacity}">
    <rect width="300" height="132" rx="18" fill="#141822" stroke="#ffffff" stroke-opacity="0.08"/>
    <rect width="300" height="132" rx="18" fill="url(#sheen)"/>
    <circle cx="28" cy="36" r="8" fill="${accent}"/>
    <rect x="48" y="28" width="150" height="10" rx="5" fill="#f4f6fb" fill-opacity="0.9"/>
    <rect x="48" y="50" width="90" height="8" rx="4" fill="#ffffff" fill-opacity="0.28"/>
    <rect x="22" y="84" width="180" height="8" rx="4" fill="#ffffff" fill-opacity="0.16"/>
    <rect x="22" y="102" width="120" height="8" rx="4" fill="${accent}" fill-opacity="0.55"/>
  </g>`;
}

function exploreScene(): string {
  return shell(
    "#1a2744",
    `
    ${repoCard(40, 36, -10, 0.45, "#a855f7")}
    ${repoCard(280, 8, 6, 0.55, "#2db4aa")}
    ${repoCard(540, 48, -4, 0.7, "#ffffff")}
    ${repoCard(820, 20, 8, 0.5, "#a855f7")}
    ${repoCard(120, 210, 5, 0.85, "#2db4aa")}
    ${repoCard(430, 188, -7, 1, "#a855f7")}
    ${repoCard(760, 230, 4, 0.8, "#2db4aa")}
    ${repoCard(250, 400, -3, 0.65, "#ffffff")}
    ${repoCard(600, 420, 7, 0.75, "#2db4aa")}
    `
  );
}

function tile(
  x: number,
  y: number,
  size: number,
  fill: string,
  glyph: string
): string {
  const s = size;
  return `<g transform="translate(${x} ${y})">
    <rect width="${s}" height="${s}" rx="${Math.round(
    s * 0.28
  )}" fill="${fill}"/>
    <rect width="${s}" height="${s}" rx="${Math.round(
    s * 0.28
  )}" fill="url(#sheen)"/>
    <g transform="translate(${s / 2} ${
    s / 2
  })" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
      ${glyph}
    </g>
  </g>`;
}

function appsScene(): string {
  return shell(
    "#2a1848",
    `
    ${tile(
      90,
      150,
      150,
      "#5b3cc4",
      `<path d="M-8 18 L4 -20 L8 -4 L22 -8 L-6 22z" fill="#ffffff" stroke="none"/>`
    )}
    ${tile(
      280,
      70,
      170,
      "#1f8f88",
      `<rect x="-28" y="-36" width="56" height="72" rx="10"/><path d="M-12 -8h24M-12 8h24"/>`
    )}
    ${tile(
      500,
      130,
      140,
      "#c26b2d",
      `<circle cx="0" cy="-6" r="16"/><path d="M-22 28c4-16 40-16 44 0"/>`
    )}
    ${tile(
      700,
      60,
      160,
      "#314e9a",
      `<path d="M-30 10h60M-10 -30v60"/><circle cx="0" cy="0" r="10" fill="#ffffff" stroke="none"/>`
    )}
    ${tile(
      930,
      160,
      150,
      "#7a3e9a",
      `<path d="M-26 8c0-22 52-22 52 0 0 18-26 16-26 32"/><circle cx="0" cy="28" r="3" fill="#ffffff" stroke="none"/>`
    )}
    ${tile(
      360,
      320,
      180,
      "#243044",
      `<rect x="-34" y="-28" width="68" height="50" rx="8"/><path d="M-16 22h32"/>`
    )}
    ${tile(
      620,
      340,
      150,
      "#14635e",
      `<path d="M-20 -24l40 20-40 20z" fill="#ffffff" stroke="none"/>`
    )}
    ${tile(
      860,
      360,
      130,
      "#3a3f73",
      `<circle cx="0" cy="0" r="22"/><path d="M0 -8v10l8 6"/>`
    )}
    `
  );
}

function windowFrame(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  opacity: number,
  accent: string
): string {
  return `<g transform="translate(${x} ${y}) rotate(${rot})" opacity="${opacity}">
    <rect width="${w}" height="${h}" rx="16" fill="#12151d" stroke="#ffffff" stroke-opacity="0.1"/>
    <rect width="${w}" height="36" rx="16" fill="#1c2230"/>
    <rect y="18" width="${w}" height="18" fill="#1c2230"/>
    <circle cx="20" cy="18" r="5" fill="#ff5f57"/>
    <circle cx="38" cy="18" r="5" fill="#febc2e"/>
    <circle cx="56" cy="18" r="5" fill="#28c840"/>
    <rect x="18" y="56" width="${w - 36}" height="${Math.round(
    h * 0.28
  )}" rx="8" fill="${accent}" fill-opacity="0.85"/>
    <rect x="18" y="${78 + Math.round(h * 0.28)}" width="${Math.round(
    (w - 36) * 0.62
  )}" height="12" rx="6" fill="#ffffff" fill-opacity="0.75"/>
    <rect x="18" y="${100 + Math.round(h * 0.28)}" width="${Math.round(
    (w - 36) * 0.4
  )}" height="10" rx="5" fill="#ffffff" fill-opacity="0.28"/>
    <rect x="18" y="${128 + Math.round(h * 0.28)}" width="${Math.round(
    (w - 50) * 0.46
  )}" height="46" rx="8" fill="#ffffff" fill-opacity="0.08"/>
    <rect x="${18 + Math.round((w - 50) * 0.5)}" y="${
    128 + Math.round(h * 0.28)
  }" width="${Math.round(
    (w - 50) * 0.46
  )}" height="46" rx="8" fill="#ffffff" fill-opacity="0.08"/>
  </g>`;
}

function pagesScene(): string {
  return shell(
    "#10243a",
    `
    ${windowFrame(640, 40, 480, 300, 7, 0.55, "#a855f7")}
    ${windowFrame(400, 130, 520, 340, -4, 0.78, "#c26b2d")}
    ${windowFrame(70, 80, 560, 420, -2, 1, "#2db4aa")}
    `
  );
}

function helpScene(): string {
  return shell(
    "#1b2430",
    `
    <g transform="translate(80 160) rotate(-8)">
      <rect width="420" height="120" rx="20" fill="#141820" stroke="#2db4aa" stroke-opacity="0.5"/>
      <text x="28" y="72" fill="#9ff3ec" font-family="DejaVu Sans, sans-serif" font-size="32">git clone</text>
    </g>
    <g transform="translate(460 90) rotate(6)">
      <rect width="280" height="160" rx="20" fill="#1a1428" stroke="#a855f7" stroke-opacity="0.7"/>
      <circle cx="46" cy="56" r="14" fill="none" stroke="#a855f7" stroke-width="3"/>
      <path d="M46 48 v10" stroke="#a855f7" stroke-width="3" stroke-linecap="round"/>
      <text x="78" y="64" fill="#efe7ff" font-family="DejaVu Sans, sans-serif" font-size="28">issue</text>
      <rect x="28" y="100" width="180" height="10" rx="5" fill="#ffffff" fill-opacity="0.25"/>
    </g>
    <g transform="translate(700 250) rotate(-4)">
      <rect width="380" height="200" rx="22" fill="#121820" stroke="#ffffff" stroke-opacity="0.12"/>
      <path d="M50 70 h80 M90 40 v80 M200 50 h120 M200 90 h80" stroke="#2db4aa" stroke-width="4" stroke-linecap="round"/>
      <circle cx="300" cy="140" r="22" fill="none" stroke="#a855f7" stroke-width="4"/>
      <path d="M292 140 h16 M300 132 v16" stroke="#a855f7" stroke-width="3"/>
    </g>
    <g transform="translate(180 400)">
      <rect width="240" height="90" rx="45" fill="#2db4aa"/>
      <text x="36" y="56" fill="#06221f" font-family="DejaVu Sans, sans-serif" font-size="28" font-weight="700">pull request</text>
    </g>
    `
  );
}

function nostrScene(): string {
  return shell(
    "#241838",
    `
    <path d="M230 300 C 400 180, 620 420, 860 280" fill="none" stroke="#2db4aa" stroke-width="3" stroke-dasharray="6 10"/>
    <circle cx="230" cy="300" r="8" fill="#2db4aa"/>
    <circle cx="520" cy="250" r="8" fill="#a855f7"/>
    <circle cx="860" cy="280" r="8" fill="#ffffff"/>
    <g transform="translate(120 180)">
      <rect width="200" height="150" rx="18" fill="#141822" stroke="#2db4aa" stroke-opacity="0.6"/>
      <path d="M30 70 h140 M30 96 h90" stroke="#ffffff" stroke-opacity="0.7" stroke-width="8" stroke-linecap="round"/>
    </g>
    <g transform="translate(430 150)">
      <rect width="220" height="170" rx="16" fill="#12151d" stroke="#a855f7" stroke-opacity="0.7"/>
      <rect width="220" height="28" fill="#1c2230"/>
      <rect x="16" y="48" width="188" height="48" rx="6" fill="#a855f7" fill-opacity="0.8"/>
      <rect x="16" y="112" width="120" height="10" rx="5" fill="#ffffff" fill-opacity="0.4"/>
    </g>
    <g transform="translate(820 190)">
      <rect width="150" height="150" rx="40" fill="#1f8f88"/>
      <path d="M55 95 L78 40 L88 70 L118 58 L48 108z" fill="#ffffff"/>
    </g>
    `
  );
}

function bountyScene(): string {
  return shell(
    "#2a2210",
    `
    <g transform="translate(620 40)">
      <path d="M150 20 L210 200 L150 180 L190 420 L40 190 L120 210 Z" fill="#f5c451"/>
      <path d="M150 20 L210 200 L150 180 L190 420 L40 190 L120 210 Z" fill="url(#sheen)"/>
    </g>
    <g transform="translate(80 140) rotate(-6)">
      <rect width="520" height="300" rx="24" fill="#16130e" stroke="#f5c451" stroke-opacity="0.45"/>
      <rect x="36" y="40" width="220" height="18" rx="9" fill="#ffffff" fill-opacity="0.85"/>
      <rect x="36" y="80" width="300" height="12" rx="6" fill="#ffffff" fill-opacity="0.25"/>
      <rect x="36" y="108" width="240" height="12" rx="6" fill="#ffffff" fill-opacity="0.18"/>
      <rect x="36" y="200" width="160" height="48" rx="24" fill="#f5c451"/>
      <text x="62" y="232" fill="#2a1c04" font-family="DejaVu Sans, sans-serif" font-size="24" font-weight="700">sats</text>
    </g>
    <circle cx="980" cy="120" r="18" fill="#f5c451" fill-opacity="0.9"/>
    <circle cx="1060" cy="200" r="10" fill="#f5c451" fill-opacity="0.55"/>
    <circle cx="900" cy="80" r="7" fill="#ffffff" fill-opacity="0.7"/>
    `
  );
}

const SCENES: Record<string, { svg: () => string; logo: LogoSpot }> = {
  home: { svg: homeScene, logo: { left: 300, top: 175, size: 270 } },
  new: { svg: newScene, logo: { left: 820, top: 165, size: 300 } },
  explore: { svg: exploreScene, logo: { left: 1090, top: 36, size: 72 } },
  apps: { svg: appsScene, logo: { left: 24, top: 24, size: 64 } },
  pages: { svg: pagesScene, logo: { left: 1100, top: 530, size: 72 } },
  help: { svg: helpScene, logo: { left: 1088, top: 36, size: 72 } },
  "nostr-git": { svg: nostrScene, logo: { left: 520, top: 400, size: 120 } },
  bounty: { svg: bountyScene, logo: { left: 36, top: 36, size: 72 } },
};

export async function renderHubScenePng(id: string): Promise<Buffer> {
  const scene = SCENES[id] ?? SCENES.home!;
  const base = await sharp(Buffer.from(scene.svg())).png().toBuffer();
  try {
    const logo = await sharp(join(process.cwd(), "public", "logo.svg"))
      .resize(scene.logo.size, scene.logo.size, { fit: "contain" })
      .png()
      .toBuffer();
    return sharp(base)
      .composite([{ input: logo, left: scene.logo.left, top: scene.logo.top }])
      .png()
      .toBuffer();
  } catch {
    return base;
  }
}
