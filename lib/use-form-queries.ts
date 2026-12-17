'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getMyForm,
  listMyForms,
  startMyForm,
  submitFormResponse,
  type FormAnswers,
} from '@/services/forms'

export const formKeys = {
  all: ['forms'] as const,
  mine: (uid: string) => [...formKeys.all, 'mine', uid] as const,
  detail: (uid: string, formId: string) => [...formKeys.all, 'detail', uid, formId] as const,
}

// uid ຢູ່ໃນ key ເພື່ອບໍ່ໃຫ້ cache ຂອງບັນຊີກ່ອນຄ້າງເມື່ອປ່ຽນຜູ້ໃຊ້ໃນເຄື່ອງດຽວກັນ
// month "YYYY-MM" → ສະເພາະເດືອນນັ້ນ (ໜ້າ forms); ບໍ່ສົ່ງ = ທຸກເດືອນ (badge / attendance ນັບຟອມຄ້າງຕອບ).
// key ຢູ່ໃຕ້ formKeys.mine(uid) — invalidate mine(uid) ກໍ refresh ທຸກເດືອນ
export function useMyForms(uid: string | undefined, month?: string) {
  return useQuery({
    queryKey: month ? [...formKeys.mine(uid ?? ''), month] : formKeys.mine(uid ?? ''),
    queryFn: () => listMyForms(month),
    enabled: !!uid,
  })
}

export function useMyForm(uid: string | undefined, formId: string | null) {
  return useQuery({
    queryKey: formKeys.detail(uid ?? '', formId ?? ''),
    queryFn: () => getMyForm(formId!),
    enabled: !!uid && !!formId,
    retry: false,
  })
}

export function useSubmitFormResponse(uid: string | undefined, formId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ answers, auto }: { answers: FormAnswers; auto?: boolean }) =>
      submitFormResponse(formId, answers, auto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: formKeys.mine(uid ?? '') })
      queryClient.invalidateQueries({ queryKey: formKeys.detail(uid ?? '', formId) })
    },
  })
}

// ກົດ "ເລີ່ມຕອບ" (ຟອມຈັບເວລາ) → ໂຫຼດຟອມໃໝ່ ເພື່ອໄດ້ຄຳຖາມ ແລະ ເວລາໝົດ
export function useStartMyForm(uid: string | undefined, formId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => startMyForm(formId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: formKeys.detail(uid ?? '', formId) }),
  })
}
