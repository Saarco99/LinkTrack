import type { StaticImageData } from "next/image";
import account from "./pictures/account.webp";
import phone from "./pictures/phone.webp";
import sampleData from "./pictures/sample-data.webp";
import profile from "./pictures/profile.webp";
import look from "./pictures/look.webp";
import email from "./pictures/email.webp";
import tracks from "./pictures/tracks.webp";
import releases from "./pictures/releases.webp";
import contacts from "./pictures/contacts.webp";
import campaign from "./pictures/campaign.webp";
import message from "./pictures/message.webp";
import templates from "./pictures/templates.webp";
import review from "./pictures/review.webp";
import later from "./pictures/later.webp";
import sending from "./pictures/sending.webp";
import byHand from "./pictures/by-hand.webp";
import copy from "./pictures/copy.webp";
import results from "./pictures/results.webp";
import heatMap from "./pictures/heat-map.webp";
import support from "./pictures/support.webp";
import releaseDay from "./pictures/release-day.webp";
import replies from "./pictures/replies.webp";
import sentToYou from "./pictures/sent-to-you.webp";
import soundcloud from "./pictures/soundcloud.webp";
import leaks from "./pictures/leaks.webp";
import optOuts from "./pictures/opt-outs.webp";
import emailSettings from "./pictures/email-settings.webp";
import plan from "./pictures/plan.webp";

/**
 * One picture for each part of the guide, made from the real screens with
 * fictional data by tests/e2e/guide-pictures.spec.ts. Remake them when a
 * screen in the guide changes.
 */
export const PICTURES = {
  account,
  phone,
  sampleData,
  profile,
  look,
  email,
  tracks,
  releases,
  contacts,
  campaign,
  message,
  templates,
  review,
  later,
  sending,
  byHand,
  copy,
  results,
  heatMap,
  support,
  releaseDay,
  replies,
  sentToYou,
  soundcloud,
  leaks,
  optOuts,
  emailSettings,
  plan,
} as const satisfies Record<string, StaticImageData>;

/** Pictures of a phone screen, shown narrower so they are not taller than the page. */
export const PHONE_PICTURES: ReadonlySet<keyof typeof PICTURES> = new Set(["phone"]);
