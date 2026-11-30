import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLoanRateEvidence } from './index.mjs'

// Labels and formats adapted from the official pages. Numeric values here are fixtures.
const layouts = [
  ['VCB', 'https://www.vietcombank.com.vn/vi-VN/KHCN/Truy-cap-nhanh/Tin-noi-bat/Articles/2026/10/15/Nha-moi-an-cu',
    [['Mục đích vay', 'Mua nhà'], ['Lãi suất 12 tháng đầu', '9%/năm']], '9', 'YEAR', 'ưu đãi'],
  ['BIDV', 'https://bidv.com.vn/bidv/ca-nhan/khuyen-mai/san-pham-vay/bidv-trien-khai-goi-vay-uu-dai-ngoi-nha-dau-tien-danh-cho-khach-hang-ca-nhan',
    [['Lãi suất ưu đãi', 'Thời gian vay tối thiểu'], ['Từ 9,0%/năm trong 12 tháng đầu tiên', '36 tháng']], '9.0', 'YEAR', 'ưu đãi'],
  ['TCB', 'https://techcombank.com/khach-hang-ca-nhan/vay/vay-mua-nha/vay-mua-nha-o',
    [['Nhu cầu', 'Giá trị cho vay', 'Lãi suất vay (%/năm)'], ['Mua bất động sản', '80%', '3.99']], '3.99', 'YEAR', undefined],
  ['VPB', 'https://www.vpbank.com.vn/bi-kip-va-chia-se/retail-story-and-tips/loans-category/dang-vay-the-chap-co-duoc-vay-tin-chap-khong',
    [['Gói tín chấp', 'Mức lãi suất bắt đầu', 'Giảm giá dịch vụ'], ['Theo lương', '18%/năm', '50%']], '18', 'YEAR', undefined],
  ['VIB', 'https://www.vib.com.vn/vn/vay-tieu-dung/',
    [['Nhận lương qua VIB', 'Lãi suất thực tế (mỗi tháng)', 'Tiền trả hàng tháng'], ['300 triệu', '1.9%', '8.457.141 VNĐ']], '1.9', 'MONTH', undefined],
  ['TPB', 'https://tpb.vn/wps/portal/vni/faqs/ngan-hang-ca-nhan',
    [['Khoản vay tiền mặt', 'Lãi suất cố định hằng năm', 'Phí quản lý'], ['Tín chấp', '12%/năm', '0,5%']], '12', 'YEAR', undefined],
  ['ACB', 'https://acb.com.vn/thu-vien/mo-rong-hoat-dong-kinh-doanh-voi-nhung-goi-vay-danh-cho-ca-nhan',
    [['Giai đoạn', 'Lãi suất sau ưu đãi', 'Phí tất toán'], ['Từ năm thứ hai', '10%/năm', '0,25%/tháng']], '10', 'YEAR', 'thả nổi'],
  ['AGR', 'https://www.agribank.com.vn/wcm/connect/agbank/khuyen-mai/khuyen-mai-ca-nhan/tin-dung-uu-dai/chuong-trinh-von-uu-dai-kinh-doanh-but-pha',
    [['Chương trình', 'Lãi suất cho vay ngắn hạn (%/năm)'], ['Kinh doanh bứt phá', '5,6']], '5.6', 'YEAR', undefined],
  ['FEC', 'https://www.fecredit.com.vn/cam-nang-truc-tuyen/meo-tai-chinh/lai-suat-vay-mua-xe/',
    [['Vay mua xe', 'Mức lãi trả góp (%/tháng)', 'Phí trả trước'], ['Trả góp', '2,1', '3%']], '2.1', 'MONTH', undefined],
  ['HMC', 'https://www.homecredit.vn/blog/cach-tinh-lai-suat-vay-tieu-dung-tin-chap',
    [['Khoản vay', 'Lãi phẳng tương đương (%/tháng)', 'Phí tất toán trước hạn'], ['Tiền mặt', '1,8', '2,75%']], '1.8', 'MONTH', undefined],
]

for (const [institutionCode, sourceUrl, table, pct, rateUnit, phase] of layouts) {
  test(`${institutionCode} maps its rate column and preserves the published heading and row`, () => {
    const source = { institutionCode, institutionType: ['FEC', 'HMC'].includes(institutionCode) ? 'FINANCE_COMPANY' : 'BANK', sourceUrl }
    const [proposal, ...extra] = parseLoanRateEvidence('', source, [table])
    assert.equal(extra.length, 0)
    assert.deepEqual(proposal.rateRange, { minPct: pct, maxPct: pct })
    assert.equal(proposal.rateUnit, rateUnit)
    assert.ok(proposal.evidenceQuote.includes(table.at(-1).join('\t')))
    if (phase) assert.ok(proposal.diffSummaryJson.some(note => note.includes(phase)))
  })
}

test('an unresolved unit retains the unit flag and also marks impossible annual figures', () => {
  for (const [institutionCode, institutionType, pct] of [['VCB', 'BANK', '46'], ['HMC', 'FINANCE_COMPANY', '66']]) {
    const [proposal] = parseLoanRateEvidence(`Lãi suất ${pct}%`, { institutionCode, institutionType, sourceUrl: 'https://example.test' })
    assert.deepEqual(proposal.anomalyFlagsJson, ['RATE_UNIT_UNCLEAR', 'ANOMALY_REVIEW_REQUIRED'])
  }
})

test('ignores deposit and overdue rates even when they share a passage with a loan rate', () => {
  const source = { institutionCode: 'BIDV', sourceUrl: 'https://bidv.com.vn/test' }
  const proposals = parseLoanRateEvidence('Lãi suất tiền gửi tiết kiệm 5%/năm. Lãi suất quá hạn 26%/năm. Lãi suất cho vay 9%/năm.', source)
  assert.deepEqual(proposals.map(item => item.rateRange.minPct), ['9'])
})
