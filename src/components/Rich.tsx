import { Fragment } from 'react'
import { Text } from '@mantine/core'
import { cleanSummary } from '@shared/summary'

/** **negrito** (e *negrito* solto) → <b>; remove títulos repetidos da síntese. Uma linha por parágrafo. */
export function Rich({ text, size = 'sm', c }: { text: string; size?: 'xs' | 'sm'; c?: string }) {
  return (
    <>
      {cleanSummary(text).split('\n').map((line, i) => (
        <Text key={i} size={size} c={c} lh={1.45}>
          {line.split(/\*{1,2}([^*]+?)\*{1,2}/g).map((p, k) => (k % 2 ? <b key={k}>{p}</b> : <Fragment key={k}>{p}</Fragment>))}
        </Text>
      ))}
    </>
  )
}
