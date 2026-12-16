import { Suspense } from "react";
import { AppNav } from "@/components/app-nav";
import { requireMember } from "@/server/auth/session";

async function NavForMember() {
  const { user } = await requireMember();
  return <AppNav userName={user.name} />;
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      {/* The placeholder reads no URL: the static shell is prerendered without one. */}
      <Suspense
        fallback={
          <div className="hidden w-60 shrink-0 border-e border-sidebar-border bg-sidebar md:block" />
        }
      >
        <NavForMember />
      </Suspense>
      <main className="mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-8 px-5 pt-8 pb-28 md:px-10 md:py-10">
        {children}
      </main>
    </div>
  );
}
