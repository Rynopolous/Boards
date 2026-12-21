/**
 * Venmo → Squares payment checker (Google Apps Script)
 *
 * Runs inside the Gmail account that receives your Venmo "paid you" emails.
 * Every 5 minutes it sends new ones to the squares site, which marks the
 * matching order paid. Nothing else in your inbox is read or sent anywhere.
 *
 * Setup (once per admin, about 5 minutes):
 *  1. Go to https://script.google.com while signed in to that Gmail, New project.
 *  2. Paste this whole file in, replacing what's there. Save.
 *  3. Project Settings (gear) > Script properties > add:
 *       SITE    = https://your-site.netlify.app
 *       ADMIN   = ryan            (or brock)
 *       SECRET  = the VENMO_WEBHOOK_SECRET_RYAN (or _BROCK) value from Netlify
 *  4. Back in the editor, pick "install" in the function menu and click Run.
 *     Approve the Gmail and "external requests" permissions Google asks for.
 *  5. Optional: pick "testConnection" and Run. The admin page's Venmo tab
 *     should NOT change (it's a fake, unmatched test), but the log should say OK.
 */

const QUERY = 'from:venmo.com subject:"paid you" newer_than:7d -label:squares-sent';

function checkVenmo() {
  const props = PropertiesService.getScriptProperties();
  const site = (props.getProperty("SITE") || "").replace(/\/$/, "");
  const admin = props.getProperty("ADMIN");
  const secret = props.getProperty("SECRET");
  if (!site || !admin || !secret) throw new Error("Set SITE, ADMIN and SECRET in Script properties.");

  const label = GmailApp.getUserLabelByName("squares-sent") || GmailApp.createLabel("squares-sent");
  const threads = GmailApp.search(QUERY, 0, 50);
  for (const thread of threads) {
    let ok = true;
    for (const msg of thread.getMessages()) {
      if (!/paid you/i.test(msg.getSubject())) continue;
      const res = UrlFetchApp.fetch(site + "/api/venmo-email", {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + secret },
        payload: JSON.stringify({
          admin: admin,
          messageId: msg.getId(),
          subject: msg.getSubject(),
          body: msg.getPlainBody().slice(0, 4000),
          receivedAt: msg.getDate().toISOString(),
        }),
        muteHttpExceptions: true,
      });
      if (res.getResponseCode() >= 300) {
        ok = false;
        console.error("Site said " + res.getResponseCode() + ": " + res.getContentText());
      }
    }
    if (ok) thread.addLabel(label);
  }
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("checkVenmo").timeBased().everyMinutes(5).create();
  checkVenmo();
  console.log("Installed: checking Venmo emails every 5 minutes.");
}

function testConnection() {
  const props = PropertiesService.getScriptProperties();
  const res = UrlFetchApp.fetch(props.getProperty("SITE").replace(/\/$/, "") + "/api/venmo-email", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + props.getProperty("SECRET") },
    payload: JSON.stringify({ admin: props.getProperty("ADMIN"), messageId: "test-" + Date.now(), subject: "Test only", body: "" }),
    muteHttpExceptions: true,
  });
  console.log(res.getResponseCode() === 200 ? "OK: the site accepted the connection." : "Problem: " + res.getResponseCode() + " " + res.getContentText());
}
