export type SlackAlertTransport = "connector" | "bot";

/** Keep the working connector until the separate bot has been verified and enabled. */
export function slackAlertTransport(): SlackAlertTransport {
  const transport = process.env.SLACK_ALERT_TRANSPORT ?? "connector";
  if (transport !== "connector" && transport !== "bot") {
    throw new Error("SLACK_ALERT_TRANSPORT must be connector or bot");
  }
  return transport;
}

export function validateSlackBotConfiguration(): void {
  if (!process.env.SLACK_BOT_TOKEN?.startsWith("xoxb-")) {
    throw new Error("SLACK_BOT_TOKEN must be configured with a Slack bot token");
  }
}

/** The user's own bot app is separate from Replit's personal-account connector. */
export async function postSlackBotMessage(message: Record<string, unknown>): Promise<Response> {
  validateSlackBotConfiguration();
  return fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(9_000),
  });
}