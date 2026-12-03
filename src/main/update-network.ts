import { net, session, type ClientRequest } from 'electron'
import type { Readable } from 'node:stream'
import type { UpdateHttp } from './services/updates/update.service'

/*
 * The network side of in-app updates: Electron's `net` (Chromium's network stack, so the Windows proxy settings and
 * certificate store apply). Only the main process uses it, with the fixed update service URL and the links it
 * returned; the renderer never reaches the network.
 */

/** Update requests use their own in-memory session: no cookies, no cache, nothing shared with the app's window. */
const UPDATE_PARTITION = 'stockflow-updates'
/** The service's link redirects once, to GitHub's download storage; a few more are tolerated, never a loop. */
const MAX_REDIRECTS = 5

function request(url: string, redirect: 'error' | 'manual'): ClientRequest {
  return net.request({
    url,
    session: session.fromPartition(UPDATE_PARTITION, { cache: false }),
    redirect,
    cache: 'no-store',
    credentials: 'omit',
    useSessionCookies: false
  })
}

export function createUpdateHttp(): UpdateHttp {
  return {
    getText(url, { maxBytes, timeoutMs }) {
      return new Promise((resolve, reject) => {
        const call = request(url, 'error')
        const fail = (error: Error): void => {
          clearTimeout(timer)
          call.abort()
          reject(error)
        }
        const timer = setTimeout(
          () => fail(new Error(`no answer within ${timeoutMs} ms`)),
          timeoutMs
        )
        call.setHeader('Accept', 'application/json')
        call.on('response', (response) => {
          if (response.statusCode !== 200) {
            fail(new Error(`the update service answered ${response.statusCode}`))
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > maxBytes) fail(new Error(`the answer is larger than ${maxBytes} bytes`))
            else chunks.push(chunk)
          })
          response.on('end', () => {
            clearTimeout(timer)
            resolve(Buffer.concat(chunks).toString('utf8'))
          })
          response.on('aborted', () => fail(new Error('the answer was cut off')))
          response.on('error', fail)
        })
        // A redirect is an error here (redirect: 'error'): the service answers directly.
        call.on('error', fail)
        call.end()
      })
    },

    download(url, { allowRedirect, signal }) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason)
          return
        }
        const call = request(url, 'manual')
        let redirects = 0
        const fail = (error: unknown): void => {
          signal.removeEventListener('abort', onAbort)
          call.abort()
          reject(error)
        }
        const onAbort = (): void => fail(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        call.on('redirect', (_status, _method, redirectUrl) => {
          let next: URL | null = null
          try {
            next = new URL(redirectUrl)
          } catch {
            next = null
          }
          if (next === null || !allowRedirect(next) || ++redirects > MAX_REDIRECTS) {
            // Only the host is reported: GitHub's link carries a short-lived signature in its query.
            fail(new Error(`the redirect to ${next?.host ?? 'an invalid address'} was refused`))
            return
          }
          call.followRedirect()
        })
        call.on('response', (response) => {
          if (response.statusCode !== 200) {
            fail(new Error(`the download answered ${response.statusCode}`))
            return
          }
          signal.removeEventListener('abort', onAbort)
          // Aborting later (Cancel, the idle timeout) stops the request; the caller's pipeline ends the stream.
          signal.addEventListener('abort', () => call.abort(), { once: true })
          // Electron's IncomingMessage is a Node.js Readable stream.
          resolve(response as unknown as Readable)
        })
        call.on('error', fail)
        call.end()
      })
    }
  }
}
