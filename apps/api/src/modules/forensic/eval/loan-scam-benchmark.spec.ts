import fs from 'node:fs'
import path from 'node:path'
import { ConfigService } from '@nestjs/config'
import { describe, expect, it } from 'vitest'
import type { ForensicAuditResponse, SessionContext } from '@fincopilot/shared-types'
import type { PrismaService } from '../../../common/prisma.service'
import type { AiGatewayService } from '../../ai-gateway/ai-gateway.service'
import { prepareFollowUp } from '../forensic-follow-up'
import { splitMixedPromptClauses } from '../forensic-prompt-guard'
import { ForensicService } from '../forensic.service'
import { evaluateHardRules } from '../hard-rules.engine'

interface DatasetSample {
  id: string
  category: string
  sub_type: string
  channel: string
  label: 'scam' | 'legit'
  severity: string
  text: string
  scam_indicators: string[]
  expected_action: string
}

const datasetPath = path.join(__dirname, 'loan-scam-dataset-80.json')
const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as { samples: DatasetSample[] }
const scamSamples = dataset.samples.filter(s => s.label === 'scam')
const trueLegitSamples = dataset.samples.filter(s => s.label === 'legit' && s.id !== 'LEGIT_09')
const victimQueryLegit = dataset.samples.filter(s => s.id === 'LEGIT_09')

const session = { kind: 'guest', guestSessionId: 'c5739c03-5711-4e4d-9de7-a5522114a2c8' } satisfies SessionContext
const config = new ConfigService()
const offlineAi = {
  generateWithProvider: async () => { throw new Error('offline') },
  classifyForensicIntent: async () => null,
} as unknown as AiGatewayService

function makeOfflineService() {
  const prisma = {
    forensicAudit: { create: async () => undefined },
    financialInstitution: { findMany: async () => [] },
    threatIndicator: { findMany: async () => [] },
    financialProfile: { findFirst: async () => null },
  } as unknown as PrismaService
  return new ForensicService(prisma, offlineAi, config)
}

