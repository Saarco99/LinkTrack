/* eslint-disable @next/next/no-img-element -- this is drawn into a picture, no browser loads it */
import type { ReactElement } from "react";
import { artistInitials } from "@/server/domain/artist-picture";
import {
  CARD_SIZE,
  setText,
  type CardBox,
  type CardFont,
  type CardText,
} from "@/server/domain/artist-page/card";
import { inkOn } from "@/server/domain/artist-page/looks";
import { directionOf, type ArtistPageView } from "@/server/domain/artist-page/view";
import { LOOK_DESIGNS } from "./looks";

/*
 * What is on the picture that chats show with an artist page, in the two
 * looks (ADR-0010). The program that draws it knows flexbox and little else,
 * so every line of text comes ready from `setText`.
 */

export interface CardFonts {
  poster: CardFont;
  sans: CardFont;
  /** Cyrillic, Greek and Hebrew. */
  more: CardFont;
}

export interface CardPhoto {
  /** Cut to `PHOTO_SIZES` of the look. */
  photo: string;
  /** The same one without any edge in it, for behind everything. */
  glow: string;
}

export const PHOTO_SIZES = {
  classic: { width: 230, height: 230 },
  headliner: { width: 660, height: CARD_SIZE.height },
} as const;

interface CardOptions {
  fonts: CardFonts;
  picture: CardPhoto | null;
  /** linktrack.app */
  host: string;
}

const ALL = { position: "absolute", left: 0, top: 0, ...CARD_SIZE } as const;
const fade = (way: string, color: string, from: number, to: number) =>
  `linear-gradient(${way},${color} ${from}%,${color}00 ${to}%)`;

const Lines = ({ text, end }: { text: CardText; end: "center" | "flex-start" | "flex-end" }) => (
  <div
    style={{
      display: "flex",
      flexDirection: "column",
      alignItems: end,
      fontFamily: text.font,
      fontSize: text.size,
      lineHeight: text.lead,
      whiteSpace: "pre",
    }}
  >
    {text.lines.map((line, index) => (
      <div key={index} style={{ display: "flex" }}>
        {line}
      </div>
    ))}
  </div>
);

/** The name, or the address when the name is in writing that cannot be drawn. */
function headingOf(view: ArtistPageView, name: string, fonts: readonly CardFont[], box: CardBox) {
  const drawn = setText(name, fonts, box);
  const text = drawn ?? setText(`@${view.address}`, fonts, box);
  if (!text) throw new Error("an address has letters that no typeface of the card has");
  return { text, isName: drawn !== null, isRtl: drawn !== null && directionOf(name) === "rtl" };
}

/** Where the page is, in its colour, as on a button. */
function AddressTag({
  view,
  fonts,
  host,
  isName,
}: { view: ArtistPageView; isName: boolean } & CardOptions) {
  const text = setText(isName ? `${host}/@${view.address}` : host, [fonts.sans], {
    width: 560,
    height: 48,
    max: 30,
    min: 18,
  });
  return text ? (
    <div
      style={{
        display: "flex",
        padding: "11px 24px",
        borderRadius: view.look === "classic" ? 32 : 6,
        background: view.accent,
        color: inkOn(view.accent),
      }}
    >
      <Lines text={text} end="center" />
    </div>
  ) : null;
}

const Glow = ({ view, picture }: { view: ArtistPageView; picture: CardPhoto | null }) => (
  <div style={{ ...ALL, display: "flex", opacity: picture ? 0.42 : 0.3 }}>
    {picture ? (
      <img src={picture.glow} alt="" {...CARD_SIZE} />
    ) : (
      <div
        style={{ ...ALL, backgroundImage: `radial-gradient(${view.accent},${view.accent}00 70%)` }}
      />
    )}
  </div>
);

function ClassicCard(props: { view: ArtistPageView } & CardOptions) {
  const { view, fonts, picture } = props;
  const { ground, text } = LOOK_DESIGNS.classic.colors;
  const typefaces = [fonts.sans, fonts.more];
  const size = PHOTO_SIZES.classic;
  const heading = headingOf(view, view.name, typefaces, {
    width: 1040,
    height: 130,
    max: 84,
    min: 36,
  });
  const initials = setText(heading.isName ? artistInitials(view.name) : "@", typefaces, {
    ...size,
    max: 84,
    min: 84,
  });
  const line =
    view.line && setText(view.line, typefaces, { width: 900, height: 76, max: 28, min: 28 });
  return (
    <div
      style={{
        ...CARD_SIZE,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 18,
        background: ground,
        color: text,
      }}
    >
      <Glow view={view} picture={picture} />
      <div style={{ ...ALL, backgroundImage: fade("0deg", ground, 0, 70) }} />
      {picture ? (
        <img src={picture.photo} alt="" {...size} style={{ borderRadius: size.width / 2 }} />
      ) : (
        <div
          style={{
            ...size,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: size.width / 2,
            background: view.accent,
            color: inkOn(view.accent),
          }}
        >
          {initials ? <Lines text={initials} end="center" /> : null}
        </div>
      )}
      <Lines text={heading.text} end="center" />
      {line ? (
        <div style={{ display: "flex", opacity: 0.78 }}>
          <Lines text={line} end="center" />
        </div>
      ) : null}
      <AddressTag {...props} isName={heading.isName} />
    </div>
  );
}

function HeadlinerCard(props: { view: ArtistPageView } & CardOptions) {
  const { view, fonts, picture } = props;
  const { ground, text } = LOOK_DESIGNS.headliner.colors;
  const width = picture ? 560 : 1080;
  const {
    text: heading,
    isName,
    isRtl,
  } = headingOf(view, view.name.toLocaleUpperCase(), [fonts.poster, fonts.more], {
    width,
    height: 340,
    max: picture ? 170 : 210,
    min: 40,
  });
  const end = isRtl ? "flex-end" : "flex-start";
  const line =
    view.line &&
    setText(view.line, [fonts.sans, fonts.more], { width, height: 76, max: 28, min: 28 });
  return (
    <div
      style={{
        ...CARD_SIZE,
        display: "flex",
        flexDirection: "column",
        alignItems: end,
        justifyContent: "flex-end",
        gap: 20,
        padding: 54,
        background: ground,
        color: text,
      }}
    >
      {picture ? (
        <img
          src={picture.photo}
          alt=""
          {...PHOTO_SIZES.headliner}
          style={{ position: "absolute", top: 0, [isRtl ? "left" : "right"]: 0 }}
        />
      ) : (
        <Glow view={view} picture={null} />
      )}
      {picture ? (
        <div
          style={{ ...ALL, backgroundImage: fade(isRtl ? "270deg" : "90deg", ground, 45, 68) }}
        />
      ) : null}
      <Lines text={heading} end={end} />
      {line ? (
        <div style={{ display: "flex", opacity: 0.86 }}>
          <Lines text={line} end={end} />
        </div>
      ) : null}
      <AddressTag {...props} isName={isName} />
    </div>
  );
}

const CARDS = { classic: ClassicCard, headliner: HeadlinerCard };

export function artistPageCard(view: ArtistPageView, options: CardOptions): ReactElement {
  // Called and not used as a component: the program that draws it is not React.
  return CARDS[view.look]({ view, ...options });
}
