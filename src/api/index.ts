import type * as Y from 'yjs'
import type { Connection } from '../sync/connection'
import type { UserInfo } from '../ui/users'
import type { P2PLiveShareApi, Participant, Session } from './types'
import { onScopeDispose, useEventEmitter, watch } from 'reactive-vscode'
import { CustomUriScheme } from '../fs/provider'
import { useActiveSession } from '../session'
import { createServiceHub } from './services'

export type { P2PLiveShareApi, Participant, Service, Session } from './types'

/** Extension services for one session. Call inside the session's scope. */
export function useSessionServices(connection: Connection, hostId: string) {
  const [send, recv] = connection.makeAction<Uint8Array>('ext')
  const hub = createServiceHub({ selfId: connection.selfId, send }, hostId)
  recv((data, peerId) => hub.receive(data, peerId))
  watch(connection.peers, peers => hub.peersChanged(peers))
  onScopeDispose(() => hub.close())
  return hub
}

interface SessionState {
  role: 'host' | 'guest'
  hostId: string
  connection: Connection
  doc: Y.Doc
  services: ReturnType<typeof useSessionServices>
}

/** The value `activate` returns, i.e. the extension's `exports`. */
export function useExtensionApi(): P2PLiveShareApi {
  const { state } = useActiveSession()
  const changed = useEventEmitter<Session | undefined>()
  let current: Session | undefined

  watch(state, (session) => {
    current = session ? session.scope.run(() => createSession(session)) : undefined
    changed.fire(current)
  })

  return {
    apiVersion: 1,
    get session() {
      return current
    },
    onDidChangeSession: changed.event,
  }
}

function createSession(state: SessionState): Session {
  const { connection, role } = state
  const users = state.doc.getMap<UserInfo>('users')

  // A participant is listed once it has announced itself, so it always has a name.
  const list = (): Participant[] => connection.peers.value
    .filter(id => id !== connection.selfId && users.has(id))
    .map(id => ({ id, name: users.get(id)!.name }))

  let peers = list()
  const peersChanged = useEventEmitter<readonly Participant[]>()
  const update = () => {
    const next = list()
    if (next.length !== peers.length || next.some((p, i) => p.id !== peers[i].id || p.name !== peers[i].name)) {
      peers = next
      peersChanged.fire(peers)
    }
  }
  watch(connection.peers, update)
  users.observe(update)
  onScopeDispose(() => users.unobserve(update))

  return {
    role,
    id: connection.config.roomId,
    hostId: state.hostId,
    get self() {
      return { id: connection.selfId, name: users.get(connection.selfId)?.name ?? '' }
    },
    get peers() {
      return peers
    },
    onDidChangePeers: peersChanged.event,
    getService: name => state.services.getService(name),
    toSharedUri: role === 'host'
      ? uri => connection.toTrackUri(uri) ?? undefined
      : uri => uri.scheme === CustomUriScheme ? uri : undefined,
    toLocalUri: role === 'host'
      ? (uri) => {
          try {
            return connection.toHostUri(uri)
          }
          catch {
            return undefined
          }
        }
      : uri => uri.scheme === CustomUriScheme ? uri : undefined,
  }
}
