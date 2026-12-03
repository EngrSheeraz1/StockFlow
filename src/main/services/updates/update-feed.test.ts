import { describe, expect, it } from 'vitest'
import {
  FeedError,
  UPDATE_FEED_URL,
  compareVersions,
  installerFileName,
  isAllowedDownloadHost,
  isNewerVersion,
  parseVersion,
  readUpdateFeed
} from './update-feed'

const FEED = 'https://updates.example.workers.dev/'
const SHA = 'ab'.repeat(32)

function answer(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 'v1.1.0',
    name: 'StockFlow 1.1.0',
    notes: 'Fixes.\r\n- One',
    download: 'https://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe',
    sha256: SHA,
    size: 95_275_566,
    ...overrides
  })
}

function refusal(text: string): string {
  try {
    readUpdateFeed(text, FEED)
  } catch (error) {
    expect(error).toBeInstanceOf(FeedError)
    return (error as Error).message
  }
  throw new Error('the answer was accepted')
}

describe('UPDATE_FEED_URL', () => {
  it('is the StockFlow update service, over HTTPS', () => {
    const url = new URL(UPDATE_FEED_URL)
    expect(url.protocol).toBe('https:')
    expect(url.hostname).toBe('stockflow-updates.waqasgul369.workers.dev')
    expect(url.pathname).toBe('/')
    expect(url.username + url.password + url.search + url.hash).toBe('')
  })
})

