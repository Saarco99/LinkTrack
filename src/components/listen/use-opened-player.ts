import { useState } from "react";
import type { Player } from "./listening-player";

/** The player the page keeps, given the one it had and the one a new render brought. */
export const keptPlayer = (opened: Player, latest: Player): Player =>
  opened.kind === "preparing" ? latest : opened;

/**
 * The player a page opened with. Every render can bring another audio address
 * (a new visit, a stream copy made meanwhile), and a new address would stop
 * the music. Only a track that had nothing to play yet takes the new one.
 */
export function useOpenedPlayer(latest: Player): Player {
  const [opened, setOpened] = useState(latest);
  const player = keptPlayer(opened, latest);
  if (player !== opened && player.kind !== "preparing") setOpened(player);
  return player;
}
