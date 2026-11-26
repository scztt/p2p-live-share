import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import { describe, it } from 'node:test'

import { createServiceHub } from './services'

type Hub = ReturnType<typeof createServiceHub>

// Participants wired together in memory, delivering asynchronously like a real connection.
function createRoom(ids: string[], hostId = ids[0]) {
  const hubs: Record<string, Hub> = {}
  for (const selfId of ids) {
    hubs[selfId] = createServiceHub({
      selfId,
      send(data, peers) {
        const targets = peers === undefined ? ids.filter(id => id !== selfId) : [peers].flat()
        for (const id of targets)
          setTimeout(() => hubs[id]?.receive(data, selfId))
      },
    }, hostId)
  }
  return hubs
}

describe('extension services', () => {
  it('answers a guest request with the host handler result and the sender id', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('demo').onRequest('add', (params, sender) => {
      const [a, b] = params as [number, number]
      return { sum: a + b, sender }
    })
    assert.deepEqual(await guest.getService('demo').request('add', [2, 3]), { sum: 5, sender: 'guest' })
  })

  it('rejects with the handler error message', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('demo').onRequest('fail', () => {
      throw new Error('nope')
    })
    await assert.rejects(guest.getService('demo').request('fail'), { message: 'nope' })
  })

  it('rejects when the target has no handler for the method or service', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('demo').onRequest('known', () => 1)
    await assert.rejects(guest.getService('demo').request('unknown'), /No handler for "unknown" on service "demo"/)
    await assert.rejects(guest.getService('other').request('known'), /No handler for "known" on service "other"/)
  })

  it('keeps services with the same method names apart', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('a').onRequest('name', () => 'a')
    host.getService('b').onRequest('name', () => 'b')
    assert.equal(await guest.getService('a').request('name'), 'a')
    assert.equal(await guest.getService('b').request('name'), 'b')
  })

  it('notifies every other participant by default, or only the given ones', async () => {
    const { host, guest1, guest2 } = createRoom(['host', 'guest1', 'guest2'])
    const received: string[] = []
    for (const [id, hub] of Object.entries({ guest1, guest2 })) {
      hub.getService('demo').onNotify('ping', (params, sender) => received.push(`${id}:${params}:${sender}`))
    }
    host.getService('demo').notify('ping', 'all')
    host.getService('demo').notify('ping', 'one', 'guest2')
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(received.sort(), ['guest1:all:host', 'guest2:all:host', 'guest2:one:host'])
  })

  it('lets the host address a request to a specific guest', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    guest.getService('demo').onRequest('who', () => 'guest')
    assert.equal(await host.getService('demo').request('who', undefined, 'guest'), 'guest')
  })

  it('rejects a request addressed to the sender itself', async () => {
    const { host } = createRoom(['host', 'guest'])
    await assert.rejects(host.getService('demo').request('x'), /cannot send a request to itself/)
  })

  it('rejects pending requests when their target leaves', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('demo').onRequest('slow', () => new Promise(() => {}))
    const request = guest.getService('demo').request('slow')
    await new Promise(resolve => setTimeout(resolve, 10))
    guest.peersChanged([])
    await assert.rejects(request, /left the session/)
  })

  it('rejects pending and later requests once the session closes', async () => {
    const { host, guest } = createRoom(['host', 'guest'])
    host.getService('demo').onRequest('slow', () => new Promise(() => {}))
    const request = guest.getService('demo').request('slow')
    guest.close()
    await assert.rejects(request, /session has ended/)
    await assert.rejects(guest.getService('demo').request('slow'), /session has ended/)
  })

  it('allows one handler per method until it is disposed', () => {
    const { host } = createRoom(['host', 'guest'])
    const service = host.getService('demo')
    const registration = service.onRequest('m', () => 1)
    assert.throws(() => service.onRequest('m', () => 2), /already registered/)
    registration.dispose()
    service.onRequest('m', () => 3)
  })

  it('returns the same service object for the same name', () => {
    const { host } = createRoom(['host', 'guest'])
    assert.equal(host.getService('demo'), host.getService('demo'))
  })
})
