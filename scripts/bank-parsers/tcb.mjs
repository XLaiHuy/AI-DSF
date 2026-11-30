import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi thả nổi|lãi suất sau ưu đãi/giu,
  rateColumn: /lãi suất vay|lãi suất sau ưu đãi/iu,
  feeColumn: /phí (?:trả nợ|trả trước)/iu,
  promo: /lãi suất ưu đãi|cố định \d+ tháng/iu,
  floating: /sau ưu đãi|lãi thả nổi/iu,
})
