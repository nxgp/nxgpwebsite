import 'server-only'

/**
 * Where team alerts go. Only a console and an in-memory stub exist, so alerts
 * are console-only: the real Slack and email senders are not built yet. When they
 * are, implement `AlertSink` and pass it to `createAiRuntime`.
 *
 * A real Slack sink must NOT live in this scanned source: guardrails.test.ts
 * bans `fetch` and Slack imports here, so that nothing in the AI layer can send
 * anything outward by accident. Put it in the app layer, or in a separate file or
 * package with an explicit allowlist in that test.
 */

export interface Alert {
  kind: 'budget_exceeded'
  /** The feature that hit its cap. */
  feature: string
  /** The budget period, for example `2026-12-06` for a UTC day. */
  period: string
  usedTokens: number
  capTokens: number
  at: string
}

export interface AlertSink {
  send(alert: Alert): Promise<void>
}

export interface AlertConfig {
  /** Email recipients (the team). Empty until configured. */
  emailRecipients: string[]
  /** Slack incoming-webhook URL. A secret: never logged. Null until configured. */
  slackWebhookUrl: string | null
}

/**
 * Reads recipients from `AI_ALERT_EMAIL_RECIPIENTS` (comma separated) and
 * `AI_ALERT_SLACK_WEBHOOK_URL`. Blank means unset. Nothing is hardcoded.
 */
export function loadAlertConfig(
  env: Record<string, string | undefined> = process.env,
): AlertConfig {
  const emails = (env.AI_ALERT_EMAIL_RECIPIENTS ?? '')
    .split(',')
    .map((email) => email.trim())
    .filter(Boolean)
  const webhook = env.AI_ALERT_SLACK_WEBHOOK_URL?.trim()
  if (webhook) {
    try {
      new URL(webhook)
    } catch {
      throw new Error('AI_ALERT_SLACK_WEBHOOK_URL is not a valid URL.')
    }
  }
  return { emailRecipients: emails, slackWebhookUrl: webhook || null }
}

/**
 * Stand-in for Slack and email: prints the alert. It says which channels are
 * configured but never prints the webhook URL.
 */
export function createConsoleAlertSink(config: AlertConfig): AlertSink {
  return {
    async send(alert) {
      console.error('[nxgp/ai alert]', {
        ...alert,
        wouldEmail: `${config.emailRecipients.length} email recipients`,
        wouldPostToSlack: config.slackWebhookUrl !== null,
      })
    },
  }
}

export interface InMemoryAlertSink extends AlertSink {
  readonly alerts: readonly Alert[]
}

/** For tests. */
export function createInMemoryAlertSink(): InMemoryAlertSink {
  const alerts: Alert[] = []
  return {
    alerts,
    async send(alert) {
      alerts.push(alert)
    },
  }
}
