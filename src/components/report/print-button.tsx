"use client";

import { Button } from "@/components/ui/button";

/** The browser's own print dialog, which can also save a PDF. Not printed itself. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="print:hidden"
      onClick={() => window.print()}
    >
      {label}
    </Button>
  );
}
