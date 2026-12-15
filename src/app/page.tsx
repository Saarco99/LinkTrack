import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-4 p-8">
      <h1 className="text-3xl font-semibold">LinkTrack</h1>
      <Button className="self-start">Get started</Button>
    </main>
  );
}
