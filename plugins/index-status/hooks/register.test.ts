import { expect, test } from 'claude-code/testing'
import { VERSION } from './register'

const DONE = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
// The upgrade is not awaited by the start: yield until its mocked run and toast have gone through.
const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

async function start($: any, on: any, stdout: string | Error) {
  const argvs: (readonly string[])[] = []
  const toasts: (string | undefined)[] = []
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    argvs.push(e.argv)
    if (stdout instanceof Error) throw stdout
    return DONE(stdout)
  })
  on('ui.toast', (_: unknown, e: { text?: string }) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await settle()
  return { argvs, toasts }
}

test('a start runs upgrade from the plugin folder and toasts what it replaced', async ($, on) => {
  const { argvs, toasts } = await start($, on, 'index-status: replaced the 1.1.0 server on port 1 with 1.10.0\n')
  expect(argvs.length).toBe(1)
  expect(argvs[0]?.[0]).toBe('node')
  expect(argvs[0]?.[1]).toMatch(/\/scripts\/index-status\.mjs$/)
  expect(argvs[0]?.[2]).toBe('upgrade')
  expect(toasts).toEqual(['index-status: replaced the 1.1.0 server on port 1 with 1.10.0'])
})

test('a start with nothing older says nothing', async ($, on) => {
  expect((await start($, on, '')).toasts).toEqual([])
})

test('a command that cannot run does not fail the start', async ($, on) => {
  expect((await start($, on, new Error('no node'))).toasts).toEqual([])
})

test('unload retires the servers; other session ends do not', async ($, on) => {
  const { argvs } = await start($, on, '')
  await $.session.end({ reason: 'clear', sessionId: 's', resumed: false } as any)
  await $.session.end({ reason: 'other', sessionId: 's', resumed: false } as any)
  expect(argvs.length).toBe(1)
  await $.session.end({ reason: 'unload', sessionId: 's', resumed: false } as any)
  expect(argvs.map(a => a[2])).toEqual(['upgrade', 'retire'])
})

test('the module carries the plugin version', async () => {
  expect(VERSION).toBe('1.10.0')
})
