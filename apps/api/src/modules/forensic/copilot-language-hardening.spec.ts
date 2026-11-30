import { describe, expect, it } from 'vitest'
import { maskPii } from '../../common/pii-masker'
import { proposeCopilotAction } from './copilot-actions'
import { copilotAmounts, copilotBankCodes } from './copilot-input'
import { extractUserMemories } from './user-memory.service'
import { normalizeColloquialMoney } from './vn-colloquial-money'

describe('Vietnamese financial language and privacy', () => {
  it.each(['50m2', '50m²', '100 m', '7 lít xăng'])('preserves the measurement %s', measurement => {
    expect(normalizeColloquialMoney(measurement)).toBe(measurement)
    expect(copilotAmounts(`Mua căn hộ ${measurement} giá 2 tỷ`, 'LOAN', {}).amount).toBe('2000000000')
  })

  it.each([['2,5 củ', '2500000'], ['1.5 tỏi', '1500000000'], ['2,5 chai', '2500000'], ['1,5m', '1500000']])
    ('parses decimal colloquial money %s', (spoken, amount) => {
      expect(copilotAmounts(`Tôi muốn vay ${spoken} trong 18 tháng`, 'LOAN', {}).amount).toBe(amount)
    })

  it('keeps a negative rate preference and discards a separate denied income assertion', () => {
    expect(extractUserMemories('Không thích lãi thả nổi. Không phải lương 45tr.')).toEqual([
      expect.objectContaining({ category: 'PREFERENCE', summaryText: 'Không thích lãi thả nổi' }),
    ])
    expect(extractUserMemories('không muốn vay VPBank')).toEqual([
      expect.objectContaining({ category: 'CONSTRAINT', summaryText: 'không muốn vay VPBank' }),
    ])
    expect(proposeCopilotAction('Cập nhật hồ sơ, không phải lương 45tr')).toBeUndefined()
  })

  it('carries exclusions through comma-delimited lender names only', () => {
    expect(copilotBankCodes('không vay ACB, VPBank')).toEqual({ includeBanks: [], excludeBanks: ['ACB', 'VPB'] })
    expect(copilotBankCodes('không vay ACB, muốn vay VPBank')).toEqual({ includeBanks: ['VPB'], excludeBanks: ['ACB'] })
  })

  it.each(['VCB', 'BIDV', 'CTG', 'TCB', 'MBB', 'ACB', 'VIB', 'VPB', 'TPB', 'Sacombank', 'Agribank',
    'HDBank', 'OCB', 'MSB', 'SHB', 'Eximbank', 'LPBank', 'SeABank'])('masks an eight-digit account following %s', bank => {
    expect(maskPii(bank + ' 78294651', true)).toBe(bank + ' [ĐÃ CHE]')
  })

  it.each(['0236 345 6789', '012-345-678-901', '1234 5678 9012 3456', '1234-5678-9012-3456'])
    ('masks delimited personal data %s', value => {
      expect(maskPii(value, true)).toBe('[ĐÃ CHE]')
    })

  it.each(['BIDV 78294651 đồng', '012 345 678 901 VND', '1234 5678 9012 3456 ₫', '3000000000 đồng'])
    ('preserves a labelled currency amount %s', value => {
      expect(maskPii(value, true)).toBe(value)
    })
})
