import { EventEmitter } from 'node:events'
import type { RealtimeMsg } from '@shared/types'

/** barramento interno: o WebSocket escuta e avisa a interface de que "algo mudou" */
export const bus = new EventEmitter()
export const emit = (m: RealtimeMsg) => bus.emit('rt', m)