describe('readUpdateFeed', () => {
  it('reads the latest release', () => {
    const release = readUpdateFeed(answer(), FEED)
    expect(release).toEqual({
      version: '1.1.0',
      name: 'StockFlow 1.1.0',
      notes: 'Fixes.\r\n- One',
      downloadUrl: 'https://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe',
      sha256: SHA,
      size: 95_275_566
    })
  })

  it('accepts an upper-case SHA-256 and keeps it lower-case', () => {
    expect(readUpdateFeed(answer({ sha256: 'AB'.repeat(32) }), FEED).sha256).toBe(SHA)
  })

  it('ignores fields it does not know, so the service can add some later', () => {
    expect(
      readUpdateFeed(answer({ publishedAt: '2026-10-01', mandatory: true }), FEED)
    ).not.toHaveProperty('mandatory')
  })

  it('falls back to "StockFlow <version>" for an empty release title', () => {
    expect(readUpdateFeed(answer({ name: '' }), FEED).name).toBe('StockFlow 1.1.0')
  })

  it('refuses JSON that is not an object', () => {
    for (const text of ['[]', '"v1.1.0"', 'null', '42']) {
      expect(refusal(text), text).toBe("the update service's answer is not valid: answer")
    }
  })

  it('refuses an answer that is not JSON', () => {
    expect(refusal('<html>Error 1102</html>')).toBe('the update service did not answer with JSON')
  })

  it.each([
    ['a missing version', { version: undefined }],
    ['a version without v', { version: '1.1.0' }],
    ['a pre-release version', { version: 'v1.1.0-beta.1' }],
    ['a two-part version', { version: 'v1.1' }],
    ['a missing SHA-256', { sha256: undefined }],
    ['a short SHA-256', { sha256: 'ab'.repeat(31) }],
    ['a SHA-256 that is not hex', { sha256: 'zz'.repeat(32) }],
    ['a size of 0', { size: 0 }],
    ['a fractional size', { size: 1.5 }],
    ['a size as text', { size: '95275566' }],
    ['a size over 1 GiB', { size: 1024 ** 3 + 1 }],
    ['notes that are not text', { notes: ['x'] }],
    ['very long notes', { notes: 'x'.repeat(20_001) }],
    ['a missing download link', { download: undefined }]
  ])('refuses %s', (_label, overrides) => {
    expect(refusal(answer(overrides))).toMatch(/^the update service's answer is not valid/)
  })

  it.each([
    ['plain HTTP', 'http://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe'],
    ['another host', 'https://evil.example/download/v1.1.0/StockFlow-1.1.0-setup.exe'],
    [
      'GitHub directly',
      'https://github.com/o/r/releases/download/v1.1.0/StockFlow-1.1.0-setup.exe'
    ],
    [
      'another version',
      'https://updates.example.workers.dev/download/v1.0.9/StockFlow-1.1.0-setup.exe'
    ],
    [
      'a file that is not an .exe',
      'https://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.zip'
    ],
    [
      'a nested path',
      'https://updates.example.workers.dev/download/v1.1.0/x/StockFlow-1.1.0-setup.exe'
    ],
    ['an encoded path', 'https://updates.example.workers.dev/download/v1.1.0/..%2FStockFlow.exe'],
    [
      'a query string',
      'https://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe?x=1'
    ],
    [
      'credentials',
      'https://user:pass@updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe'
    ],
    ['not a URL', 'StockFlow-1.1.0-setup.exe']
  ])('refuses a download link with %s', (_label, download) => {
    expect(refusal(answer({ download }))).toBe(
      'the download link is not an installer on the update service'
    )
  })
})

describe('versions', () => {
  it('parses x.y.z with or without a leading v', () => {
    expect(parseVersion('1.0.0')).toEqual([1, 0, 0])
    expect(parseVersion('v12.3.45')).toEqual([12, 3, 45])
    for (const text of [
      '1.0',
      '1.0.0-beta',
      'v',
      '',
      '01.0.0',
      '1.0.0.0',
      ' 1.0.0',
      '9999999.0.0'
    ]) {
      expect(parseVersion(text), text).toBeNull()
    }
  })

  it('compares part by part, as numbers', () => {
    expect(compareVersions([1, 10, 0], [1, 9, 9])).toBe(1)
    expect(compareVersions([1, 0, 0], [1, 0, 0])).toBe(0)
    expect(compareVersions([0, 9, 9], [1, 0, 0])).toBe(-1)
    expect(compareVersions([2, 0, 0], [1, 99, 99])).toBe(1)
    expect(compareVersions([1, 0, 1], [1, 0, 2])).toBe(-1)
  })

  it('offers only a strictly newer version, never the same or an older one', () => {
    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.0.1', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false)
    expect(isNewerVersion('0.9.9', '1.0.0')).toBe(false)
  })

  it('never offers an update when the running version cannot be read', () => {
    expect(isNewerVersion('1.1.0', '1.0.0-dev')).toBe(false)
  })
})

describe('isAllowedDownloadHost', () => {
  it('allows the update service and GitHub over HTTPS only', () => {
    expect(isAllowedDownloadHost(new URL('https://updates.example.workers.dev/x'), FEED)).toBe(true)
    expect(
      isAllowedDownloadHost(new URL('https://release-assets.githubusercontent.com/a?sig=1'), FEED)
    ).toBe(true)
    expect(isAllowedDownloadHost(new URL('https://objects.githubusercontent.com/a'), FEED)).toBe(
      true
    )
    expect(isAllowedDownloadHost(new URL('https://github.com/o/r/releases/download/a'), FEED)).toBe(
      true
    )
  })

  it('refuses any other host, plain HTTP and look-alike names', () => {
    for (const url of [
      'http://release-assets.githubusercontent.com/a',
      'https://evil.example/a',
      'https://githubusercontent.com.evil.example/a',
      'https://evilgithubusercontent.com/a',
      'https://github.com.evil.example/a',
      'https://api.github.com/repos/o/r',
      'http://updates.example.workers.dev/x'
    ]) {
      expect(isAllowedDownloadHost(new URL(url), FEED), url).toBe(false)
    }
  })
})

describe('installerFileName', () => {
  it('is the name StockFlow saves a version under, never the name the service sends', () => {
    expect(installerFileName('1.1.0')).toBe('StockFlow-1.1.0-setup.exe')
  })
})
