import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
const branches = { production: 'main', development: 'development' }

// IDs belong to the corresponding deployment environment. Hostnames, existing
// routes and Worker secrets are managed independently of a code deployment.
export function deploymentConfig(environment, values) {
  if (!Object.hasOwn(branches, environment)) throw Error('Select production or development.')
  if (values.GITHUB_ACTIONS === 'true') {
    if (values.GITHUB_REPOSITORY !== 'jeremydevv/OutreachMaxx' ||
        values.GITHUB_REF !== 'refs/heads/' + branches[environment] ||
        !['push', 'workflow_dispatch'].includes(values.GITHUB_EVENT_NAME))
      throw Error('The workflow cannot deploy from this ref.')
    if (!values.CLOUDFLARE_API_TOKEN) throw Error('Missing deployment token.')
  }
  if (!/^[a-f0-9]{32}$/i.test(values.CLOUDFLARE_ACCOUNT_ID ?? '') ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(values.D1_DATABASE_ID ?? ''))
    throw Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in the deployment environment.')
  const target = environment === 'production' ? base : base.env.development
  return {
    name: 'outreachmaxx-' + environment,
    account_id: values.CLOUDFLARE_ACCOUNT_ID,
    main: base.main,
    compatibility_date: base.compatibility_date,
    workers_dev: false,
    preview_urls: false,
    assets: target.assets,
    vars: { APP_ENV: environment },
    d1_databases: [{ binding: 'AUTH_DB', database_id: values.D1_DATABASE_ID }],
    r2_buckets: target.r2_buckets.map(({ binding }) => ({
      binding,
      bucket_name: 'outreachmaxx-' + binding.toLowerCase() + '-' + environment
    }))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [environment, option, ...rest] = process.argv.slice(2)
  if ((option && option !== '--dry-run') || rest.length) throw Error('Unexpected deployment flags.')
  const config = deploymentConfig(environment, process.env)
  const file = 'wrangler.deploy.' + process.pid + '.local.jsonc'
  writeFileSync(file, JSON.stringify(config), { mode: 0o600, flag: 'wx' })
  try {
    const args = [
      resolve('node_modules/wrangler/bin/wrangler.js'), 'deploy', '--config', file, '--keep-vars'
    ]
    if (option) args.push(option)
    const result = spawnSync(process.execPath, args, {
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      stdio: 'inherit'
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    unlinkSync(file)
  }
}
