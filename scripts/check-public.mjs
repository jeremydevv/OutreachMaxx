/* eslint-disable @typescript-eslint/explicit-function-return-type -- Standalone repository check. */
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const restrictedPaths = [
  /(^|\/)(docs|notes|design|\.git|\.runtime|\.codex|\.claude|\.agents|\.ssh|\.aws|\.gnupg|\.?credentials|node_modules|artifacts|dist|out|profiles?|user-data|coverage|\.wrangler|secrets|target)(\/|$)/i,
  /(^|\/)([^/]*\.env(?:[.].*|rc.*)?|\.profile|\.npmrc|\.dev\.vars.*|\.netrc|\.git-credentials|(?:[^/.]+\.)?auth\.json|\.?credentials?.*\.json|\.token|\.?tokens\.json|(?:[^/]+[-_])?service-account.*\.json|client[_-]secret.*\.json|oauth-clients.*\.json|id_(rsa|ecdsa|ed25519).*|wrangler\..+\.jsonc|agents\.md|[^/]*handoff[^/]*\.md)$/i,
  /\.(local|private)(\.|$)/i,
  /\.(sqlite[0-9]*|db[0-9]*)(?:-.*)?$|\.(pem|pfx|p8|p12|key|jks|kdbx|enc|keychain-db|mobileprovision|mobileconfig|har|log|trace|dump|eml|msg|mbox|safetensors|gguf|onnx|ckpt|pth|pt|mlmodel|dmg|exe|zip|tgz|tar|tar\.gz|asar|appimage|msi|pkg|bin|dll|dylib|node|so|mov|mp4|webm)$/i
]
const checks = [
  [
    'local path',
    /(?:^|[\s"'(=])(?:\/(?:Users|home)\/[^/\s]+\/|[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+[\\/]+)/
  ],
  [
    'private machine',
    /(?:\.ts\.net\b|\.tailnet\.|\.internal:\d+|https?:\/\/(?:192\.168\.|10\.\d+\.|172\.(?:1[6-9]|2\d|3[01])\.))/i
  ],
  ['private key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  [
    'embedded credential',
    /(?:github_pat_[\w]{30,}|gh[pousr]_[\w]{32,}|AIza[\w-]{35}|GOCSPX-[\w-]{16,}|AKIA[A-Z0-9]{16}|sk-(?:proj-|ant-)?[\w-]{24,}|(?:https?|ssh):\/\/[^\s/:@]+:[^/\s@]+@)/
  ],
  ['deployment ID', /["'](?:account_id|database_id|zone_id)["']\s*:\s*["'][a-f\d-]{32,}["']/i],
  [
    'personal email or registered client',
    /\b[\w.+-]+@(?:gmail|icloud|outlook|hotmail|yahoo|protonmail)\.com\b|\b\d{6,}-[a-z\d]+\.apps\.googleusercontent\.com\b/i
  ]
]
const binaryMedia = /\.(png|ico|icns|webp|gif|woff2)$/i

export function inspect(name, data) {
  if (restrictedPaths.some((pattern) => pattern.test(name))) return 'local or generated file'
  if (data.length > 5 * 1024 * 1024) return 'oversized file'
  if (binaryMedia.test(name)) return
  if (data.includes(0)) return 'unexpected binary'
  const body = data.toString('utf8')
  for (const [description, pattern] of checks) {
    if (pattern.test(body)) return description
  }
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ignored = new Set(git('ls-files', '-ci', '-z', '--exclude-standard'))
  const names = git('ls-files', '-co', '-z', '--exclude-standard')
  const failed = []
  for (const name of names) {
    const file = lstatSync(name, { throwIfNoEntry: false })
    const reason = ignored.has(name)
      ? 'ignored but tracked'
      : !file?.isFile()
        ? 'non-file entry'
        : inspect(name, readFileSync(name))
    if (reason) failed.push([name, reason])
  }
  if (failed.length) {
    for (const [name, reason] of failed)
      console.error('Check %s (%s)', JSON.stringify(name), reason)
    process.exitCode = 1
  } else console.log('Checked %d repository files.', names.length)
}
