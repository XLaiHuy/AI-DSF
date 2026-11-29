import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLoanRateEvidence } from './index.mjs'

const source = { institutionCode: 'VCB', institutionType: 'BANK', sourceUrl: 'https://www.vietcombank.com.vn/' }

test('keeps the rate right after a financing limit and ignores subsequent limits and fees', () => {
  const passage = 'Tài trợ đến 85% giá trị nhà, lãi suất từ 6,5%/năm, hạn mức đến 70%, phí trả nợ trước hạn 2%.'
  const [proposal, ...rest] = parseLoanRateEvidence(passage, source)
  assert.equal(rest.length, 0)
  assert.deepEqual(proposal.rateRange, { minPct: '6.5', maxPct: '6.5' })
  assert.equal(proposal.rateUnit, 'YEAR')
  assert.equal(proposal.evidenceQuote, passage)
  assert.deepEqual(proposal.feeMentionsJson, ['phí trả nợ trước hạn 2%'])
})

test('reads both forms of percentage ranges and flags only rates above the cap', () => {
  for (const range of ['32%-45%', '32–45%']) {
    const [proposal] = parseLoanRateEvidence(`Lãi suất ${range}/năm`, source)
    assert.deepEqual(proposal.rateRange, { minPct: '32', maxPct: '45' })
    assert.deepEqual(proposal.anomalyFlagsJson, [])
  }
  const [bank] = parseLoanRateEvidence('Lãi suất 3,751%/tháng', source)
  const [company] = parseLoanRateEvidence('Lãi suất 5,4167%/tháng', { ...source, institutionCode: 'FEC', institutionType: 'FINANCE_COMPANY' })
  assert.deepEqual(bank.anomalyFlagsJson, ['ANOMALY_REVIEW_REQUIRED'])
  assert.deepEqual(company.anomalyFlagsJson, ['ANOMALY_REVIEW_REQUIRED'])
})

test('records explicit schedule evidence and flags unresolved units', () => {
  const [proposal] = parseLoanRateEvidence('Lãi suất 12%, trả gốc đều, tính lãi theo ngày thực tế/365.', source)
  assert.equal(proposal.detectedCalcMethod, 'DECLINING_PRINCIPAL')
  assert.equal(proposal.detectedInterestBasis, 'ACTUAL_365')
  assert.deepEqual(proposal.anomalyFlagsJson, ['RATE_UNIT_UNCLEAR'])
})
