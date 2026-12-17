import type { DeliveryFailureCode } from "@/server/channels/types";

export type SelfTestState =
  | { status: "idle" }
  | { status: "sent" }
  | {
      status: "error";
      error: "not_found" | "not_email" | "no_account" | "credentials_unreadable" | "too_soon";
    }
  /** `mayHaveArrived`: the connection broke after the message went out. */
  | { status: "failed"; code: DeliveryFailureCode; mayHaveArrived: boolean };

export const idleSelfTest: SelfTestState = { status: "idle" };
