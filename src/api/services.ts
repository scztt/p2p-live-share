import type { Service } from './types'
import { pack, unpack } from 'msgpackr'

// Named request/notify services shared between participants, multiplexed over
// one connection action. Kept free of `vscode` and `reactive-vscode` imports so
// it can be unit tested on its own.

type Message
  = | { s: string, k: 'req', i: number, m: string, p?: unknown }
    | { s: string, k: 'res', i: number, r?: unknown, e?: string }
    | { s: string, k: 'ntf', m: string, p?: unknown }

export interface ServiceTransport {
  readonly selfId: string
  /** Send to one peer, several, or (undefined) every other participant. */
  send: (data: Uint8Array, peers?: string | string[]) => Promise<void> | void
}

type Handler = (params: unknown, sender: string) => unknown

interface Pending {
  peerId: string
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
}

export function createServiceHub(transport: ServiceTransport, defaultTarget: string) {
  const requestHandlers = new Map<string, Map<string, Handler>>()
  const notifyHandlers = new Map<string, Map<string, Handler>>()
  const services = new Map<string, Service>()
  const pending = new Map<number, Pending>()
  let nextId = 0
  let closed = false

  async function post(message: Message, peers?: string | string[]) {
    await transport.send(pack(message), peers)
  }

  function postOrLog(message: Message, peers?: string | string[]) {
    post(message, peers).catch(error => console.error('Failed to send service message:', error))
  }

  function register(table: Map<string, Map<string, Handler>>, service: string, method: string, handler: Handler) {
    let handlers = table.get(service)
    if (!handlers)
      table.set(service, handlers = new Map())
    if (handlers.has(method))
      throw new Error(`A handler for "${method}" is already registered on service "${service}".`)
    handlers.set(method, handler)
    return {
      dispose() {
        if (handlers.get(method) === handler)
          handlers.delete(method)
      },
    }
  }

  async function answer(message: Extract<Message, { k: 'req' }>, peerId: string) {
    const handler = requestHandlers.get(message.s)?.get(message.m)
    let response: Message
    if (!handler) {
      response = { s: message.s, k: 'res', i: message.i, e: `No handler for "${message.m}" on service "${message.s}".` }
    }
    else {
      try {
        response = { s: message.s, k: 'res', i: message.i, r: await handler(message.p, peerId) }
      }
      catch (error) {
        response = { s: message.s, k: 'res', i: message.i, e: error instanceof Error ? error.message : String(error) }
      }
    }
    if (!closed)
      postOrLog(response, peerId)
  }

  function receive(data: Uint8Array, peerId: string) {
    if (closed)
      return
    const message = unpack(data) as Message
    switch (message.k) {
      case 'req':
        answer(message, peerId)
        break
      case 'res': {
        const request = pending.get(message.i)
        if (!request || request.peerId !== peerId)
          return
        pending.delete(message.i)
        if (message.e !== undefined)
          request.reject(new Error(message.e))
        else
          request.resolve(message.r)
        break
      }
      case 'ntf': {
        const handler = notifyHandlers.get(message.s)?.get(message.m)
        try {
          handler?.(message.p, peerId)
        }
        catch (error) {
          console.error(`Notification handler "${message.m}" on service "${message.s}" failed:`, error)
        }
        break
      }
    }
  }

  function rejectWhere(predicate: (request: Pending) => boolean, reason: string) {
    for (const [id, request] of pending) {
      if (predicate(request)) {
        pending.delete(id)
        request.reject(new Error(reason))
      }
    }
  }

  function getService(name: string): Service {
    let service = services.get(name)
    if (!service) {
      service = {
        request(method, params, peerId = defaultTarget) {
          if (closed)
            return Promise.reject(new Error('The session has ended.'))
          if (peerId === transport.selfId)
            return Promise.reject(new Error('A participant cannot send a request to itself.'))
          const id = nextId++
          return new Promise((resolve, reject) => {
            pending.set(id, { peerId, resolve, reject })
            post({ s: name, k: 'req', i: id, m: method, p: params }, peerId).catch((error) => {
              if (pending.delete(id))
                reject(error instanceof Error ? error : new Error(String(error)))
            })
          })
        },
        notify(method, params, peers) {
          if (!closed)
            postOrLog({ s: name, k: 'ntf', m: method, p: params }, peers)
        },
        onRequest: (method, handler) => register(requestHandlers, name, method, handler),
        onNotify: (method, handler) => register(notifyHandlers, name, method, handler),
      }
      services.set(name, service)
    }
    return service
  }

  return {
    getService,
    receive,
    /** Fail requests waiting on participants who are no longer connected. */
    peersChanged(peers: readonly string[]) {
      rejectWhere(request => !peers.includes(request.peerId), 'The participant left the session.')
    },
    close() {
      closed = true
      rejectWhere(() => true, 'The session has ended.')
      requestHandlers.clear()
      notifyHandlers.clear()
    },
  }
}
