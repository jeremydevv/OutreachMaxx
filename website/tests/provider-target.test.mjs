import test from 'node:test'
import assert from 'node:assert/strict'
import { providerTarget } from '../src/provider-target.js'
import { handoff } from './fixtures/providers.mjs'

test('each desktop PKCE authorization stays on its registered provider and returns to its exact loopback path', () => {
  for (const [id, name] of [
    ['gmail', 'Gmail'],
    ['outlook', 'Outlook'],
    ['openrouter', 'OpenRouter'],
    ['chatgpt', 'ChatGPT']
  ]) {
    for (const saved of [false, true]) {
      const request = handoff(id, { saved })
      const target = providerTarget(request)
      assert.equal(target?.name, name)
      assert.equal(target.url, request.get('authorization'))
      assert.equal(target.provider, id)
    }
  }
})

function change(provider, edit) {
  const params = handoff(provider)
  const url = new URL(params.get('authorization'))
  edit(url, url.searchParams)
  params.set('authorization', url.href)
  return params
}
test('untrusted hosts, credentials, extra paths, off-device and mismatched callbacks are refused', () => {
  for (const host of [
    'http://accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com.evil.test/o/oauth2/v2/auth',
    'https://' + 'user:password@accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com:8443/o/oauth2/v2/auth',
    'https://accounts.google.com/other'
  ]) {
    const params = handoff()
    params.set('authorization', host + '?' + new URL(params.get('authorization')).searchParams)
    assert.equal(providerTarget(params), null)
  }
  for (const callback of [
    'https://evil.test/callback',
    'http://127.0.0.1.evil.test:54321/callback',
    'http://127.0.0.1:54321/callback?forward=evil',
    'http://user@localhost:54321/',
    'http://127.0.0.1:54321/auth/callback',
    'http://127.0.0.1:80/callback',
    'http://localhost:54321/callback',
    'http://127.0.0.1:54321/callback#',
    'http://127.0.0.1:54321/other/../callback',
    'http://[::1]:54321/callback'
  ])
    assert.equal(providerTarget(change('gmail', (_, q) => q.set('redirect_uri', callback))), null)
})
test('OpenRouter accepts only desktop key creation on a one-use localhost path', () => {
  for (const bad of [
    'https://example.test',
    'http://localhost:5234/callback/',
    'http://127.0.0.1:5234/callback/' + 'P'.repeat(43),
    'http://localhost:5234/callback/' + 'P'.repeat(43) + '?next=https://example.test'
  ]) {
    assert.equal(providerTarget(change('openrouter', (_, q) => q.set('callback_url', bad))), null)
  }
  assert.equal(providerTarget(change('openrouter', (_, q) => q.set('key_label', 'Other'))), null)
})
test('handoffs reject duplicates, hints, altered scopes, missing PKCE and unrecognized inputs', () => {
  for (const id of ['gmail', 'outlook', 'chatgpt', 'openrouter']) {
    const params = handoff(id)
    for (const key of new URL(params.get('authorization')).searchParams.keys()) {
      assert.equal(
        providerTarget(change(id, (_, q) => q.delete(key))),
        null,
        'missing ' + id + ' ' + key
      )
      assert.equal(
        providerTarget(change(id, (_, q) => q.append(key, q.get(key)))),
        null,
        'duplicate ' + id + ' ' + key
      )
    }
    for (const [k, v] of Object.entries({
      scope: 'openid',
      response_type: 'token',
      code_challenge: 'x',
      code_challenge_method: 'plain',
      state: 'short',
      login_hint: 'address@example.test',
      id_token_hint: 'invalid',
      redirect: 'https://example.test'
    }))
      assert.equal(providerTarget(change(id, (_, q) => q.set(k, v))), null, id + ' ' + k)
    assert.equal(
      providerTarget(
        change(id, (url) => {
          url.hash = 'forward'
        })
      ),
      null
    )
    params.append('provider', id)
    assert.equal(providerTarget(params), null)
  }
  for (const v of [
    new URLSearchParams(),
    new URLSearchParams({ provider: '__proto__', authorization: 'x' }),
    null
  ])
    assert.equal(providerTarget(v), null)
})
