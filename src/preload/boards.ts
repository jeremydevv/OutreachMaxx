// Shared public company board names. The renderer never builds request URLs.
export type BoardSource = 'ashby' | 'greenhouse' | 'lever'
export const boards: Record<string, string> = {
  Figma: 'figma',
  Cloudflare: 'cloudflare',
  Datadog: 'datadog',
  Duolingo: 'duolingo',
  Stripe: 'stripe',
  Airbnb: 'airbnb',
  Discord: 'discord',
  Dropbox: 'dropbox'
}
export const ashby: Record<string, string> = {
  Notion: 'notion',
  Ramp: 'ramp',
  Linear: 'Linear',
  Replit: 'replit',
  Vanta: 'vanta',
  Sentry: 'sentry',
  PostHog: 'posthog'
}

export const lever: Record<string, string> = { Palantir: 'palantir', Zoox: 'zoox' }
export const companies = Object.keys({ ...boards, ...ashby, ...lever }).sort()
export const jobSources = [
  'All job boards',
  'Company websites',
  'Greenhouse',
  'Ashby',
  'Lever',
  'State agencies'
]
