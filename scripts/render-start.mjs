import { spawn } from 'node:child_process'
import { createReadStream, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  ANALYTICS_COOKIE,
  ANALYTICS_MAX_AGE,
  analyticsHost,
  cookieWithout,
  publicAnalyticsPath,
  readCookie,
  signAnalyticsCookie,
  verifyAnalyticsCookie,
} from './analytics-gate.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const publicPort = Number(process.env.PORT || 3000)
const apiPort = 10001
const nextPort = 10002
const hsts = 'max-age=15552000; includeSubDomains'
const dmgMissing = 'Observer.to.dmg is not available.'
const releases = {
  '/release/Observer.to.dmg': {
    name: 'Observer.to.dmg',
    type: 'application/x-apple-diskimage',
    missing: dmgMissing,
    env: 'MAC_DMG_PATH',
    disk: '/var/observer/Observer.to.dmg',
  },
  '/release/Observer.to_amd64.deb': {
    name: 'Observer.to_amd64.deb',
    type: 'application/vnd.debian.binary-package',
    missing: 'Observer.to_amd64.deb is not available.',
    env: 'LINUX_DEB_AMD64_PATH',
    disk: '/var/observer/Observer.to_amd64.deb',
  },
  '/release/Observer.to_arm64.deb': {
    name: 'Observer.to_arm64.deb',
    type: 'application/vnd.debian.binary-package',
    missing: 'Observer.to_arm64.deb is not available.',
    env: 'LINUX_DEB_ARM64_PATH',
    disk: '/var/observer/Observer.to_arm64.deb',
  },
}
const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

const children = []
let stopping = false

function start(command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit' })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (stopping) return
    if (signal || code) {
      console.error(`${command} exited`, signal || code)
      shutdown(1)
    }
  })
  return child
}

function shutdown(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exit(code)
}

function header(req, name) {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

function forwardedProto(req) {
  const value = header(req, 'x-forwarded-proto')
  return value ? value.split(',')[0].trim() : ''
}

function text(res, status, body, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Strict-Transport-Security': hsts,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  })
  res.end(body)
}

function releaseFile(release) {
  const candidates = [
    process.env[release.env],
    release.disk,
    join(root, 'release', release.name),
  ].filter((value) => typeof value === 'string' && value.length > 0)
  for (const candidate of candidates) {
    try {
      const stat = statSync(candidate)
      if (stat.isFile()) return { path: candidate, size: stat.size }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error
    }
  }
  return null
}

function serveRelease(req, res, release) {
  const method = req.method || 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    text(res, 405, method === 'HEAD' ? undefined : 'Method not allowed.', { Allow: 'GET, HEAD' })
    return
  }
  let file
  try {
    file = releaseFile(release)
  } catch (error) {
    console.error(error)
    text(res, 500, method === 'HEAD' ? undefined : release.missing)
    return
  }
  if (!file) {
    text(res, 404, method === 'HEAD' ? undefined : release.missing)
    return
  }
  res.writeHead(200, {
    'Content-Type': release.type,
    'Content-Length': file.size,
    'Content-Disposition': `attachment; filename="${release.name}"`,
    'Strict-Transport-Security': hsts,
    'X-Content-Type-Options': 'nosniff',
  })
  if (method === 'HEAD') {
    res.end()
    return
  }
  const stream = createReadStream(file.path)
  stream.on('error', (error) => {
    console.error(error)
    res.destroy()
  })
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

function upstreamParts() {
  const raw = process.env.UMAMI_UPSTREAM || ''
  const split = raw.lastIndexOf(':')
  if (split <= 0) return null
  const hostname = raw.slice(0, split)
  const port = Number(raw.slice(split + 1))
  if (!hostname || !Number.isInteger(port)) return null
  return { hostname, port }
}

function proxyUmami(req, res) {
  const upstream = upstreamParts()
  if (!upstream) {
    text(res, 503, 'Analytics is not configured.')
    return
  }
  const headers = { ...req.headers, host: `${upstream.hostname}:${upstream.port}` }
  const cookies = cookieWithout(header(req, 'cookie'), ANALYTICS_COOKIE)
  if (cookies) headers.cookie = cookies
  else delete headers.cookie
  delete headers['transfer-encoding']
  delete headers.connection
  const upstreamReq = httpRequest({
    hostname: upstream.hostname,
    port: upstream.port,
    method: req.method,
    path: req.url,
    headers,
  }, (response) => {
    const outgoing = stripIdentity(response.headers)
    res.writeHead(response.statusCode || 502, outgoing)
    response.pipe(res)
  })
  upstreamReq.on('error', () => {
    if (res.headersSent) {
      res.end()
      return
    }
    text(res, 502, 'Analytics is unavailable.')
  })
  req.pipe(upstreamReq)
}

function redeemAnalyticsCode(code) {
  return new Promise((resolvePromise) => {
    const body = JSON.stringify({ code })
    const redeem = httpRequest({
      hostname: '127.0.0.1',
      port: apiPort,
      method: 'POST',
      path: '/api/analytics/redeem',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        if (response.statusCode !== 200) {
          resolvePromise(null)
          return
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          resolvePromise(typeof parsed.userId === 'string' ? parsed.userId : null)
        } catch {
          resolvePromise(null)
        }
      })
    })
    redeem.on('error', () => resolvePromise(null))
    redeem.end(body)
  })
}

