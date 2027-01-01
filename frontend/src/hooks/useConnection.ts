import { useSyncExternalStore } from 'react'
import { getConnection, onConnectionChange, type Connection } from '../services/connection'

export function useConnection(): Connection {
  return useSyncExternalStore(onConnectionChange, getConnection)
}
