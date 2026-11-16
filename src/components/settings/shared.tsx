'use client'

import type { ReactNode } from 'react'
import { Card, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconCheck } from '@tabler/icons-react'

export const ok = (m: string) => notifications.show({ color: 'teal', icon: <IconCheck size={16} />, message: m })
export const fail = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

export function Section({ title, desc, children, tour }: { title: string; desc?: string; children: ReactNode; tour?: string }) {
  return (
    <Card withBorder padding="md" radius="md" data-tour={tour}>
      <Stack gap="sm">
        <div>
          <Text fw={600}>{title}</Text>
          {desc && (
            <Text size="xs" c="dimmed">
              {desc}
            </Text>
          )}
        </div>
        {children}
      </Stack>
    </Card>
  )
}
