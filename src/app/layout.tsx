import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LinkTrack",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" dir="ltr" className="dark h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
