import type { Disposable, Event, Uri } from 'vscode'

// The API other extensions get from
//   await vscode.extensions.getExtension('kermanx.p2p-live-share')?.activate()
// This file only depends on `vscode` types, so it can be copied as is.

export interface P2PLiveShareApi {
  readonly apiVersion: 1
  /** The session this window is in, or undefined. */
  readonly session: Session | undefined
  readonly onDidChangeSession: Event<Session | undefined>
}

export interface Session {
  readonly role: 'host' | 'guest'
  /** Identifies the session; the same for every participant. */
  readonly id: string
  readonly hostId: string
  /** This participant, as the others see it. */
  readonly self: Participant
  /** Everyone else in the session. */
  readonly peers: readonly Participant[]
  readonly onDidChangePeers: Event<readonly Participant[]>

  /**
   * A named service for exchanging requests and notifications with the other
   * participants. Each participant's extension gets its own end by calling
   * this with the same name. Valid until the session ends.
   */
  getService: (name: string) => Service

  /**
   * Converts a local URI to the form other participants can open, or
   * undefined if it is not shared. On guests, URIs are already shared.
   */
  toSharedUri: (uri: Uri) => Uri | undefined
  /**
   * Converts a shared URI to the one this window opens. On the host this is a
   * URI of the host's file system; on guests, URIs are already local.
   */
  toLocalUri: (uri: Uri) => Uri | undefined
}

export interface Participant {
  readonly id: string
  readonly name: string
}

export interface Service {
  /**
   * Sends a request to one participant (the host by default) and resolves
   * with its handler's result. Rejects if that participant has no handler,
   * the handler throws, the participant leaves, or the session ends.
   */
  request: (method: string, params?: unknown, peerId?: string) => Promise<unknown>
  /** Notifies other participants: all of them by default. */
  notify: (method: string, params?: unknown, peerIds?: string | string[]) => void
  /** Handles requests from other participants. One handler per method. */
  onRequest: (method: string, handler: (params: unknown, sender: string) => unknown) => Disposable
  /** Handles notifications from other participants. One handler per method. */
  onNotify: (method: string, handler: (params: unknown, sender: string) => void) => Disposable
}
