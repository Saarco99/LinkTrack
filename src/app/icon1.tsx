import { appIcon } from "@/lib/app-icon";

// A large PNG for the web app manifest: Android needs 192 px or more.
export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function LargeIcon() {
  return appIcon(size.width);
}
