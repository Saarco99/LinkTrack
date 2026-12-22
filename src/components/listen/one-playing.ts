/** What a page needs of a player to stop it. */
export interface Pausable {
  pause(): void;
}

/**
 * Keeps one track playing on a page with a player per track: when one
 * starts, every other one is asked to stop. Uploaded tracks already stop
 * each other; this also covers SoundCloud's players next to them.
 */
export class OnePlaying {
  readonly #players = new Map<string, Pausable>();

  /** Called with null when the player leaves the page. */
  set(trackId: string, player: Pausable | null): void {
    if (player) this.#players.set(trackId, player);
    else this.#players.delete(trackId);
  }

  started(trackId: string): void {
    for (const [id, player] of this.#players) {
      if (id !== trackId) player.pause();
    }
  }
}
