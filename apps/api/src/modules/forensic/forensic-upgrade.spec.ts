import { describe, expect, it, vi } from 'vitest'
import { ConfigService } from '@nestjs/config'
import type { SessionContext } from '@fincopilot/shared-types'
import { PrismaService } from '../../common/prisma.service'
import { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { ForensicService } from './forensic.service'
import { evaluateHardRules } from './hard-rules.engine'
import { parseAnyQr } from './vietqr-parser'

const session: SessionContext = { kind: 'guest', guestSessionId: '6efaf59b-554d-4bd8-80e9-c864ad513ceb' }
const auditId = 'ce4bfd2d-9104-4ff1-81a9-38297261f01a'

function rules(raw: string, evidence: string, indicators: { id: string; indicatorText: string; indicatorType: string }[] = []) {
  const qr = parseAnyQr(raw)
  if (!qr) throw new Error('Expected a recognized QR fixture')
  return evaluateHardRules({ evidence: [evidence], qrPayloads: [qr], claimedEntityName: null, institutions: [], indicators })
}

describe('Universal QR risk context', () => {
  it('does not flag an ordinary MoMo transfer as organization impersonation', () => {
    const result = rules('2|99|0901234567|NGUYEN VAN A|a@example.test|transfer_myqr', 'Mình trả tiền ăn cho bạn, xem giúp có ổn không.')
    expect(result.verdictLevel).toBe('SAFE')
    expect(result.findings).toEqual([])
  })

  it('flags an APK link and matches the actual checked hostname', () => {
    const result = rules('https://example.test/files/package.apk?session=opaque', 'Quét mã này', [
      { id: auditId, indicatorText: 'example.test', indicatorType: 'DOMAIN' },
    ])
    expect(result.findings.map(({ ruleCode }) => ruleCode)).toEqual(expect.arrayContaining([
      'RULE_05_NCSC_THREAT_MATCH', 'RULE_09_BIOMETRIC_OTP_PHISHING',
    ]))
    expect(result.verdictLevel).toBe('HIGH_RISK')
  })

  it('uses crypto payment together with scam-investment context', () => {
    const result = rules('tron:TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj', 'Nạp tiền để đầu tư, đóng phí để rút tiền.')
    expect(result.findings).toEqual(expect.arrayContaining([expect.objectContaining({
      ruleCode: 'RULE_10_FAKE_EXCHANGE_CRYPTO_CLONE',
    })]))
  })
})

describe('Forensic audit lookups', () => {
  it('keeps a Radar article out of the user evidence, rules, and risk score', async () => {
    const prisma = new PrismaService()
    const ai = new AiGatewayService(new ConfigService())
    const generate = vi.spyOn(ai, 'generateWithProvider').mockRejectedValue(new Error('offline'))
    vi.spyOn(ai, 'classifyForensicIntent').mockResolvedValue(null)
    vi.spyOn(prisma.forensicAudit, 'create').mockResolvedValue({} as Awaited<ReturnType<typeof prisma.forensicAudit.create>>)
    vi.spyOn(prisma.financialInstitution, 'findMany').mockResolvedValue([])
    vi.spyOn(prisma.financialProfile, 'findFirst').mockResolvedValue(null)
    vi.spyOn(prisma.threatIndicator, 'findMany').mockResolvedValue([])
    const id = '11111111-1111-4111-8111-111111111111'
    const summaryText = 'Cảnh sát cảnh báo kẻ gian viện lỗi 102 và đòi mở khóa tài khoản.'
    const lookup = vi.spyOn(prisma.marketArticle, 'findFirst').mockResolvedValue({
      title: 'Cảnh báo mới', summaryText, sources: [{ sourceUrl: 'https://example.test/canh-bao', source: { name: 'Radar kiểm thử' } }],
    } as never)
    const service = new ForensicService(prisma, ai, new ConfigService())
    const viewer = { kind: 'guest', guestSessionId: id } as const
    const fields = { rawText: 'Tôi chia tiền ăn với bạn. Sau bữa ăn, cả nhóm đối chiếu hóa đơn với các món đã gọi rồi thống nhất cách chia theo từng phần.' }
    const baseline = await service.audit(viewer, fields, [])
    const result = await service.audit(viewer, { ...fields, sourceArticleId: id }, [])
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ where: { id, feedStatus: 'ACTIVE' } }))
    expect(result).toMatchObject({ verdictLevel: baseline.verdictLevel, riskScore: baseline.riskScore, findings: baseline.findings,
      privacyProof: { rawTextMasked: fields.rawText } })
    const input = generate.mock.calls.filter(([task]) => task === 'FORENSIC_VERDICT_NARRATIVE').at(-1)?.[2]
    expect(JSON.parse(input?.text ?? '{}')).toMatchObject({ comparisonArticle: { summaryText } })
  })

  it.each([
    [{ rawText: 'NGÂN HÀNG TMCP Á CHÂU\nHỢP ĐỒNG VAY\nLãi suất trong hạn: 22%/năm' }, 'BANK'],
    [{ rawText: 'Bên cho vay: BIDV\n1. Lãi suất trong hạn: 20%/năm' }, 'BANK'],
    [{ rawText: 'Hợp đồng vay. Lãi suất trong hạn: 22%/năm', claimedEntityName: 'FE Credit' }, 'FINANCE_COMPANY'],
    [{ rawText: 'Hợp đồng vay\nBên cho vay: Công ty Tài chính TNHH MTV Home Credit Việt Nam - Chi nhánh Hà Nội\nLãi suất trong hạn: 30%/năm' }, 'FINANCE_COMPANY'],
    [{ rawText: 'Hợp đồng vay\nBên cho vay: Ông Nguyễn Văn A\nLãi suất trong hạn: 22%/năm' }, 'CIVIL_LENDER'],
  ])('stores the grounded lender classification for contract X-ray', async (fields, contractLenderType) => {
    const prisma = new PrismaService()
    vi.spyOn(prisma.financialInstitution, 'findMany').mockResolvedValue([])
    vi.spyOn(prisma.threatIndicator, 'findMany').mockResolvedValue([])
    vi.spyOn(prisma.financialProfile, 'findFirst').mockResolvedValue(null)
    const create = vi.spyOn(prisma.forensicAudit, 'create').mockResolvedValue({} as Awaited<ReturnType<typeof prisma.forensicAudit.create>>)
    const config = new ConfigService()
    const ai = new AiGatewayService(config)
    vi.spyOn(ai, 'generateWithProvider').mockRejectedValue(new Error('offline'))
    vi.spyOn(ai, 'classifyForensicIntent').mockResolvedValue(null)
    await new ForensicService(prisma, ai, config).audit(session, fields, [])
    expect(create.mock.calls[0][0].data.extractedClaimsJson).toMatchObject({ contractLenderType })
  })

  it('reuses the institution catalog for five minutes and bounds both verified indicator queries', async () => {
    const prisma = new PrismaService()
    const institutions = vi.spyOn(prisma.financialInstitution, 'findMany').mockResolvedValue([])
    const indicators = vi.spyOn(prisma.threatIndicator, 'findMany').mockResolvedValue([])
    vi.spyOn(prisma.financialProfile, 'findFirst').mockResolvedValue(null)
    vi.spyOn(prisma.forensicAudit, 'create').mockResolvedValue({} as Awaited<ReturnType<typeof prisma.forensicAudit.create>>)
    const config = new ConfigService()
    const ai = new AiGatewayService(config)
    vi.spyOn(ai, 'generateWithProvider').mockRejectedValue(new Error('offline'))
    vi.spyOn(ai, 'classifyForensicIntent').mockResolvedValue(null)
    const service = new ForensicService(prisma, ai, config)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      indicators.mockResolvedValueOnce([{ id: auditId, indicatorType: 'DOMAIN', indicatorText: 'example.test', threatAlertId: auditId }])
      const audit = await service.audit(session, {
        rawQrString: '2|99|0901234567|NGUYEN VAN A|a@example.test|transfer_myqr',
        rawText: 'Gọi +84 912 345 678 hoặc vào https://pay.example.test/path và Alert.Example.org.',
      }, [])
      expect(audit.findings).toContainEqual(expect.objectContaining({ ruleCode: 'RULE_05_NCSC_THREAT_MATCH', matchedIndicatorId: auditId }))

      const exactFilters = indicators.mock.calls.flatMap(([query]) => query?.where?.OR ?? [])
      for (const [indicatorType, values] of [
        ['BANK_ACCOUNT', ['0901234567']],
        ['PHONE', ['0901234567', '0912345678']],
        ['DOMAIN', ['pay.example.test', 'example.test', 'alert.example.org']],
      ] as const) {
        expect(exactFilters).toContainEqual(expect.objectContaining({
          indicatorType, indicatorText: expect.objectContaining({ in: expect.arrayContaining([...values]) }),
        }))
      }
      expect(indicators).toHaveBeenCalledTimes(2)
      for (const [query] of indicators.mock.calls) {
        expect(query?.where?.threatAlert).toEqual({ verificationStatus: 'VERIFIED' })
        expect(query?.take).toBeGreaterThan(0)
        expect(query?.take).toBeLessThanOrEqual(500)
      }
      expect(indicators).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ indicatorType: { in: ['KEYWORD', 'QR_PATTERN'] } }),
        take: 500,
        orderBy: expect.arrayContaining([{ threatAlert: { createdAt: 'desc' } }]),
      }))

      indicators.mockClear()
      clock.mockReturnValue(299_999)
      await service.audit(session, { rawQrString: 'https://qr.example.net/verify' }, [])
      expect(indicators.mock.calls.flatMap(([query]) => query?.where?.OR ?? [])).toContainEqual(expect.objectContaining({
        indicatorType: 'DOMAIN',
        indicatorText: expect.objectContaining({ in: expect.arrayContaining(['qr.example.net', 'example.net']) }),
      }))
      expect(institutions).toHaveBeenCalledTimes(1)

      indicators.mockClear()
      clock.mockReturnValue(300_000)
      await service.audit(session, { claimedEntityName: 'Test Entity' }, [])
      expect(institutions).toHaveBeenCalledTimes(2)
      expect(indicators).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })
})

