import { amortizeLoan, effectiveLoanApr, effectiveLoanEarFromApr, flatRateLoan } from '@fincopilot/financial-math'
import type { ForensicGuidance } from '@fincopilot/shared-types'
import Decimal from 'decimal.js'
import { hasSuspiciousContext } from './complexity-router'
import { amountToken, copilotAmounts, rateToken, termToken } from './copilot-input'
import { normalizeVietnamese } from './data/trusted-institutions'
import { hasConcreteFinancialEvidence } from './forensic-prompt-guard'
import { formatCaseAmount } from './payment-qr-description'

const manual = { label: 'Mở Tự nhập so sánh', href: '/survey?mode=manual' }
const comparison = /\bgoi a\b.+\bgoi b\b.+\b(?:goi nao|ben nao) re hon\b/
const quoteQuestion = /\b(?:moi thang (?:phai )?tra bao nhieu|apr (?:thuc te )?(?:la )?bao nhieu)\b/
const directLoan = /^(?:(?:neu|gia su|vi du) )?(?:(?:toi|minh|em|anh|chi) )?(?:(?:dinh|muon) )?vay (?:tien )?\d/

export function copilotLoanQuote(raw: string): Omit<ForensicGuidance, 'type'> | undefined {
  const plain = normalizeVietnamese(raw)
  const remainder = raw.replace(amountToken, ' ').replace(rateToken, ' ').replace(termToken, ' ')
  if (hasConcreteFinancialEvidence(remainder) || hasSuspiciousContext(plain) ||
    /\b(?:ben cho vay|ben kia|ho so|hop dong|yeu cau|giai ngan|tin nhan|qr|otp|link|duong dan|tai khoan|dat coc|lua dao)\b/.test(plain)) return

  if (comparison.test(plain)) {
    const term = /\b(?:trong|ky han|tra gop) (?:vong )?\d+ (?:thang|nam)\b/.test(plain)
    const principal = /\b(?:vay|tien goc) \d/.test(plain) && Boolean(raw.match(amountToken))
    return {
      intent: 'NEEDS_DETAILS',
      message: 'Gói rẻ hơn phụ thuộc vào tiền gốc, kỳ hạn, cách tính lãi và thời điểm thu phí. ' +
        (!principal || !term ? `Bạn dự định vay ${!principal && !term ? 'bao nhiêu và trong bao lâu' : !principal ? 'bao nhiêu' : 'trong bao lâu'}?` :
          'Nhập cùng số tiền và kỳ hạn cho hai gói, sau đó đối chiếu tổng tiền phải trả và APR.'),
      cta: manual,
    }
  }
  if (!directLoan.test(plain) || !quoteQuestion.test(plain) ||
    /\b(?:phi|bao hiem|tha noi|uu dai|tang|giam|doi lai)\b/.test(plain.replace(/du no giam dan/g, ''))) return

  const { amount, term } = copilotAmounts(raw, 'LOAN', {})
  const rates = [...raw.matchAll(rateToken)]
  if (!amount || !term || rates.length !== 1 || new Decimal(amount).lte(0)) return
  const rate = rates[0]
  if (/[-−–]\s*$/u.test(raw.slice(0, rate.index))) return
  const rateUnit = normalizeVietnamese(raw.slice(rate.index + rate[0].indexOf('%') + 1))
  const unit = rateUnit.match(/^(?:(?:moi|mot|theo) )?(nam|thang)\b/)?.[1]
  if (!unit) return
  const annual = new Decimal(rate[0].split('%')[0].trim().replace(',', '.')).mul(unit === 'thang' ? 12 : 1)
  if (annual.gt(1000)) return

  const flat = /\blai (?:suat )?phang\b/.test(plain)
  const equalPrincipal = !flat && /\b(?:tra (?:tien )?goc deu|goc co dinh)\b/.test(plain)
  const loan = flat ? flatRateLoan(amount, 0, annual.div(12), term)
    : amortizeLoan(amount, annual, term, equalPrincipal ? 'DECLINING_PRINCIPAL' : 'REDUCING_BALANCE')
  const apr = 'effectiveAprPct' in loan ? loan.effectiveAprPct : effectiveLoanApr(amount, loan.schedule)
  const ear = 'effectiveEarPct' in loan ? loan.effectiveEarPct : effectiveLoanEarFromApr(apr)
  const percent = (value: string) => new Decimal(value).toFixed(2).replace('.', ',') + '%'
  return {
    intent: 'FINANCIAL_EDUCATION',
    message: `Vay ${formatCaseAmount(amount)} trong ${term} tháng, bạn trả khoảng ${formatCaseAmount(loan.monthlyPaymentVnd)} ${equalPrincipal ? 'tháng đầu' : 'mỗi tháng'}. ` +
      `APR khoảng ${percent(apr)}/năm và EAR khoảng ${percent(ear)}/năm. ` +
      (flat ? 'Lãi phẳng tính trên tiền gốc ban đầu. ' : equalPrincipal
        ? 'Tiền gốc trả đều và tiền lãi giảm theo dư nợ còn lại. '
        : 'Mô phỏng trả góp đều, lãi cố định tính trên dư nợ còn lại. ') +
      'Kết quả giả định trả hằng tháng và chưa tính phí hoặc bảo hiểm.',
    cta: manual,
    extractedSlots: { amountVnd: amount, termMonths: term, domain: 'LOAN' },
  }
}
