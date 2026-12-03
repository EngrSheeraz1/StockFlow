import { z } from 'zod'
import { APP_NAME } from '../../app-identity'

/**
 * The StockFlow update service (a Cloudflare Worker in front of the private GitHub releases). Fixed here, never taken
 * from a setting, an environment variable or the command line: an update runs an installer with administrator
 * rights, so where it comes from must not be changeable on a customer's computer.
 *
 * GET / answers the latest published release:
 *   { "version": "v1.1.0", "name": "StockFlow 1.1.0", "notes": "…", "download": "<service>/download/v1.1.0/<file>.exe",
 *     "sha256": "<64 hex>", "size": <bytes> }
 * and the download link redirects to GitHub's short-lived link for that installer.
 */
export const UPDATE_FEED_URL = 'https://stockflow-updates.waqasgul369.workers.dev/'

/** The service's answer is a few kilobytes; anything much larger is refused unread. */
export const UPDATE_FEED_MAX_BYTES = 64 * 1024
/** No StockFlow installer comes near this (1.0.0 is about 95 MB). */
export const MAX_INSTALLER_BYTES = 1024 ** 3

/** x.y.z without leading zeros, each part at most 6 digits. */
const VERSION = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const INSTALLER_NAME = /^[A-Za-z0-9._-]+\.exe$/i

const UpdateFeedSchema = z.object({
  version: z.string().regex(/^v/).regex(VERSION),
  name: z.string().max(200),
  notes: z.string().max(20_000),
  download: z.string().max(2_048),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  size: z.number().int().positive().max(MAX_INSTALLER_BYTES)
})

/** The latest release, checked. */
export interface FeedRelease {
  /** Without the tag's "v": 1.1.0. */
  readonly version: string
  readonly name: string
  readonly notes: string
  /** The installer's link on the update service. */
  readonly downloadUrl: string
  /** Lower-case hex. */
  readonly sha256: string
  readonly size: number
}

/** The update service's answer cannot be used. The message is for the log only. */
export class FeedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FeedError'
  }
}

/**
 * Reads the update service's answer. Unknown fields are ignored (the service may add some); every known one is
 * checked, and the download link must be an installer of that same version on the update service itself.
 */
export function readUpdateFeed(text: string, feedUrl: string): FeedRelease {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new FeedError('the update service did not answer with JSON')
  }
  const parsed = UpdateFeedSchema.safeParse(json)
  if (!parsed.success) {
    const fields = [
      ...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'answer'))
    ]
    throw new FeedError(`the update service's answer is not valid: ${fields.join(', ')}`)
  }
  const answer = parsed.data
  if (!isInstallerLinkOf(answer.download, answer.version, feedUrl)) {
    throw new FeedError('the download link is not an installer on the update service')
  }
  const version = answer.version.slice(1)
  return {
    version,
    name: answer.name.trim() || `${APP_NAME} ${version}`,
    notes: answer.notes,
    downloadUrl: answer.download,
    sha256: answer.sha256.toLowerCase(),
    size: answer.size
  }
}

/** `<service>/download/<tag>/<file>.exe`, over HTTPS, with nothing else in the link. */
function isInstallerLinkOf(link: string, tag: string, feedUrl: string): boolean {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return false
  }
  const parts = url.pathname.split('/')
  return (
    url.protocol === 'https:' &&
    url.origin === new URL(feedUrl).origin &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    parts.length === 4 &&
    parts[1] === 'download' &&
    parts[2] === tag &&
    INSTALLER_NAME.test(parts[3])
  )
}

export type Version = readonly [major: number, minor: number, patch: number]

/** `1.2.3` or `v1.2.3`; null for anything else (pre-releases included). */
export function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(a: Version, b: Version): -1 | 0 | 1 {
  for (let part = 0; part < 3; part++) {
    if (a[part] !== b[part]) return a[part] > b[part] ? 1 : -1
  }
  return 0
}

/** Only a strictly newer version is offered: never the same one, never an older one. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = parseVersion(candidate)
  const running = parseVersion(current)
  return next !== null && running !== null && compareVersions(next, running) === 1
}

/**
 * Where an installer download may go: the update service, which redirects to GitHub's download storage. Anything
 * else (another host, plain HTTP) stops the download. The SHA-256 check is what proves the file; this keeps the
 * download from being sent anywhere unexpected at all.
 */
export function isAllowedDownloadHost(url: URL, feedUrl: string): boolean {
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  return (
    url.host === new URL(feedUrl).host ||
    url.hostname === 'github.com' ||
    url.hostname.endsWith('.githubusercontent.com')
  )
}

/** The file StockFlow saves a version's installer as. The name the service sends is never used for a local path. */
export function installerFileName(version: string): string {
  return `${APP_NAME}-${version}-setup.exe`
}
