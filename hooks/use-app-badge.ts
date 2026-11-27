'use client'

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { useNotifications } from '@/components/NotificationProvider'
import { useAuth } from '@/lib/auth-context'
import { formKeys, useMyForms } from '@/lib/use-form-queries'

// ເລກເທິງໄອຄອນແອັບ (Badging API) = ສິ່ງທີ່ຜູ້ໃຊ້ຕ້ອງເຮັດ:
//   ຄຳຂໍລາພັກ/ອອກນອກສະຖານທີ່ ທີ່ລໍຖ້າຂ້ອຍອະນຸມັດ (ຕົວດຽວກັບ badge ໃນ nav, real-time)
//   + ແບບຟອມທີ່ເປີດຢູ່ ແຕ່ຍັງບໍ່ໄດ້ສົ່ງ.
// ອັບເດດສະເພາະຕອນແອັບເປີດຢູ່ (ໄລຍະ 1). iOS 16.4+ ສະແດງໄດ້ສະເພາະ PWA ທີ່ຕິດຕັ້ງ
// ໄວ້ໜ້າຈໍຫຼັກ ແລະ ອະນຸຍາດແຈ້ງເຕືອນແລ້ວ; ເຄື່ອງທີ່ບໍ່ຮອງຮັບ → ບໍ່ເຮັດຫຍັງ.

type BadgeNavigator = Navigator & {
  setAppBadge?: (contents?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

export function setAppBadgeCount(count: number) {
  if (typeof navigator === 'undefined') return
  const nav = navigator as BadgeNavigator
  if (!nav.setAppBadge || !nav.clearAppBadge) return
  const p = count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge()
  // ປະຕິເສດໄດ້ ເຊັ່ນ ຍັງບໍ່ອະນຸຍາດແຈ້ງເຕືອນ — ບໍ່ສຳຄັນ
  p?.catch(() => {})
}

export function useAppBadge() {
  const { firebaseUser } = useAuth()
  const uid = firebaseUser?.uid
  const { notifications } = useNotifications()
  const { data: forms } = useMyForms(uid)
  const queryClient = useQueryClient()

  const pendingFormCount = (forms ?? []).filter(
    (f) => f.status === 'open' && !f.submittedAt,
  ).length
  const count = uid ? notifications.length + pendingFormCount : 0

  useEffect(() => {
    setAppBadgeCount(count)
  }, [count])

  // ກັບມາເປີດແອັບ (ຈາກ background) → ດຶງລາຍການແບບຟອມໃໝ່ຖ້າເກົ່າເກີນ staleTime.
  // ຄຳຂໍອະນຸມັດເປັນ onSnapshot ຢູ່ແລ້ວ ບໍ່ຕ້ອງດຶງໃໝ່.
  useEffect(() => {
    if (!uid) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      queryClient.refetchQueries({ queryKey: formKeys.mine(uid), stale: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [uid, queryClient])
}
