import { env } from "./util.mjs";

/**
 * Push a notification to every admin phone subscribed in the ntfy app.
 * NTFY_TOPICS is a comma-separated list of private topic names.
 * Never throws: a failed notification must not fail a sale.
 */
export async function notifyAdmins(title, message, { url, tags = "football" } = {}) {
  const topics = env("NTFY_TOPICS").split(",").map((s) => s.trim()).filter(Boolean);
  const server = env("NTFY_SERVER") || "https://ntfy.sh";
  if (!topics.length) {
    console.log(`[notify] ${title}: ${message}`);
    return;
  }
  const headers = { Title: ascii(title), Tags: tags };
  if (url) headers.Click = url;
  await Promise.allSettled(
    topics.map((t) =>
      fetch(`${server}/${encodeURIComponent(t)}`, { method: "POST", body: message, headers }).then((r) => {
        if (!r.ok) console.error(`[notify] ${t}: HTTP ${r.status}`);
      })
    )
  );
}

// HTTP header values must be plain ASCII.
const ascii = (s) => String(s).replace(/[^\x20-\x7e]/g, "");
