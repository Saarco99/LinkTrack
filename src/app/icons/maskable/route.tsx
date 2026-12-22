import { appIcon } from "@/lib/app-icon";

// Android's adaptive icon from the web app manifest. A plain route rather than
// an icon file, so browser tabs never pick this smaller drawing.
export function GET() {
  return appIcon(512, { maskable: true });
}
