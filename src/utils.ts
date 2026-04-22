import { QueueRoom } from "./api";
import { TokenSnapshot } from "./session";

export function formatQueueStatus(rooms: QueueRoom[]): string {
  const lines = rooms.map((r) => {
    const priority = r.isPriority ? " ⚡" : "";
    return `🏥 <b>Room ${r.roomNumber}</b>${priority} → Token <b>${r.currentToken}</b>`;
  });
  return `<b>HMH Queue Status</b>\n\n${lines.join("\n")}\n\n<i>Updated just now</i>`;
}

/**
 * Estimates wait time using a rolling average of tokens-per-minute
 * based on observed token history snapshots.
 */
export function estimateWaitTime(
  history: TokenSnapshot[],
  tokensLeft: number
): string | null {
  if (history.length < 2) return null;

  // Calculate tokens processed and time elapsed across the whole history window
  const oldest = history[0];
  const newest = history[history.length - 1];

  const tokensProcessed = newest.token - oldest.token;
  const elapsedMs = newest.time - oldest.time;

  if (tokensProcessed <= 0 || elapsedMs <= 0) return null;

  const msPerToken = elapsedMs / tokensProcessed;
  const estimatedMs = msPerToken * tokensLeft;

  return formatDuration(estimatedMs);
}

function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);

  if (totalMinutes < 1) return "less than a minute";
  if (totalMinutes < 60) return `~${totalMinutes} min`;

  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `~${hours}h ${mins}min` : `~${hours}h`;
}
