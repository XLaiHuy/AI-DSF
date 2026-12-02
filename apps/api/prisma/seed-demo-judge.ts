import { AuthLoginSchema, type ForensicAuditResponse } from '@fincopilot/shared-types'
import type { Prisma, PrismaClient } from '@prisma/client'
import { stableUuid } from '../src/common/stable-uuid'
import { calculateLoanScheduleBreakdown } from '../src/modules/forensic/cashflow-loan.engine'
import { hashPassword, verifyPassword } from '../src/modules/profile-auth/password'

const demoId = (record: string) => stableUuid(`demo-judge:${record}`)
const userId = demoId('user')
const claimedEntityName = 'Công ty Tài chính ABC'
const rateClause = 'Lãi phẳng 0,9%/tháng, tính theo tháng trên dư nợ ban đầu.'
const feeClause = 'Phí thu trước 5.000.000 đồng, trừ khi giải ngân.'
const penaltyClause = 'Phí tất toán trước hạn 3% dư nợ gốc.'
const error102 = 'Khoản vay bị đóng băng vì lỗi 102.'
const qrFee = 'Chuyển 2.000.000 đồng phí giải ngân qua VietQR để mở khóa khoản vay.'
const reportMeta = { llmProvider: null, degradedMode: false }

type DemoFinding = Omit<ForensicAuditResponse['findings'][number], 'matchedIndicatorId'>

async function upsertAudit(tx: Prisma.TransactionClient, name: string,
  fields: Omit<Prisma.ForensicAuditUncheckedCreateInput, 'id' | 'userId'>, findings: DemoFinding[]) {
  const id = demoId(`audit:${name}`)
  await tx.forensicAudit.upsert({ where: { id, userId }, create: { id, userId, ...fields }, update: fields })
  for (const finding of findings) {
    const findingId = demoId(`audit:${name}:${finding.ruleCode}`)
    await tx.forensicFinding.upsert({
      where: { id: findingId, auditId: id }, create: { id: findingId, auditId: id, ...finding }, update: finding,
    })
  }
}

async function seedDemoAudits(tx: Prisma.TransactionClient, profileId: string) {
  const qrAuditId = demoId('audit:loi-102')
  const qrId = demoId('audit:loi-102:qr')
  const qrDate = new Date('2026-11-26T03:00:00Z')
  await upsertAudit(tx, 'loi-102', {
    profileId, claimedEntityName, inputChannels: ['TEXT', 'VIETQR_IMAGE'],
    rawTextMasked: `${error102} ${qrFee}`,
    extractedClaimsJson: {
      mathBreakdown: null, handoffPayload: null, meta: reportMeta,
      immediateActions: ['Dừng chuyển tiền và lưu lại tin nhắn.', 'Đối chiếu bên cho vay qua kênh chính thức.'],
      qrMetadata: { [qrId]: { qrScheme: 'VIETQR_NAPAS', providerLabel: 'VietQR · mẫu tổng hợp', currencyCode: 'VND', countryCode: 'VN' } },
    },
    riskScore: 92, verdictLevel: 'HIGH_RISK', deterministicOverride: true,
    aiExplanationText: 'Báo lỗi 102 rồi yêu cầu chuyển phí giải ngân qua VietQR là dấu hiệu rủi ro cao. Hãy dừng giao dịch và xác minh bên cho vay qua kênh chính thức.',
    llmProvider: 'deterministic', createdAt: qrDate, sourceFilesPurgedAt: qrDate,
  }, [
    { ruleCode: 'RULE_02_ERROR_102_FREEZE_TRAP', severity: 'CRITICAL', scoreImpact: 90,
      title: 'Kịch bản lỗi 102', description: 'Tin nhắn viện lỗi kỹ thuật để thúc ép người vay nộp tiền.', evidenceQuote: error102 },
    { ruleCode: 'RULE_01_UPFRONT_FEE_QR', severity: 'CRITICAL', scoreImpact: 85,
      title: 'Yêu cầu chuyển phí giải ngân qua VietQR', description: 'Người vay bị yêu cầu trả tiền trước để mở khóa khoản vay.', evidenceQuote: qrFee },
  ])
  const qr = { rawQrString: '[MÃ VIETQR MẪU ĐÃ CHE]', accountNumberMasked: '***000', serviceCode: 'QRIBFTTA',
    qrAmountVnd: '2000000', purposeText: 'Phí giải ngân', crcValid: true }
  await tx.forensicQrPayload.upsert({ where: { id: qrId, auditId: qrAuditId },
    create: { id: qrId, auditId: qrAuditId, ...qr }, update: qr })

  const termMonths = 12
  const mathBreakdown = calculateLoanScheduleBreakdown({
    principalNominalVnd: '50000000', upfrontFeeVnd: '5000000', termMonths, repaymentMethod: 'FLAT',
    ratePhases: [{ fromMonth: 1, toMonth: termMonths, monthlyRatePct: '0.9', evidenceQuote: rateClause }],
  })
  if (!mathBreakdown || mathBreakdown.effectiveAprPct !== '40.2398') throw new Error('Invalid judge demo contract cash flow.')
  const contractDate = new Date('2026-11-27T03:00:00Z')
  await upsertAudit(tx, 'lai-phang', {
    profileId, claimedEntityName, inputChannels: ['TEXT'],
    rawTextMasked: `Khoản vay 50.000.000 đồng trong 12 tháng. ${rateClause} ${feeClause} ${penaltyClause}`,
    extractedClaimsJson: {
      mathBreakdown, handoffPayload: { suggestedAmountVnd: mathBreakdown.principalNominalVnd, suggestedTermMonths: termMonths },
      immediateActions: ['Yêu cầu bảng dòng tiền và biểu phí.', 'So sánh với phương án vay từ tổ chức được cấp phép.'],
      meta: reportMeta, repaymentMethod: 'FLAT', quotedRateBasis: 'ANNUAL', contractLenderType: 'UNLICENSED',
      extractedContractTerms: {
        inTermAnnualRatePct: { value: '10.8', evidenceQuote: rateClause },
        interestBasis: { value: 'MONTHLY_12', evidenceQuote: rateClause },
        earlySettlementFeePct: { value: '3', evidenceQuote: penaltyClause },
      },
    },
    principalNominalVnd: mathBreakdown.principalNominalVnd, principalNetVnd: mathBreakdown.principalNetVnd,
    quotedRatePct: '10.8', effectiveAprPct: mathBreakdown.effectiveAprPct,
    riskScore: 78, verdictLevel: 'HIGH_RISK', deterministicOverride: true,
    aiExplanationText: 'Mức lãi công bố là 10,8%/năm (tương đương 0,9%/tháng trên gốc ban đầu). Phí thu trước 5 triệu đồng làm số tiền thực nhận còn 45 triệu đồng, đẩy APR thực tế theo dòng tiền lên khoảng 40,24%/năm.',
    llmProvider: 'deterministic', createdAt: contractDate, sourceFilesPurgedAt: contractDate,
  }, [{ ruleCode: 'RULE_06_FLAT_RATE_AND_USURY_APR', severity: 'CRITICAL', scoreImpact: 78,
    title: 'APR cao khi tính trên tiền thực nhận', description: 'Lãi tính trên gốc ban đầu và phí thu trước 5 triệu đồng làm số tiền thực nhận giảm mạnh, đẩy chi phí vay thực tế lên cao.',
    evidenceQuote: `${rateClause} ${feeClause}` }])
}

