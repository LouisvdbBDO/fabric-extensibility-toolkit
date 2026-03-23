/**
 * teamsNotify.ts
 * --------------
 * Utility to send minimal adaptive-card style notifications to a Teams
 * incoming webhook URL.
 */

import { Result } from "../types/result";

export interface TeamsCardPayload {
  title: string;
  status: "start" | "finish";
  summary: string;
  facts?: Array<{ name: string; value: string }>;
}

/**
 * Send a minimal adaptive card payload to Teams webhook.
 * No authentication is required for the incoming webhook endpoint.
 */
export async function sendAdaptiveCard(
  webhookUrl: string,
  payload: TeamsCardPayload
): Promise<Result<void>> {
  if (!webhookUrl) {
    return {
      ok: false,
      error: new Error("TEAMS_WEBHOOK_URL is not configured."),
    };
  }

  const cardBody = {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            {
              type: "TextBlock",
              text: payload.title,
              weight: "Bolder",
              size: "Medium",
            },
            {
              type: "TextBlock",
              text: payload.summary,
              wrap: true,
            },
            ...(payload.facts && payload.facts.length > 0
              ? [
                  {
                    type: "FactSet",
                    facts: payload.facts,
                  },
                ]
              : []),
          ],
        },
      },
    ],
  };

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(cardBody),
    });

    if (!response.ok) {
      const body = await response.text();
      return {
        ok: false,
        error: new Error(`Teams webhook returned ${response.status}: ${body}`),
      };
    }

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}
