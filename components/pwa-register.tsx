'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'

// Module-level — captures prompt even before component mounts
let deferredPrompt: Event | null = null

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferredPrompt = e
    window.dispatchEvent(new CustomEvent('pwa-prompt-ready'))
  })
}

export function getDeferredPrompt() {
  return deferredPrompt
}

export function clearDeferredPrompt() {
  deferredPrompt = null
}

export function PWARegister() {
  useEffect(() => {
    window.addEventListener('error', (e) => {
      if (e.message?.includes('ChunkLoadError') || e.message?.includes('Failed to fetch dynamically imported module')) {
        window.location.reload()
      }
    })
    window.addEventListener('unhandledrejection', (e) => {
      if (String(e.reason).includes('ChunkLoadError') || String(e.reason).includes('Failed to fetch dynamically imported module')) {
        window.location.reload()
      }
    })
  }, [])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    // Dev: no service worker. sw.js serves /_next/static/ cache-first, and dev
    // chunk names don't change when the code does, so an edited module kept
    // running its old cached copy (e.g. "getOffsiteEditBlock is not a
    // function" after the export was added). Remove any SW + caches left over
    // from an earlier dev session. Production chunks are content-hashed.
    if (process.env.NODE_ENV !== 'production') {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {})
      if ('caches' in window) {
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => {})
      }
      return
    }

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Detect new SW waiting → prompt user to update
        reg.addEventListener('updatefound', () => {
          const newSW = reg.installing
          if (!newSW) return

          newSW.addEventListener('statechange', () => {
            if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
              toast('ມີອັບເດດໃໝ່', {
                description: 'ກົດເພື່ອໂຫຼດໜ້າໃໝ່',
                action: {
                  label: 'ອັບເດດ',
                  onClick: () => {
                    newSW.postMessage('SKIP_WAITING')
                    window.location.reload()
                  },
                },
                duration: Infinity,
              })
            }
          })
        })
      })
      .catch((err) => console.error('[SW] registration failed:', err))
  }, [])

  return null
}
