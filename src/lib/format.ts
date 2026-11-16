import dayjs from 'dayjs'
import 'dayjs/locale/pt-br'
import relativeTime from 'dayjs/plugin/relativeTime'

dayjs.extend(relativeTime)
dayjs.locale('pt-br')

export const ago = (ts: number) => dayjs(ts).fromNow()
export const hm = (ts: number) => dayjs(ts).format('HH:mm')
export const dm = (ts: number) => dayjs(ts).format('DD/MM HH:mm')
export const fullDay = (ts: number) => dayjs(ts).format('dddd, DD [de] MMMM')

/** +5531999991234 → +55 (31) 99999-1234 */
export function phoneFmt(p: string | null | undefined) {
  if (!p) return '—'
  const d = p.replace(/\D/g, '')
  const m = /^55(\d{2})(9?\d{4})(\d{4})$/.exec(d)
  return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : `+${d}`
}

export { dayjs }
