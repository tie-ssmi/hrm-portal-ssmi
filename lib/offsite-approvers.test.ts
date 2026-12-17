import { describe, expect, test } from 'vitest'

import { getRequiredApprovers, isLpbRequestDoc } from './offsite-form-types'

const three = ['departmentHead', 'hr', 'manager']
const two = ['departmentHead', 'hr']

describe('getRequiredApprovers', () => {
  test('OT is 3 steps for every branch', () => {
    expect(getRequiredApprovers('OVERTIME', false)).toEqual(three)
    expect(getRequiredApprovers('OVERTIME', true)).toEqual(three)
  })

  test('other types keep the old chains', () => {
    expect(getRequiredApprovers('GENERAL', false)).toEqual(two)
    expect(getRequiredApprovers('GENERAL', true)).toEqual(three)
    expect(getRequiredApprovers('AUDIT', false)).toEqual(two)
    expect(getRequiredApprovers('AUDIT', true)).toEqual(['departmentHead', 'manager'])
  })
})

describe('isLpbRequestDoc', () => {
  test('reads requesterLpb when the doc has it', () => {
    expect(isLpbRequestDoc({ requesterLpb: false, requiredApprovers: three })).toBe(false)
    expect(isLpbRequestDoc({ requesterLpb: true, requiredApprovers: two })).toBe(true)
  })

  test('older docs: a manager step means LPB', () => {
    expect(isLpbRequestDoc({ requiredApprovers: three })).toBe(true)
    expect(isLpbRequestDoc({ requiredApprovers: two })).toBe(false)
    expect(isLpbRequestDoc({})).toBe(false)
  })
})
