// Run after a build using npm run test:browser. Everything is local, including
// identity verification. No app profile, browser profile or provider is used.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import axe from 'axe-core'
import { launch, browserFixture } from './fixtures/browser.mjs'
import { handoff } from './fixtures/providers.mjs'
import { digest, random } from '../worker/auth.js'
import { origins, repo } from '../shared/site.js'

const browser = await launch()
const issues = []
async function check(environment, phone) {
  const fixture = await browserFixture(browser, environment, phone)
  const { page, origin, go, worker, errors, options } = fixture
  const name = environment + '-' + (phone ? 'phone' : 'desktop')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const title = (name) => page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
  const open = async (name) => {
    await button(name).focus()
    await button(name).click()
    await page.getByRole('dialog').waitFor()
    assert.ok(
      await page.evaluate(() => document.activeElement === document.querySelector('dialog h2'))
    )
  }
  const dismiss = async () => {
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  async function inspect(label, fullPage = false) {
    const id = name + '-' + label
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() => {
      const elements = [
        document.documentElement,
        ...document.querySelectorAll('dialog[open],.sheet,.auth-card,.release-panel')
      ]
      return elements
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className || el.tagName)
    })
    if (overflow.length) issues.push({ id, overflow })
    if (process.env.SCREEN_DIR)
      await page.screenshot({
        path: resolve(process.env.SCREEN_DIR, id + '.png'),
        fullPage,
        caret: "initial"
      })
    if (process.env.SKIP_AXE) return
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe.source)
    const violations = await page.evaluate(async () => {
      const { violations } = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations'],
        reporter: 'v2'
      })
      return violations.map((v) => [
        v.id,
        v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary])
      ])
    })
    if (violations.length) issues.push({ id, violations })
  }
  async function pair() {
    const verifier = random()
    const { id, code, secret } = await (
      await worker.post('desktop/start', { challenge: await digest(verifier) })
    ).json()
    assert.ok(id && code && secret)
    await go('/desktop/authorize#request=' + id)
    assert.equal(page.url(), origin + '/desktop/authorize')
    return {
      code,
      id,
      cancel: () => worker.post('desktop/cancel', { id, secret, verifier }),
      poll: async () => (await worker.post('desktop/poll', { id, verifier, secret })).json()
    }
  }
  const google = async (result = 'approval') => {
    await page.locator('.google-button').click()
    const response = page.getByText('Test ' + result)
    await response.waitFor()
    assert.equal(new URL(page.url()).origin, 'https://accounts.google.com')
    await response.click()
    await page.waitForURL((url) => url.origin === origin && !url.pathname.includes('callback'))
    await page.waitForFunction(() => !document.querySelector('.spinner'))
  }
  try {
    await go('/')
    assert.equal(await page.locator('html').getAttribute('data-environment'), environment)
    for (const image of await page.locator('.workflow article img').all()) {
      await image.scrollIntoViewIfNeeded()
      await image.evaluate(el => el.decode())
    }
    await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
    await inspect('home', true)
    if (phone) {
      await button('Open menu').click()
      assert.ok(await page.locator('#nav').isVisible())
      await inspect('menu')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('#nav').isVisible(), false)
    }
    const photo = page.locator('.product-shot img')
    assert.equal(await page.locator('figcaption').count(), 0)
    assert.equal(await page.locator('.workflow article a.photo img').count(), 4)
    assert.equal(await photo.getAttribute('src'), '/app/workspace.webp')
    await photo.scrollIntoViewIfNeeded()
    await button('Play animation').click()
    await page.locator('.product-shot img[src$=".gif"]').evaluate(el=>el.decode())
    await button('Stop animation').click()
    await page.locator('.product-shot img[src$=".webp"]').evaluate(el=>el.decode())
    assert.equal(await page.locator('footer a[href*="dev."]').count(),0)
    assert.ok(await page.locator('footer a[href="'+repo+'"]').count())
    assert.ok(await photo.evaluate((el) => el.complete && el.naturalWidth > 1000))
    for (const link of await page.locator('.product-shot a,.workflow article a').all()) {
      const name = await link.getAttribute('href')
      assert.match(name, /^\/app\/[a-z]+\.webp$/)
      assert.equal(await link.getAttribute('target'), '_blank')
      assert.ok(
        await page.evaluate(async (href) => {
          const img = new Image()
          img.src = href
          await img.decode()
          return img.naturalWidth >= 1200
        }, name)
      )
      await link.click()
      const viewer = page.getByRole('dialog')
      await viewer.waitFor()
      assert.equal(await viewer.locator('img').getAttribute('src'), name)
      await button('Zoom in').click()
      await page.locator('.image-view.enlarged').waitFor()
      await button('Fit to window').click()
      assert.equal(await viewer.locator('a').getAttribute('href'), name)
      if (name === '/app/search.webp') await inspect('screenshot')
      await dismiss()
      assert.ok(await link.evaluate((el) => el === document.activeElement))
    }
    await go('/#how-it-works')
    assert.equal(new URL(page.url()).hash, '#how-it-works')
    await page.evaluate(() => {
      location.hash = 'download'
    })
    await page.waitForURL(origin + '/download')
    await page.locator('.release-panel .spinner').waitFor({ state: 'detached' })
    const dev = environment === 'development'
    if (!dev) assert.equal(await page.locator('a[href*="dev.outreachmaxx"]').count(),0)
    assert.equal(await page.locator('.release-panel').getAttribute('aria-label'), dev ? 'Prereleases' : 'Desktop downloads')
    await inspect('releases', true)
    {
      await page.getByRole('heading', { name: 'Prerelease', exact: true }).waitFor()
      const files = page.locator('.releases li')
      assert.equal(await files.count(), 3)
      for (const item of await files.all()) {
        const url = await item.locator('a.primary').getAttribute('href')
        assert.match(
          url,
          /^https:\/\/github\.com\/jeremydevv\/OutreachMaxx\/releases\/download\//
        )
        await item.locator('button').click()
        await page.getByRole('dialog').waitFor()
        assert.equal(await page.locator('dialog a.primary').getAttribute('href'), url)
        assert.match(await page.locator('dialog code').textContent(), /^[0-9a-f]{64}$/)
        if (url.includes('arm64')) {
          await inspect('file')
          await page.evaluate(() =>
            Object.defineProperty(navigator, 'clipboard', {
              configurable: true,
              value: { writeText: (value) => (window.copied = value) }
            })
          )
          await button('Copy SHA-256 checksum').click()
          await page.getByText('Copied').waitFor()
          assert.ok(
            await page.evaluate(
              () => window.copied === document.querySelector('dialog code').textContent
            )
          )
        }
        await dismiss()
      }
    }
    await page.getByText(/verified publisher signatures/).waitFor()
    options.offlineCatalog = true
    await go('/download')
    await page.getByRole('alert').waitFor()
    options.offlineCatalog = false
    await button('Try again').click()
    await page.locator('.releases,.empty-icon').waitFor()
    await go('/connections')
    await inspect('connections', true)
    await open('How to continue locally')
    await inspect('local')
    await dismiss()
    assert.ok(
      await button('How to continue locally').evaluate((el) => document.activeElement === el)
    )
    for (const row of await page.locator('.connection-row').all()) {
      const label = await row.locator('strong').textContent()
      await row.click()
      await page.getByRole('dialog', { name: label }).waitFor()
      await inspect('guide-' + label.split(' ')[0].toLowerCase())
      await dismiss()
    }
    await go('/project#github')
    assert.equal(new URL(page.url()).hash, '#github')
    await inspect('project', true)
    assert.equal(await page.locator('.repo-panel a.button').getAttribute('href'),repo)
    assert.doesNotMatch(await page.locator('.repo-panel').innerText(),/private|request access/i)
    await open('Send feedback')
    await inspect('feedback')
    await dismiss()
    for (const policy of ['privacy', 'terms']) {
      await go('/' + policy + '#section-2')
      assert.equal(new URL(page.url()).hash, '#section-2')
      assert.ok(await page.locator('#section-2').isVisible())
      await inspect(policy)
    }
    assert.equal((await go('/unknown-page')).status(), 404)
    await inspect('404')
    console.log(name + ' · product, releases, guides, feedback, policies, navigation')
    await go('/account')
    await title('Sign in to OutreachMaxx')
    assert.equal(page.url(), origin + '/account/sign-in')
    await inspect('signin')
    await open('Use the app locally')
    await inspect('signin-local')
    await dismiss()
    await google('cancellation')
    await page.getByRole('alert').waitFor()
    assert.equal(page.url(), origin + '/account/sign-in')
    await inspect('cancelled-signin')
    const withdrawn = await pair()
    await title('Sign in to pair your app')
    assert.equal((await withdrawn.cancel()).status, 200)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await title('Start again from the app')
    assert.equal(await page.evaluate(() => sessionStorage.length), 0)
    const first = await pair()
    await title('Sign in to pair your app')
    await inspect('pair-signin')
    await google()
    await title('Connect this device?')
    assert.equal(page.url(), origin + '/desktop/authorize')
    assert.equal(
      await page.locator('.auth-code strong').textContent(),
      first.code.slice(0, 4) + '–' + first.code.slice(4)
    )
    assert.equal((await first.poll()).status, 'pending')
    await inspect('pair')
    await button('Connect this device').click()
    await title('Desktop approved')
    assert.equal((await first.poll()).status, 'connected')
    assert.equal(await page.evaluate(() => sessionStorage.length), 0)
    await inspect('approved')
    await go('/desktop/authorize#request=' + first.id)
    await title('Start again from the app')
    await inspect('expired')
    const second = await pair()
    await button('Cancel request').click()
    await title('Connection cancelled')
    assert.equal((await second.poll()).status, 'denied')
    await inspect('denied')
    await go('/')
    await page.locator('.header-actions a[href="/account"]').waitFor()
    await go('/account/sign-in')
    await title('Your account')
    assert.equal(page.url(), origin + '/account')
    await inspect('account')
    await button('Sign out of this browser').click()
    await title('You’re signed out')
    assert.equal(page.url(), origin + '/account/sign-in')
    await inspect('signedout')
    options.failedSession = true
    await go('/account/sign-in')
    await title('Can’t reach sign-in')
    await inspect('unavailable')
    options.failedSession = false
    await button('Try again').click()
    await title('Sign in to OutreachMaxx')
    for (const id of ['gmail', 'outlook', 'chatgpt', 'openrouter']) {
      const params = handoff(id)
      await go('/desktop/connect#' + params)
      assert.equal(page.url(), origin + '/desktop/connect')
      assert.equal(
        await page.locator('.auth-card a.primary').getAttribute('href'),
        params.get('authorization')
      )
      assert.equal(await page.evaluate(() => sessionStorage.length + localStorage.length), 0)
      await inspect(id)
      await button('Don’t continue').click()
      await title('Connection cancelled')
      assert.equal(await page.locator('.auth-card a.primary').count(), 0)
    }
    await go('/desktop/connect#provider=outlook&authorization=invalid')
    await title('Start again from the app')
    assert.deepEqual(errors, [])
    console.log(name + ' · identity, device pairing, cancellation, replay, logout, providers')
  } finally {
    if (errors.length) console.error(name + ' errors', errors)
    await fixture.close()
  }
}
async function staticPages() {
  const fixture = await browserFixture(browser, 'production', true, false)
  const { go, page, errors } = fixture
  try {
    for (const [path, selector] of [
      ['/', '#nav a'],
      ['/connections', 'details summary'],
      ['/download', '.release-panel noscript a'],
      ['/project', '#feedback noscript a'],
      ['/account/sign-in', '.auth-card noscript p'],
      ['/privacy', '#section-2'],
      ['/terms', '#section-2']
    ]) {
      await go(path)
      assert.ok(
        await page.locator(selector).first().isVisible(),
        path + ' should remain usable with scripting disabled'
      )
      assert.equal(
        await page
          .locator('.spinner:visible,button[aria-haspopup="dialog"]:visible,.menu-toggle:visible')
          .count(),
        0,
        path + ' should not display inert controls'
      )
    }
    assert.deepEqual(errors, [])
    console.log('Static navigation, policies and service guides without JavaScript')
  } finally {
    await fixture.close()
  }
}
try {
  await staticPages()
  await check('development', false)
  await check('production', true)
  if (issues.length) {
    console.log(JSON.stringify(issues))
    throw Error('Layout or accessibility checks failed in ' + issues.length + ' states')
  }
  console.log('Website browser checks passed')
} finally {
  await browser.close()
}