export async function seedDemoJudge(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production'
    ? process.env.SEED_DEMO_JUDGE !== 'true'
    : process.env.SEED_DEMO_JUDGE === 'false') return

  const defaultPassword = 'Demo@FinCopilot2026!'
  const configuredPassword = process.env.DEMO_JUDGE_PASSWORD
  if (process.env.NODE_ENV === 'production' && (!configuredPassword?.trim() || configuredPassword === defaultPassword)) {
    throw new Error('Set a custom DEMO_JUDGE_PASSWORD before enabling SEED_DEMO_JUDGE in production.')
  }
  const { email, password } = AuthLoginSchema.parse({
    email: (process.env.DEMO_JUDGE_EMAIL ?? 'demo@fincopilot.vn').trim().toLowerCase(),
    password: configuredPassword ?? defaultPassword,
  })
  await prisma.$transaction(async tx => {
    const select = { id: true, role: true, authProvider: true, passwordHash: true } as const
    const [owner, existing] = await Promise.all([
      tx.user.findUnique({ where: { email }, select }), tx.user.findUnique({ where: { id: userId }, select }),
    ])
    if ((owner && owner.id !== userId) || (existing && (existing.authProvider !== 'EMAIL' || existing.role !== 'USER'))) {
      throw new Error('DEMO_JUDGE_EMAIL or the demo ID belongs to an account outside the judge seed.')
    }
    const passwordHash = existing?.passwordHash && await verifyPassword(password, existing.passwordHash)
      ? existing.passwordHash : await hashPassword(password)
    const user = { email, passwordHash, fullName: 'Tài khoản Demo BGK', role: 'USER', authProvider: 'EMAIL' }
    await tx.user.upsert({ where: { id: userId, role: 'USER', authProvider: 'EMAIL' }, create: { id: userId, ...user }, update: user })

    const profile = { monthlyIncomeVnd: '28000000', monthlyExpenseVnd: '11000000', existingDebtPaymentVnd: '5920000',
      otherMonthlyDebtVnd: '0', liquidSavingsVnd: '95000000', primaryGoal: 'BORROW_SAFE', riskAppetite: 'BALANCED',
      memoryEnabled: true, proactiveAlertsEnabled: true }
    const { id: profileId } = await tx.financialProfile.upsert({ where: { userId },
      create: { id: demoId('profile'), userId, ...profile }, update: profile, select: { id: true } })
    const loan = { label: 'Vay tiêu dùng tín chấp (Mẫu demo)', institutionName: 'Công ty Tài chính mẫu',
      loanCategory: 'UNSECURED_LOAN', remainingPrincipalVnd: '120000000', remainingTermMonths: 24, elapsedMonths: 6,
      annualRatePct: '16.8', rateType: 'FIXED', calcMethod: 'REDUCING_BALANCE', interestBasis: 'MONTHLY_12', earlySettlementFeePct: '3' }
    const loanId = demoId('loan')
    await tx.userLoanAccount.upsert({ where: { id: loanId, userId }, create: { id: loanId, userId, ...loan }, update: loan })
    const goal = { title: 'Mua căn hộ đầu tiên', goalType: 'HOME', targetAmountVnd: '1800000000', currentSavedVnd: '350000000',
      monthlyContributionVnd: '10000000', targetMonths: 60, expectedReturnPct: '7.5', maxLoanSharePct: '60' }
    const goalId = demoId('goal')
    await tx.userFinancialGoal.upsert({ where: { id: goalId, userId }, create: { id: goalId, userId, ...goal }, update: goal })
    await seedDemoAudits(tx, profileId)
  })
}
