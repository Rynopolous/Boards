import { q } from "../../lib/db.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { housekeepAndNotify, squareLabel } from "../../lib/orders.mjs";
import { REMIND_AFTER_HOURS, displayName, siteUrl } from "../../lib/util.mjs";

// Every hour: release expired holds, and tell the admins about holds that are
// halfway to expiring so they can text a reminder.
export default async (req, context) => {
  await housekeepAndNotify(context);
  const due = await q(
    `UPDATE orders SET reminded_at = NOW()
      WHERE status = 'pending' AND reminded_at IS NULL AND created_at < NOW() - make_interval(hours => $1)
      RETURNING *`,
    [REMIND_AFTER_HOURS]
  );
  if (due.length) {
    await notifyAdmins(
      `${due.length} unpaid hold${due.length > 1 ? "s" : ""} need a reminder`,
      due.map((o) => `${displayName(o.first_name, o.last_name)}: Board ${o.board_id} ${o.squares.map(squareLabel).join(", ")}, ${o.method}`).join("\n") +
        `\nTap to open the admin page and text them.`,
      { url: `${siteUrl(context)}/admin.html`, tags: "bell" }
    );
  }
};

export const config = { schedule: "0 * * * *" }; // top of every hour, UTC
