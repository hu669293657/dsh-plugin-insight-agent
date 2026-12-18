// Client ↔ Host 的 RPC 通道（供插件 Web UI 使用）。
// Client 侧：ctx.get('connection').rpc.call('/insight', endpoint, payload)
import { detectPython } from './config.js'

const ok = value => ({ ok: true, value })
const fail = (code, message, details = {}) => ({ ok: false, error: { code, message, details } })

export function registerApi({ ctx, engine, settings, registry, logger = console }) {
  const connection = ctx.get('connection')
  if (!connection?.rpc?.handle) {
    logger.warn?.('[insight] 当前 DSH 未提供 connection.rpc，插件 Web UI 的数据通道不可用（工具与诊断功能不受影响）')
    return () => {}
  }
  const dispose = connection.rpc.handle('/insight', async (endpoint, payload) => {
    const p = payload ?? {}
    try {
      switch (endpoint) {
        case 'ping':
          return ok({ pong: true, time: new Date().toISOString() })
        case 'overview':
          return ok({
            ...engine.overview(),
            cases: await engine.store.list({ sessionId: p.sessionId, limit: p.limit ?? 20 }),
            settings: settings.describe(),
          })
        case 'cases':
          return ok({ cases: await engine.store.list({ sessionId: p.sessionId, status: p.status, limit: p.limit ?? 50 }) })
        case 'case':
          if (!p.caseId) return fail('insight/bad-request', '缺少 caseId')
          return ok(await engine.caseDetail(p.caseId, { live: p.live !== false }))
        case 'case.command':
          return ok(await engine.caseCommand({ caseId: p.caseId, command: p.command, args: p.args ?? {}, sessionId: p.sessionId }))
        case 'skills':
          return ok(await engine.skillsCommand({ action: p.action ?? 'list', name: p.name, query: p.query }))
        case 'settings':
          return ok(settings.describe())
        case 'settings.update': {
          const result = await settings.update(p.patch ?? {})
          if (result.ok && Object.prototype.hasOwnProperty.call(p.patch ?? {}, 'skillRoots')) {
            registry.setRoots(settings.skillRoots)
            await registry.scan()
          }
          return ok(result)
        }
        case 'settings.reset':
          return ok(await settings.reset())
        case 'python':
          return ok(await detectPython(settings.pythonPath))
        default:
          return fail('insight/unknown-endpoint', `未知接口: ${endpoint}`)
      }
    } catch (error) {
      logger.warn?.(`[insight] RPC ${endpoint} 失败: ${error.message}`)
      return fail('insight/internal', error.message)
    }
  })
  return () => {
    try {
      const result = dispose?.()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      /* ignore */
    }
  }
}