describe('Forensic follow-up chat', () => {
  it('checks owner before making an outbound call', async () => {
    const prisma = new PrismaService()
    const read = vi.spyOn(prisma.forensicAudit, 'findFirst').mockResolvedValue(null)
    const ai = new AiGatewayService(new ConfigService())
    const generate = vi.spyOn(ai, 'generateWithProvider')
    const service = new ForensicService(prisma, ai, new ConfigService())
    await expect(service.followUp(session, auditId, { question: 'Tôi nên làm gì?' })).rejects.toMatchObject({ status: 404 })
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ where: { id: auditId, guestSessionId: session.guestSessionId, userId: null } }))
    expect(generate).not.toHaveBeenCalled()
  })

  it('masks conversation before AI and falls back with locked severity when unavailable', async () => {
    const ai = new AiGatewayService(new ConfigService())
    const generate = vi.spyOn(ai, 'generateWithProvider').mockRejectedValue(new Error('offline'))
    const service = new ForensicService(new PrismaService(), ai, new ConfigService())
    vi.spyOn(service, 'read').mockResolvedValue({
      auditId, verdictLevel: 'HIGH_RISK', riskScore: 95, deterministicOverride: true,
      claimedEntityName: null, mathBreakdown: null, qrPayloads: [], findings: [],
      privacyProof: { sourceFilesPurgedAt: new Date().toISOString(), rawTextMasked: null },
      aiNarrative: '', immediateActions: [], handoffPayload: null, meta: { llmProvider: null, degradedMode: false },
    })
    const answer = await service.followUp(session, auditId, {
      question: 'Số 0901234567, OTP 123456 và email a@example.com?',
      history: [{ role: 'assistant', content: 'CCCD 079123456234' }],
    })
    expect(answer).toMatchObject({ answer: expect.stringContaining('95/100'), meta: { llmProvider: null, degradedMode: true } })
    const transmitted = generate.mock.calls[0]?.[2].text
    for (const secret of ['0901234567', '123456', 'a@example.com', '079123456234']) {
      expect(transmitted).not.toContain(secret)
    }
  })
})
