import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi vay xe|lãi suất áp dụng theo hồ sơ/giu,
  rateColumn: /mức lãi suất bắt đầu|lãi suất áp dụng theo hồ sơ/iu,
  feeColumn: /phí (?:tất toán|bảo hiểm)/iu,
  promo: /lãi suất ưu đãi|\d+ tháng đầu/iu,
  floating: /sau ưu đãi|điều chỉnh định kỳ/iu,
})
