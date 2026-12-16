import test from 'node:test'
import assert from 'node:assert/strict'
import { deploymentConfig } from '../scripts/deploy.mjs'

const values = {
  CLOUDFLARE_ACCOUNT_ID: '1'.repeat(32),
  D1_DATABASE_ID: [8, 4, 4, 4, 12].map(n => '2'.repeat(n)).join('-'),
  CLOUDFLARE_API_TOKEN: 'test-only',
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'jeremydevv/OutreachMaxx',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'push'
}

test('Code deploys leave routes and secrets separate and use channel-specific bindings', () => {
  const prod = deploymentConfig('production', values)
  const dev = deploymentConfig('development', { ...values, GITHUB_REF: 'refs/heads/development' })
  for (const config of [prod, dev]) {
    assert.equal(config.workers_dev, false)
    assert.equal(config.preview_urls, false)
    assert.equal(config.routes, undefined)
    assert.equal(JSON.stringify(config).includes(values.CLOUDFLARE_API_TOKEN), false)
    assert.deepEqual(Object.keys(config.vars), ['APP_ENV'])
    assert.ok(config.name.endsWith(config.vars.APP_ENV))
    assert.ok(config.r2_buckets.every(b => b.bucket_name.endsWith(config.vars.APP_ENV)))
  }
  assert.deepEqual(prod.r2_buckets.map(b => b.binding), ['DOWNLOADS'])
  assert.deepEqual(dev.r2_buckets.map(b => b.binding), ['DOWNLOADS', 'FACULTY'])
})

test('Reject incomplete, fork, PR and cross-channel deployment requests', () => {
  for (const bad of [
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/development' },
    { GITHUB_REF: 'refs/tags/main' },
    { GITHUB_REPOSITORY: 'fork/OutreachMaxx' },
    { CLOUDFLARE_ACCOUNT_ID: undefined },
    { D1_DATABASE_ID: '' },
    { CLOUDFLARE_API_TOKEN: '' }
  ]) assert.throws(() => deploymentConfig('production', { ...values, ...bad }))
  assert.throws(() => deploymentConfig('development', values))
  assert.throws(() => deploymentConfig('other', values))
})