async function handleAnalytics(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (publicAnalyticsPath(req.method, url.pathname)) {
    proxyUmami(req, res)
    return
  }
  if ((req.method || 'GET') === 'GET' && url.pathname === '/enter') {
    const secret = process.env.JWT_SECRET || ''
    const userId = secret ? await redeemAnalyticsCode(url.searchParams.get('code') || '') : null
    if (!userId) {
      text(res, 403, 'Analytics sign-in was refused.')
      return
    }
    const cookie = signAnalyticsCookie(userId, secret)
    res.writeHead(302, {
      Location: 'https://analytics.observer.to/',
      'Set-Cookie': `${ANALYTICS_COOKIE}=${cookie}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${ANALYTICS_MAX_AGE}`,
      'Strict-Transport-Security': hsts,
      'Cache-Control': 'no-store',
    })
    res.end()
    return
  }
  const secret = process.env.JWT_SECRET || ''
  const allowed = verifyAnalyticsCookie(readCookie(header(req, 'cookie'), ANALYTICS_COOKIE), secret)
  if (!allowed) {
    text(res, 403, 'Analytics sign-in was refused.')
    return
  }
  proxyUmami(req, res)
}

const missing = new Map()
const MISSING_LIMIT = 40
const MISSING_WINDOW_MS = 60_000

function clientAddress(req) {
  const forwarded = header(req, 'x-forwarded-for')
  const parts = (forwarded || '').split(',').map((part) => part.trim()).filter(Boolean)
  return parts[parts.length - 1] || req.socket.remoteAddress || ''
}

function missingLimited(req, now = Date.now()) {
  const ip = clientAddress(req)
  if (!ip) return false
  const row = missing.get(ip)
  if (row && row.until > now) return true
  return !row && missing.size > 4000
}

function noteMissing(req, status, now = Date.now()) {
  if (status !== 404) return
  const path = new URL(req.url || '/', 'http://127.0.0.1').pathname
  if (path === '/health') return
  const ip = clientAddress(req)
  if (!ip || (missing.size > 4000 && !missing.has(ip))) return
  if (missing.size > 2000) {
    for (const [key, row] of missing) {
      if (row.until <= now && now - row.start > MISSING_WINDOW_MS) missing.delete(key)
    }
  }
  const row = missing.get(ip)
  if (!row || now - row.start > MISSING_WINDOW_MS) {
    missing.set(ip, { start: now, count: 1, until: 0 })
    return
  }
  row.count += 1
  if (row.count > MISSING_LIMIT) row.until = now + MISSING_WINDOW_MS
}

function stripIdentity(headers) {
  const outgoing = { ...headers }
  delete outgoing['transfer-encoding']
  delete outgoing.connection
  delete outgoing['x-powered-by']
  delete outgoing.server
  if (!outgoing['x-content-type-options']) outgoing['x-content-type-options'] = 'nosniff'
  if (!outgoing['referrer-policy']) outgoing['referrer-policy'] = 'no-referrer'
  if (!outgoing['strict-transport-security']) outgoing['strict-transport-security'] = hsts
  return outgoing
}

