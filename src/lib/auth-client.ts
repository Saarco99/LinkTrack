"use client";

import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { fetchOrUnavailable } from "@/lib/reach-server";

export const authClient = createAuthClient({
  plugins: [twoFactorClient()],
  fetchOptions: { customFetchImpl: fetchOrUnavailable },
});
