import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi suất cho vay ưu đãi|lãi suất tham chiếu/giu,
  rateColumn: /lãi suất (?:sau ưu đãi|cho vay ưu đãi|tham chiếu)/iu,
  feeColumn: /phí (?:tất toán|trả nợ trước hạn)/iu,
  promo: /lãi suất cho vay ưu đãi/iu,
  floating: /sau ưu đãi|lãi suất điều chỉnh/iu,
})
