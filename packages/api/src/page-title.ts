import { decodeHTML } from 'entities'
import { lookup as dnsLookup } from 'node:dns'
import { type IncomingMessage, get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { logger } from './logger.js'

const TIMEOUT_MS = 5000 // for the whole lookup, including redirects
const MAX_BYTES = 2 * 1024 * 1024 // some sites (e.g. YouTube) have a lot of scripts before the title
const MAX_REDIRECTS = 5
const MAX_TITLE_LENGTH = 256

// Special-purpose IPv4 ranges (private, loopback, link-local, etc).
const blockedIPv4 = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as Array<[string, number]>) {
  blockedIPv4.addSubnet(network, prefix, 'ipv4')
}

// Only global unicast IPv6 addresses are public, except for those that can embed an IPv4 address
// (Teredo and 6to4) and documentation addresses.
const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')
const blockedIPv6 = new BlockList()
blockedIPv6.addSubnet('2001::', 23, 'ipv6')
blockedIPv6.addSubnet('2001:db8::', 32, 'ipv6')
blockedIPv6.addSubnet('2002::', 16, 'ipv6')

export const isPublicAddress = (address: string): boolean => {
  switch (isIP(address)) {
    case 4: return !blockedIPv4.check(address, 'ipv4')
    case 6: return globalIPv6.check(address, 'ipv6') && !blockedIPv6.check(address, 'ipv6')
    default: return false
  }
}

export type AddressCheck = (address: string) => boolean

// Checks the addresses that are actually connected to, so a hostname can't be pointed at the
// internal network (even if its DNS changes between a check and the request).
const createLookup = (isAllowed: AddressCheck): LookupFunction => (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err !== null) { return callback(err, '') }
    const allowed = addresses.filter(({ address }) => isAllowed(address))
    if (allowed.length === 0) { return callback(new Error('Address is not allowed'), '') }
    if (options.all === true) { return callback(null, allowed) }
    callback(null, allowed[0].address, allowed[0].family)
  })
}

const request = async (url: URL, signal: AbortSignal, isAllowed: AddressCheck): Promise<IncomingMessage> => {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Not an HTTP(S) URL')
  }
  // IP addresses in the URL don't go through the DNS lookup.
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(hostname) !== 0 && !isAllowed(hostname)) {
    throw new Error('Address is not allowed')
  }
  const get = url.protocol === 'https:' ? httpsGet : httpGet
  return await new Promise((resolve, reject) => {
    get(url, {
      agent: false,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'identity',
        'User-Agent': 'Mozilla/5.0 (compatible; TitleFetcher/1.0)'
      },
      lookup: createLookup(isAllowed),
      signal
    }, resolve).on('error', reject)
  })
}

const decode = (body: Buffer, contentType: string): string => {
  const charset = /charset\s*=\s*["']?([\w-]+)/i
  const label = (charset.exec(contentType) ?? charset.exec(body.toString('latin1', 0, 1024)))?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(label).decode(body)
  } catch {
    return new TextDecoder().decode(body) // unknown charset
  }
}

export const parseTitle = (html: string): string | null => {
  // Skip anything that looks like a title inside a comment or script.
  const sanitizePattern = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi
  let markup = html
  let previous: string
  do {
    previous = markup
    markup = markup.replace(sanitizePattern, '')
  } while (markup !== previous)
  const match = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title\s*>/i.exec(markup)
  if (match === null) { return null }
  const title = decodeHTML(match[1]).replace(/[\s\0]+/g, ' ').trim()
  if (title === '') { return null }
  return title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : title
}

const readTitle = async (res: IncomingMessage): Promise<string | null> => {
  const contentType = res.headers['content-type'] ?? ''
  if (contentType !== '' && !/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(contentType)) { return null }
  const chunks: Buffer[] = []
  let size = 0
  let tail = ''
  for await (const chunk of res as AsyncIterable<Buffer>) {
    chunks.push(chunk)
    size += chunk.length
    // Without a content type, check if it looks like HTML.
    if (contentType === '' && chunks.length === 1 && !/^[^<]{0,16}<(!doctype html|html|head|!--)/i.test(chunk.toString('latin1', 0, 256))) {
      return null
    }
    // Stop as soon as there's a title, since it's usually near the start.
    const text = tail + chunk.toString('latin1')
    if (/<\/title/i.test(text)) {
      const title = parseTitle(decode(Buffer.concat(chunks), contentType))
      if (title !== null) { return title }
    }
    tail = text.slice(-8)
    if (size >= MAX_BYTES) { break }
  }
  return parseTitle(decode(Buffer.concat(chunks), contentType))
}

// Gets the title of a web page, or null if it can't be read or isn't HTML.
export const fetchPageTitle = async (uri: string, isAllowed: AddressCheck = isPublicAddress): Promise<string | null> => {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    let url = new URL(uri)
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const res = await request(url, signal, isAllowed)
      try {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400 && res.headers.location !== undefined) {
          url = new URL(res.headers.location, url)
          continue
        }
        return status >= 200 && status < 300 ? await readTitle(res) : null
      } finally {
        res.destroy()
      }
    }
    return null
  } catch (err) {
    logger.warn({ err, uri }, 'Could not read the page title')
    return null
  }
}
