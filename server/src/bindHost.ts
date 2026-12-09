const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

export function bindHost(env: NodeJS.ProcessEnv = process.env): string {
  if (env.RENDER === 'true') throw new Error('the API only listens on localhost')
  const host = env.BIND_HOST?.trim() || '127.0.0.1'
  if (!LOOPBACK.has(host)) throw new Error('the API only listens on localhost')
  return host
}
