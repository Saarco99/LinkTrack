import type { PixelIconName } from "@/components/pixel/icons";

export type AccountKey = "artist" | "listener";

export const ARTIST_ACCOUNT = "/settings/profile";
export const LISTENER_ACCOUNT = "/pool/settings";

/** The accounts somebody can have: what they send is in one, and how they listen in the other. */
export const ACCOUNTS: readonly { key: AccountKey; href: string; icon: PixelIconName }[] = [
  { key: "artist", href: ARTIST_ACCOUNT, icon: "user" },
  { key: "listener", href: LISTENER_ACCOUNT, icon: "headphones" },
];
