'use client'

import { useEffect, type ReactNode } from 'react'
import { SetupGate } from './setup/SetupWizard'
import { AppFrame } from './shell/AppFrame'

/** Acesso direto sem exigência de chave */
export function AuthGate({ children, onAuth }: { children: ReactNode; onAuth: (v: boolean) => void }) {
  useEffect(() => {
    onAuth(true)
  }, [onAuth])

  return (
    <>
      <AppFrame>{children}</AppFrame>
      <SetupGate />
    </>
  )
}
