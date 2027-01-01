import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fetchPageTitle, isPublicAddress, parseTitle } from '../../src/page-title.js'

describe('page titles', () => {
  describe('parseTitle()', () => {
    it.each([
      ['<html><head><title>Hello</title></head></html>', 'Hello'],
      ['<TITLE data-x="1">\n  Tom &amp; Jerry&#39;s\n  caf&eacute; </TITLE>', "Tom & Jerry's café"],
      ['<!-- <title>No</title> --><script>"<title>No</title>"</script><title>Yes</title>', 'Yes'],
      ['<title>  </title>', null],
      ['<p>No title</p>', null]
    ])('should parse %j', (html, expected) => {
      expect(parseTitle(html)).toBe(expected)
    })

    it('should shorten long titles to fit in the database', () => {
      const title = parseTitle(`<title>${'a'.repeat(300)}</title>`)
      expect(title).toHaveLength(256)
      expect(title?.endsWith('…')).toBe(true)
    })
  })

  describe('isPublicAddress()', () => {
    it.each(['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111'])('should allow %s', (address) => {
      expect(isPublicAddress(address)).toBe(true)
    })

    it.each([
      '127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
      '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:a00:1', '64:ff9b::a00:1', '2002:a00:1::', 'localhost'
    ])('should not allow %s', (address) => {
      expect(isPublicAddress(address)).toBe(false)
    })
  })

  describe('fetchPageTitle()', () => {
    const allowAll = (): boolean => true
    const html = { 'Content-Type': 'text/html; charset=utf-8' }
    let server: Server
    let baseUrl: string
    let requests = 0

    const routes: Record<string, RequestListener> = {
      '/page': (req, res) => res.writeHead(200, html).end('<title>A page – ünïcode</title>'),
      '/latin1': (req, res) => res.writeHead(200, { 'Content-Type': 'text/html' })
        .end(Buffer.from('<meta charset="iso-8859-1"><title>caf\xe9</title>', 'latin1')),
      '/untyped': (req, res) => res.writeHead(200).end('<!DOCTYPE html><title>Untyped</title>'),
      '/untyped-text': (req, res) => res.writeHead(200).end('Use the <title>tag</title>'),
      '/json': (req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('"<title>No</title>"'),
      '/blocked': (req, res) => res.writeHead(403, html).end('<title>Just a moment...</title>'),
      '/redirect': (req, res) => res.writeHead(302, { Location: '/page' }).end(),
      '/loop': (req, res) => res.writeHead(302, { Location: '/loop' }).end(),
      '/to-file': (req, res) => res.writeHead(302, { Location: 'file:///etc/passwd' }).end(),
      // Never ends, so this only works if it stops reading after the title.
      '/endless': (req, res) => {
        res.writeHead(200, html).write('<title>Split</ti')
        setTimeout(() => res.write('tle><body>'), 20)
      },
      '/huge': (req, res) => res.writeHead(200, html).end(`${' '.repeat(3 * 1024 * 1024)}<title>Too far</title>`)
    }

    beforeAll(async () => {
      server = createServer((req, res) => {
        requests++
        routes[req.url ?? '']?.(req, res)
      })
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })

    afterAll(async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    })

    it.each([
      ['/page', 'A page – ünïcode'],
      ['/latin1', 'café'],
      ['/untyped', 'Untyped'],
      ['/redirect', 'A page – ünïcode'],
      ['/endless', 'Split'],
      ['/untyped-text', null],
      ['/json', null],
      ['/blocked', null],
      ['/loop', null],
      ['/to-file', null],
      ['/huge', null]
    ])('should handle %s', async (path, expected) => {
      expect(await fetchPageTitle(`${baseUrl}${path}`, allowAll)).toBe(expected)
    })

    it('should look up hostnames', async () => {
      expect(await fetchPageTitle(`${baseUrl.replace('127.0.0.1', 'localhost')}/page`, allowAll)).toBe('A page – ünïcode')
    })

    it('should not connect to private addresses', async () => {
      const before = requests
      expect(await fetchPageTitle(`${baseUrl}/page`)).toBeNull()
      expect(await fetchPageTitle(`${baseUrl.replace('127.0.0.1', 'localhost')}/page`)).toBeNull()
      expect(requests).toBe(before)
    })

    it('should return null if the server cannot be reached', async () => {
      expect(await fetchPageTitle('http://127.0.0.1:1/', allowAll)).toBeNull()
    })
  })
})
