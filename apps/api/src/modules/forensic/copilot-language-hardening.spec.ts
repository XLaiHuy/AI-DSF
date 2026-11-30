import { describe, expect, it } from 'vitest'
import { maskPii } from '../../common/pii-masker'
import { proposeCopilotAction } from './copilot-actions'
import { copilotAmounts, copilotBankCodes, copilotIntent, copilotRefinanceRates, segmentClausesByIntent } from './copilot-input'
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

  it.each([
    'Cập nhật hồ sơ, không thích lãi thả nổi và không phải lương 45tr',
    'Cập nhật hồ sơ, tôi không muốn gửi tiết kiệm 100 triệu',
  ])('does not propose a profile value denied in %s', message => {
    expect(proposeCopilotAction(message)).toBeUndefined()
  })

  it('keeps a market-rate question after a savings request', () => {
    expect(segmentClausesByIntent('Gửi tiết kiệm 500tr 12 tháng và lãi suất mới nhất là bao nhiêu?').map(clause => clause.intent))
      .toEqual(['SAVINGS', 'RADAR'])
  })

  it('attaches the current rate and exit fee to the same refinance request', () => {
    const clauses = segmentClausesByIntent('Tái cấp vốn dư nợ 500 triệu 24 tháng, lãi suất hiện tại là 12%/năm, phí tất toán 2%')
    expect(clauses.map(item => item.intent)).toEqual(['REFINANCE'])
    expect(copilotRefinanceRates(clauses[0].text)).toMatchObject({ rate: '12', exitFee: '2' })
  })

  it('does not propose an existing loan with a denied principal', () => {
    expect(proposeCopilotAction('Ghi vào sổ vay, đang trả góp 24 tháng, lãi suất hiện tại 10%/năm, phí tất toán 2%, không vay 100 triệu')).toBeUndefined()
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

  it('routes loan calculation questions mentioning hôm nay + lãi suất ngân hàng to LOAN or SAFE_LOAN_LIMIT instead of RADAR_NEWS_TODAY', () => {
    expect(copilotIntent('Hôm nay tôi muốn vay 100 triệu trong 36 tháng theo lãi suất ngân hàng thì trả bao nhiêu?')).toBe('LOAN')
    expect(copilotIntent('Hôm nay tôi có thể vay tối đa bao nhiêu theo lãi suất ngân hàng?')).toBe('SAFE_LOAN_LIMIT')
    expect(copilotIntent('Hôm nay có tin gì nóng về lãi suất ngân hàng và lừa đảo?')).toBe('RADAR_NEWS_TODAY')
  })

  it.each([
    ['012345678901 đã xác nhận', '012345678901'],
    ['BIDV 78294651 đang hoạt động', '78294651'],
    ['Điện thoại: (+84) 912 345 678', '(+84) 912 345 678'],
    ['Điện thoại: (024) 1234 5678', '(024) 1234 5678'],
    ['CCCD ０１２３４５６７８９０１', '０１２３４５６７８９０１'],
    ['TK: 1234567', '1234567'],
    ['STK=1234567', '1234567'],
    ['Số tài khoản: 1234567', '1234567'],
  ])('masks personal data in %s', (message, identifier) => {
    expect(maskPii(message)).not.toContain(identifier)
    expect(maskPii(message, true)).toContain('[ĐÃ CHE]')
  })
})
