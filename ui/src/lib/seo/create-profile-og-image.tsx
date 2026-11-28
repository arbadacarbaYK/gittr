import { ImageResponse } from "next/og";

import {
  OG_SIZE,
  OgCardFrame,
  OgWrappedLine,
  loadGittrSignatureDataUrl,
} from "./create-og-image";
import type { ProfileOgData } from "./fetch-profile-og-data";

function nameSize(name: string): number {
  if (name.length > 42) return 46;
  if (name.length > 26) return 58;
  if (name.length > 16) return 68;
  return 80;
}

function initial(name: string): string {
  const ch = name.trim().charAt(0);
  return ch ? ch.toUpperCase() : "N";
}

/** Person card in the same frame as a repo: name, handle, about, face. */
export async function createProfileOgImage(
  data: ProfileOgData
): Promise<ImageResponse> {
  const signature = await loadGittrSignatureDataUrl(250);
  const size = nameSize(data.name);
  const textWidth = 720;

  return new ImageResponse(
    (
      <OgCardFrame signature={signature}>
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            flex: 1,
            width: "100%",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 40,
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              maxWidth: textWidth,
            }}
          >
            <div
              style={{
                display: "flex",
                fontSize: size,
                fontWeight: 700,
                letterSpacing: -1.5,
                lineHeight: 1.05,
                color: "rgb(245, 247, 250)",
              }}
            >
              {data.name}
            </div>
            {data.handle ? (
              <div
                style={{
                  display: "flex",
                  marginTop: 14,
                  fontSize: 28,
                  fontWeight: 500,
                  color: "rgb(150, 160, 175)",
                }}
              >
                {data.handle}
              </div>
            ) : null}
            {data.about ? (
              <OgWrappedLine
                text={data.about}
                width={textWidth}
                fontSize={28}
                color="rgb(198, 206, 218)"
                marginTop={22}
                maxHeight={150}
              />
            ) : null}
          </div>
          {data.avatarDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.avatarDataUrl}
              width={220}
              height={220}
              alt=""
              style={{
                borderRadius: 110,
                border: "2px solid rgb(55, 62, 78)",
                objectFit: "cover",
                flexShrink: 0,
              }}
            />
          ) : (
            <div
              style={{
                display: "flex",
                width: 220,
                height: 220,
                borderRadius: 110,
                border: "2px solid rgb(90, 58, 24)",
                background: "rgb(32, 22, 12)",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                fontSize: 92,
                fontWeight: 700,
                color: "rgb(247, 147, 26)",
              }}
            >
              {initial(data.name)}
            </div>
          )}
        </div>
      </OgCardFrame>
    ),
    { ...OG_SIZE }
  );
}
