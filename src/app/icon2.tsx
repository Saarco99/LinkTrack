import { appIcon } from "@/lib/app-icon";

// The size Android asks for first in the web app manifest.
export const size = { width: 192, height: 192 };
export const contentType = "image/png";

export default function MediumIcon() {
  return appIcon(size.width);
}
