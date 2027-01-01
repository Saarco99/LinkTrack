import type { PageLook } from "@/server/domain/artist-page/looks";
import { classic } from "./classic";
import { headliner } from "./headliner";
import type { LookDesign } from "./shared";

export const LOOK_DESIGNS: Record<PageLook, LookDesign> = { classic, headliner };
