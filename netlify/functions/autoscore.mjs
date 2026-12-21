import { syncAll } from "../../lib/autoscore.mjs";

// Every 5 minutes: pull scores from the free ESPN feed for games that are on,
// and update each linked board's score log, payouts and winners.
export default async (req, context) => {
  await syncAll(context);
};

export const config = { schedule: "*/5 * * * *" };