// The app shell must run under a real policy: the session token lives in
// localStorage, so script execution is account takeover. Keep this in sync
// with site/lib/observer-app.ts and electron/server.ts.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' https://analytics.observer.to",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://basemap.nationalmap.gov https://services.arcgisonline.com https://analytics.observer.to",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ')

function handleRequest(req, res) {
  if (forwardedProto(req) === 'http') {
    const host = header(req, 'x-forwarded-host') || header(req, 'host') || 'observer.to'
    res.writeHead(301, {
      Location: `https://${host}${req.url || '/'}`,
      'Strict-Transport-Security': hsts,
    })
    res.end()
    return
  }
  if (missingLimited(req)) {
    text(res, 429, 'Too many requests.')
    return
  }
  const requestHost = header(req, 'x-forwarded-host') || header(req, 'host') || ''
  if (analyticsHost(requestHost)) {
    void handleAnalytics(req, res)
    return
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const release = releases[url.pathname]
  if (release) {
    serveRelease(req, res, release)
    return
  }
  const port = url.pathname === '/health' || url.pathname.startsWith('/api') ? apiPort : nextPort
  const headers = { ...req.headers }
  delete headers['transfer-encoding']
  delete headers.connection
  if (port === apiPort) {
    const forwarded = header(req, 'x-forwarded-for')
    const parts = (forwarded || '').split(',').map((part) => part.trim()).filter(Boolean)
    const seen = parts[parts.length - 1] || req.socket.remoteAddress || ''
    if (seen) headers['x-forwarded-for'] = seen
    else delete headers['x-forwarded-for']
  }
  const upstream = httpRequest({
    hostname: '127.0.0.1',
    port,
    method: req.method,
    path: req.url,
    headers,
  }, (response) => {
    const status = response.statusCode || 502
    noteMissing(req, status)
    const outgoing = stripIdentity(response.headers)
    const appPath = url.pathname === '/app' || url.pathname.startsWith('/app/')
    const authPath = url.pathname === '/auth' || url.pathname.startsWith('/auth/')
    if (appPath || authPath) {
      outgoing['content-security-policy'] = APP_CSP
    } else if (!outgoing['content-security-policy']) {
      outgoing['content-security-policy'] = 'upgrade-insecure-requests'
    }
    res.writeHead(status, outgoing)
    response.pipe(res)
  })
  upstream.on('error', () => {
    if (res.headersSent) {
      res.end()
      return
    }
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'upstream unavailable' }))
  })
  req.pipe(upstream)
}

function waitFor(port, path) {
  return new Promise((resolvePromise, reject) => {
    let attempt = 0
    const tryOnce = () => {
      const req = httpRequest({ hostname: '127.0.0.1', port, path, timeout: 1000 }, (res) => {
        res.resume()
        if (res.statusCode && res.statusCode < 500) {
          resolvePromise()
          return
        }
        retry()
      })
      req.on('error', retry)
      req.on('timeout', () => {
        req.destroy()
        retry()
      })
      req.end()
    }
    const retry = () => {
      attempt += 1
      if (attempt > 180) {
        reject(new Error(`timed out waiting for 127.0.0.1:${port}${path}`))
        return
      }
      setTimeout(tryOnce, 1000)
    }
    tryOnce()
  })
}

if (isDirectRun) {
  process.on('SIGTERM', () => shutdown(0))
  process.on('SIGINT', () => shutdown(0))

  const localApi = process.env.RENDER !== 'true'
  if (localApi) {
    const apiEnv = { ...process.env, PORT: String(apiPort), BIND_HOST: '127.0.0.1' }
    console.log('starting api on 127.0.0.1:10001')
    start(process.execPath, [join(root, 'server/node_modules/tsx/dist/cli.mjs'), 'src/index.ts'], join(root, 'server'), apiEnv)
  } else {
    console.log('api stays off on Render because it has no sign-in and only listens on localhost')
  }
  start(
    process.execPath,
    [join(root, 'site/node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(nextPort)],
    join(root, 'site'),
    process.env,
  )

  try {
    if (localApi) await waitFor(apiPort, '/health')
    await waitFor(nextPort, '/')
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    shutdown(1)
  }

  const server = createServer(handleRequest)
  server.listen(publicPort, '0.0.0.0', () => {
    console.log(`listening on ${publicPort}`)
  })
}

export { handleRequest }
