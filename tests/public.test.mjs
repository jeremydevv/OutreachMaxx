import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { inspect } from '../scripts/check-public.mjs'

test('Local development files are ignored and rejected even if force-added', () => {
  const local = [
    'docs/plan.md',
    'website/docs/index.md',
    'website/.dev.vars',
    '.env.production',
    'website/local.env',
    'desktop.env.production',
    '.netrc',
    '.profile',
    '.git-credentials',
    '.ssh/config',
    '.aws/credentials',
    '.gnupg/trustdb.gpg',
    'credentials/provider.json',
    'website/.credentials.json',
    'auth/credential.json',
    'account.auth.json',
    '.tokens.json',
    'service-account-production.json',
    'client-secret.json',
    'oauth-clients.backup.json',
    '.codex/config.toml',
    'private.local.json',
    'website/wrangler.deploy.123.local.jsonc',
    'oauth-clients.json',
    'client_secret_other.json',
    'profile-key.enc',
    'mail.sqlite-wal',
    'Models/writer.gguf',
    'Artifacts.local/model.safetensors',
    'build/distribution.p12',
    'out/renderer/index.html',
    'artifacts/session.har',
    'profiles/account.db',
    'user-data/message.eml',
    'ONBOARDING-HANDOFF.md'
  ]
  const result = execFileSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
    input: local.join('\0') + '\0',
    encoding: 'utf8'
  })
    .split('\0')
    .filter(Boolean)
  assert.deepEqual(result, local)
  for (const path of local) assert.ok(inspect(path, Buffer.from('text')), path)
})

test('Reject keys, deployment IDs, home directories and binary payloads without logging content', () => {
  for (const text of [
    '-----BEGIN ' + 'PRIVATE KEY-----',
    JSON.stringify({ database_id: '0'.repeat(36) }),
    '/' + 'Users' + '/owner/work',
    'C:' + '\\Users\\owner\\work',
    'a' + '\0' + 'z'
  ])
    assert.ok(inspect('src/test.ts', Buffer.from(text)))
  for (const name of ['src/main/oauth-config.ts', 'website/wrangler.jsonc', 'README.md']) {
    assert.equal(inspect(name, Buffer.from('text')), undefined)
  }
})
