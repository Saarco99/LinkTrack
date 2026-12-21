import logo from "./soundcloud-logo-white.png";

/**
 * SoundCloud's attribution: its official logo, unaltered, white on SoundCloud
 * black, linking to where the data came from (docs/PROJECT_CONTEXT.md §3.1).
 */
export function SoundCloudCredit({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex self-start bg-[#121212] p-2 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {/* A fixed, local file: next/image would add nothing for 2 KB. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logo.src} alt={label} width={120} height={15} />
    </a>
  );
}
