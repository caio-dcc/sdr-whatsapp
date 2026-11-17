'use client'

import type { ComponentProps } from 'react'
import { Input, SegmentedControl, Select } from '@mantine/core'

type Item = { value: string; label: string; disabled?: boolean }
type Props = Omit<ComponentProps<typeof Select>, 'data' | 'value' | 'onChange'> & {
  data: (Item | string)[]
  value: string | null
  onChange: (v: string | null) => void
  /** mantém o Select mesmo com poucas opções (rótulos longos / lista dinâmica) */
  forceSelect?: boolean
}

/** acima disso os botões não cabem lado a lado: cai para o Select (com busca) */
const MAX_SEGMENTS = 4

/** seletor de poucas opções = SegmentedControl; lista longa = Select. `clearable` vira a opção "Todos". */
export function OptionPicker({ data: raw, value, onChange, forceSelect, label, error, disabled, clearable, placeholder, size, flex, w, miw, mt, required, 'aria-label': ariaLabel, ...rest }: Props) {
  const data: Item[] = raw.map((d) => (typeof d === 'string' ? { value: d, label: d } : d))
  const small = !forceSelect && data.length > 0 && data.length <= MAX_SEGMENTS && !rest.searchable
  if (!small) {
    return <Select data={data} value={value} onChange={(v) => onChange(v == null ? null : String(v))} label={label} error={error} disabled={disabled} clearable={clearable} placeholder={placeholder} size={size} flex={flex} w={w} miw={miw} mt={mt} required={required} aria-label={ariaLabel} allowDeselect={false} {...rest} />
  }
  const items = clearable ? [{ value: '', label: 'Todos' }, ...data] : data
  return (
    <Input.Wrapper label={label} error={error} required={required} flex={flex} w={w} miw={miw} mt={mt}>
      <SegmentedControl fullWidth size={size === 'xs' ? 'xs' : 'sm'} aria-label={ariaLabel} disabled={disabled} data={items.map((i) => ({ value: i.value, label: i.label, disabled: i.disabled }))} value={value ?? ''} onChange={(v) => onChange(v === '' ? null : v)} />
    </Input.Wrapper>
  )
}
