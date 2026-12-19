import { join, resolve } from 'node:path'
const root = resolve('.')
export const providers = [
  {
    name: 'isolated-services',
    setup(b) {
      b.onResolve({ filter: /icon\.png\?asset$/ }, () => ({
        path: 'asset',
        namespace: 'synthetic'
      }))
      b.onResolve(
        { filter: /^\.\/(secure-storage|mail-adapters|desk-ai|email-service|directory-device)$/ },
        ({ path }) => ({
          path: join(
            root,
            'tests/fixtures/',
            ({ './email-service': 'spaces-oauth', './mail-adapters': 'desk-mail' }[path] ||
              path.slice(2)) + '.ts'
          )
        })
      )
      b.onResolve({ filter: /^\.\/reach$/ }, () => ({ path: 'reach', namespace: 'synthetic' }))
      b.onResolve({ filter: /^node:https$/ }, (args) =>
        args.importer.endsWith('spaces-profile.ts')
          ? { path: 'public', namespace: 'synthetic' }
          : undefined
      )
      b.onLoad({ filter: /.*/, namespace: 'synthetic' }, ({ path }) => {
        if (path === 'asset')
          return {
            contents: 'export default ' + JSON.stringify(join(root, 'resources/icon.png'))
          }
        if (path === 'public')
          return {
            contents: [
              'import {EventEmitter} from "node:events"; import {Readable} from "node:stream";',
              'export function request(url,settings,done){const req=new EventEmitter(); req.end=()=>{',
              'const photo=url.pathname.endsWith(".png"); const html="<html><body><article><h1>Ari Widget</h1> <p>Professor, Fixture University</p> <a href=mailto:ari@fixture.edu>ari@fixture.edu</a><a href=https://linkedin.com/in/ari-widget>Profile</a><p>2018–2022 Researcher at Test Labs</p><img alt=\\"Ari Widget\\" src=/ari.png></article></body></html>";',
              'const r=Readable.from([photo?require("node:fs").readFileSync(' +
                JSON.stringify(join(root, 'resources/icon.png')) +
                '):Buffer.from(html)]); r.headers={"content-type":photo?"image/png":"text/html"};r.statusCode=200;done(r)}; return req}'
            ].join('\n')
          }
        return {
          resolveDir: root,
          contents: [
            'import {runner,verifyFacultyProfile,helperDirectory} from "./tests/fixtures/reach.ts";',
            'export {verifyFacultyProfile,helperDirectory};',
            'export const runReach=runner({facultyPages:' +
              JSON.stringify([
                {
                  name: 'Ari Widget',
                  institution: 'Fixture University',
                  url: 'https://fixture.edu/people/ari',
                  emails: ['ari@fixture.edu'],
                  researchExcerpt: 'Public field work on river sampling in local watersheds.'
                },
                {
                  name: 'Bea Test',
                  institution: 'Fixture University',
                  url: 'https://fixture.edu/people/bea',
                  emails: ['bea@fixture.edu'],
                  researchExcerpt: 'Studies recognition and recall in memory tasks.'
                }
              ]) +
              '})'
          ].join('\n')
        }
      })
    }
  }
]
