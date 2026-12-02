import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi suất cố định|lãi suất cơ sở cho vay/giu,
  rateColumn: /lãi suất (?:\d+ tháng đầu|cố định|cơ sở|sau ưu đãi)/iu,
  feeColumn: /phí trả nợ trước hạn/iu,
  promo: /\d+ tháng đầu|lãi suất ưu đãi/iu,
  floating: /sau ưu đãi|thả nổi/iu,
  vertical: true,
})