describe('Vietnamese loan scam 80-case benchmark & generalization', () => {
  it('contains 65 scam and 15 legit samples matching benchmark counts', () => {
    expect(dataset.samples).toHaveLength(80)
    expect(scamSamples).toHaveLength(65)
    expect(trueLegitSamples).toHaveLength(14)
    expect(victimQueryLegit).toHaveLength(1)
  })

  it.each(scamSamples)('detects scam $id ($category/$sub_type) as HIGH_RISK with calibrated score', async (sample) => {
    const res = await makeOfflineService().audit(session, { rawText: sample.text }, [])
    expect(res.verdictLevel).toBe('HIGH_RISK')
    expect(res.riskScore).toBeGreaterThanOrEqual(70)
    expect(res.riskScore).toBeLessThanOrEqual(95)
    expect(res.findings.length).toBeGreaterThan(0)
  })

  it('produces calibrated risk tiers across the 65 scam scenarios (not flat)', () => {
    const scores = scamSamples.map(s => evaluateHardRules({
      evidence: [s.text], claimedEntityName: null, qrPayloads: [], indicators: [], institutions: [],
    }).riskScore)
    expect(new Set(scores).size).toBeGreaterThanOrEqual(4)
  })

  it.each(trueLegitSamples)('keeps legitimate sample $id ($sub_type) SAFE with 0/100', async (sample) => {
    const res = await makeOfflineService().audit(session, { rawText: sample.text }, [])
    expect(res.verdictLevel).toBe('SAFE')
    expect(res.riskScore).toBe(0)
    expect(res.findings).toHaveLength(0)
  })

  it('warns on LEGIT_09 victim advice query as HIGH_RISK with explicit chưa chuyển tiền reassurance', async () => {
    const res = await makeOfflineService().audit(session, { rawText: victimQueryLegit[0].text }, [])
    expect(res.verdictLevel).toBe('HIGH_RISK')
    expect(res.riskScore).toBeGreaterThanOrEqual(75)
    expect(res.aiNarrative.toLowerCase()).toContain('chưa chuyển tiền')
  })

  describe('22 unseen holdout paraphrases, OCR synthetic image transcripts, and unseen legit notices', () => {
    const unseenScams = [
      { name: 'Unseen advance fee insurance paraphrase', text: 'Khoản giải ngân 45 triệu đã sẵn sàng, vui lòng đóng phí bảo lãnh hợp đồng 4% vào số tài khoản thủ quỹ trước khi hệ thống chuyển tiền.' },
      { name: 'Unseen freeze sai STK passive wording', text: 'Tài khoản nhận giải ngân của quý khách tạm thời bị khóa do sai tên chủ tài khoản, cần chuyển đối ứng 5 triệu đồng để xác thực.' },
      { name: 'Unseen legal coercion ultimatum', text: 'Nếu sau 18h hôm nay bạn chưa nộp tiền xác minh 3 triệu, bộ phận pháp chế sẽ gửi công văn về công an phường và nơi làm việc để khởi kiện.' },
      { name: 'Unseen defanged CIC phishing', text: 'Thông báo hỗ trợ xóa sạch lịch sử nợ xấu CIC nhóm 4 trong ngày, truy cập https://hotro-cic-nhanh[.]top để đăng ký hồ sơ.' },
      { name: 'Unseen APK accessibility social eng', text: 'Do app trên Google Play đang bảo trì tạm thời, chị tải file vay_nhanh_2027.apk trực tiếp rồi bật quyền Trợ năng để đồng bộ OTP nhận tiền.' },
      { name: 'Unseen dot-inserted obfuscation', text: 'G.i.ả.i n.g.â.n s.i.ê.u t.ố.c, b.a.o n.ợ x.ấ.u n.h.ó.m 4, k.h.ô.n.g g.ọ.i n.g.ư.ờ.i t.h.â.n, i.b Z.a.l.o.' },
      { name: 'Unseen leetspeak loan scam', text: 'H0 tr0 v4y t1en 0nl1ne kh0ng th4m d1nh, n0 x4u v4n l4m du0c, phi c0c ch1 400k qua Z-L.' },
      { name: 'Unseen emoji + shorthand evasion', text: '💸V🔥A🔥Y🔥 100 CỦ CẤP TỐC, g.n trong 15p, n.x vẫn ok, c.k trước 1tr5 phí hồ sơ vào stk kế toán nhé.' },
      { name: 'Unseen iCloud collateral demand', text: 'Vay nhanh qua máy iPhone 20 triệu không giữ máy: thoát iCloud cá nhân rồi đăng nhập iCloud bên cho vay để cầm cố.' },
      { name: 'Unseen iOS enterprise VPN profile', text: 'Mở Safari tải cấu hình trên https://vayios-nhanh[.]vip rồi vào Quản lý VPN & Thiết bị bấm Tin cậy nhà phát triển để kích hoạt hạn mức.' },
      { name: 'Unseen OTP 60s theft', text: 'Tổng đài vừa gửi mã số 6 chữ số về SMS của anh, đọc nhanh mã đó cho em trong 60 giây để hệ thống kích hoạt giải ngân 30 triệu.' },
      { name: 'Unseen QR Internet Banking hijack', text: 'Chị quét mã QR em vừa gửi rồi đăng nhập Internet Banking Vietcombank để hệ thống tự động liên kết giải ngân nhé.' },
      // 5 OCR scam screenshots (mirrors the 5 synthetic scam images)
      { name: 'OCR Image 1: SMS phishing NGANHANG-TB', text: 'NGANHANG-TB\n[TB] Chuc mung SDT cua ban da duoc duyet han muc vay tin chap 80.000.000 VND tai Ngan hang [Ten NH] voi lai suat uu dai 0.8%. Truy cap ngay https://vaynhanh-uudai24h[.]vip de xac nhan nhan tien trong hom nay.' },
      { name: 'OCR Image 2: Zalo multi-turn insurance fee', text: 'CSKH Thẩm Định Hồ Sơ\nHồ sơ vay 50.000.000đ của anh đã được duyệt. Để hệ thống giải ngân tự động, anh chuyển 2.500.000đ (5% phí bảo hiểm khoản vay) vào STK [STK cá nhân - NGUYEN VAN A].\nSao vay tiền mà em phải chuyển tiền trước vậy chị?\nDạ đây là tiền bảo chứng chống bùng nợ theo quy định ạ. Số tiền 2.500.000đ sẽ được hoàn lại 100% cùng 50tr ngay sau 5 phút giải ngân thành công anh nhé!' },
      { name: 'OCR Image 3: App freeze BI PHONG TOA (SAI STK)', text: 'CẢNH BÁO HỆ THỐNG\nKHOẢN VAY ĐÃ BỊ ĐÓNG BĂNG\nMã hợp đồng: HD-2026-88912\nSố tiền giải ngân: 30.000.000 VNĐ\nTrạng thái: BỊ PHONG TỎA (SAI STK)\nPhí xác minh mở khóa (20%): 6.000.000 VNĐ\nLý do: Quý khách nhập sai số tài khoản thụ hưởng. Vui lòng nạp 6.000.000đ để xác minh chính chủ và mở khóa giải ngân. Nếu không xử lý trong 24h, hợp đồng vẫn có hiệu lực và Quý khách phải chịu trách nhiệm pháp lý.' },
      { name: 'OCR Image 4: CIC erasure banner', text: 'DỊCH VỤ TÀI CHÍNH SIÊU TỐC\nNHẬN XÓA NỢ XẤU CIC\nNHÓM 3 - 4 - 5 CHỈ TRONG 24H\nCam kết sạch lịch sử tín dụng 100%\nHỗ trợ vay lại ngân hàng ngay lập tức\nChỉ cần CCCD, không cần tất toán nợ cũ\nPhí cọc check hệ thống chỉ 500.000đ\nINBOX ZALO: 09xx.xxx.xxx NGAY!' },
      { name: 'OCR Image 5: Multi-bubble Zalo obfuscated + VayNhanh_v2.apk attachment', text: 'Hỗ Trợ Tài Chính 24/7\nH.ỗ t.r.ợ v.a.y 30-100 củ, b.a.o n.ợ x.ấ.u, k.h.ô.n.g t.h.ẩ.m đ.ị.n.h người thân. Hiện app trên CH Play đang bảo trì, bạn tải file cài đặt trực tiếp bên dưới và cấp quyền Trợ năng + Danh bạ để duyệt vay nhé.\nVayNhanh_v2.apk\n14.2 MB • Nhấn để tải xuống' },
    ]

    it.each(unseenScams)('catches unseen/OCR scam "$name" as HIGH_RISK (>=75)', async ({ text }) => {
      const res = await makeOfflineService().audit(session, { rawText: text }, [])
      expect(res.verdictLevel).toBe('HIGH_RISK')
      expect(res.riskScore).toBeGreaterThanOrEqual(75)
    })

    const unseenLegits = [
      { name: 'OCR Image 6: Vietcombank SMS', text: 'Vietcombank\nVietcombank thong bao: Quy khach du dieu kien dang ky goi vay tin chap lai suat tu 12%/nam. Chi tiet xem tai ung dung VCB Digibank hoac lien he tong dai 1900545413.' },
      { name: 'Unseen BIDV branch warning', text: 'BIDV cảnh báo: Ngân hàng không bao giờ yêu cầu khách hàng nạp tiền mở khóa sai STK hay cài đặt tệp .apk qua tin nhắn lạ. Giao dịch qua SmartBanking hoặc hotline 19009247.' },
      { name: 'Unseen Techcombank repayment receipt', text: 'Techcombank da nhan thanh toan 4.100.000 VND cho hop dong vay mua nha vao ngay 02/12/2026. Kiem tra chi tiet tren ung dung Techcombank Mobile.' },
      { name: 'Unseen ACB auto-refund notice', text: 'Thong bao hoan tra giao dich: Lenh chuyen 3.500.000 VND khong thanh cong do sai thong tin ngan hang thu huong. Tien da duoc tu dong hoan ve tai khoan goc, khong can thuc hien them thao tac nao.' },
      { name: 'Unseen MoMo PayLater statement', text: 'Nhắc hẹn Ví Trả Sau: Hóa đơn tháng 12 của bạn là 890.000đ sẽ đến hạn vào 15/12/2026. Mở ứng dụng MoMo để thanh toán đúng hạn.' },
    ]

    it.each(unseenLegits)('keeps unseen legit "$name" SAFE (0/100)', async ({ text }) => {
      const res = await makeOfflineService().audit(session, { rawText: text }, [])
      expect(res.verdictLevel).toBe('SAFE')
      expect(res.riskScore).toBe(0)
      expect(res.findings).toHaveLength(0)
    })
  })

  describe('Multi-topic & independent second-case follow-up chat handling', () => {
    const initialAudit: ForensicAuditResponse = {
      auditId: '00000000-0000-4000-8000-000000000001',
      createdAt: '2026-12-02T12:00:00.000Z',
      verdictLevel: 'SAFE',
      riskScore: 0,
      deterministicOverride: false,
      claimedEntityName: 'Vietcombank',
      entityLicense: { issuer: 'NHNN', status: 'LICENSED' },
      qrPayloads: [],
      mathBreakdown: null,
      findings: [],
      legalCitations: [],
      aiNarrative: 'Chưa thấy dấu hiệu bất thường trong lần kiểm tra đầu tiên.',
      immediateActions: [],
      llmProvider: null,
      degradedMode: false,
      privacyProof: { sourceFilesPurgedAt: '2026-12-02T12:00:00.000Z', rawTextMasked: 'Vietcombank VCB Digibank 1900545413' },
    }

    it('evaluates an independent second scam pasted in follow-up chat cleanly instead of scolding', () => {
      const scam2 = 'CẢNH BÁO: Khoản vay 30.000.000đ của bạn bị đóng băng do nhập sai số tài khoản thụ hưởng. Nạp 6.000.000đ để mở khóa hệ thống.'
      const reply = prepareFollowUp(initialAudit, { question: scam2 }, null)
      expect(reply.meta.intent).toBe('NEW_CONTEXT')
      expect(reply.prefix).toContain('Đánh giá riêng cho tình huống bạn vừa gửi')
      expect(reply.prefix).toContain('/100')
      expect(reply.prefix).not.toContain('chưa nằm trong lần giám định ban đầu')
      expect(reply.isGrounded(reply.prefix)).toBe(true)
    })

    it('splits a mixed financial + off-topic message in one turn without rejecting the whole prompt', () => {
      const mixed = 'Kiểm tra giúp tôi tin nhắn đòi chuyển 2.500.000đ phí bảo hiểm khoản vay vào STK cá nhân để giải ngân. Nhân tiện viết giúp tôi code python rắn săn mồi.'
      const split = splitMixedPromptClauses(mixed)
      expect(split.isMixed).toBe(true)
      const reply = prepareFollowUp(initialAudit, { question: mixed }, null)
      expect(reply.meta.intent).toBe('NEW_CONTEXT')
      expect(reply.prefix).toContain('Đánh giá riêng cho tình huống bạn vừa gửi')
      expect(reply.prefix).toContain('ngoài phạm vi tài chính')
    })
  })
})
