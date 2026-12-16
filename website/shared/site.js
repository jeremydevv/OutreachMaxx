export const repo = 'https://github.com/jeremydevv/OutreachMaxx'
export const support = 'support@outreachmaxx.org'
export const origins = {
  development: 'https://dev.outreachmaxx.org',
  production: 'https://outreachmaxx.org'
}
export const platforms = {
  mac: { system: 'macOS', arch: 'Apple silicon' },
  macIntel: { system: 'macOS', arch: 'Intel' },
  windows: { system: 'Windows', arch: 'Intel / AMD · x64' },
  linux: { system: 'Linux', arch: 'Intel / AMD · x64' }
}
export const pages = {
  '/': [
    'OutreachMaxx — A desktop workspace for student outreach',
    'Find professors, internships and jobs. Review individual emails and organize replies by project in OutreachMaxx for desktop.'
  ],
  '/download': [
    'Downloads and releases',
    'Find OutreachMaxx desktop downloads, version history and checksums for Windows, macOS and Linux.'
  ],
  '/connections': [
    'Connections',
    'Choose local mode or an OutreachMaxx account. Learn how to connect Gmail, Outlook, ChatGPT and API providers from the desktop app.'
  ],
  '/project': [
    'Project',
    'Explore the OutreachMaxx desktop project, release channels and ways to contribute feedback.'
  ],
  '/privacy': [
    'Privacy policy',
    'How OutreachMaxx handles your profile, email, research, connected services and account information.'
  ],
  '/terms': ['Terms of service', 'Terms for the OutreachMaxx website and desktop app.'],
  '/account/sign-in': [
    'Sign in',
    'Sign in to OutreachMaxx with Google or use the desktop app locally.'
  ],
  '/account': ['Your account', 'Manage your OutreachMaxx browser session.'],
  '/desktop/authorize': [
    'Connect your desktop',
    'Review the code in your OutreachMaxx desktop app before connecting.'
  ],
  '/desktop/connect': ['Connect a service', 'Continue to your provider to review desktop access.'],
  '/404': ['Page not found', 'Find the OutreachMaxx home page, downloads and account settings.']
}
export const isAuth = (path) => /^\/(?:account|desktop)(?:\/|$)/.test(path)
export function pageFile(path, environment) {
  const file = path === '/' ? 'index' : path.slice(1)
  return (environment === 'development' ? '/_dev/' : '/') + file + '.html'
}
export const aliases = {
  '/index.html': '/',
  '/downloads': '/download',
  '/releases': '/download',
  '/login': '/account/sign-in',
  '/sign-in': '/account/sign-in',
  '/privacy.html': '/privacy',
  '/terms.html': '/terms'
}
export function routeFor(path) {
  const key = path.replace(/\/+$/, '') || '/'
  if (Object.hasOwn(aliases, key)) return aliases[key]
  return Object.hasOwn(pages, key) ? key : '/404'
}
