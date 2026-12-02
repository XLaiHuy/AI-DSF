import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi suất cho vay tiền mặt|lãi suất cố định hàng năm/giu,
  rateColumn: /lãi suất (?:cố định|cho vay tiền mặt)/iu,
  feeColumn: /phí (?:quản lý|tất toán)/iu,
  promo: /lãi suất ưu đãi|\d+ tháng đầu/iu,
  floating: /sau ưu đãi|lãi suất thả nổi/iu,
})
