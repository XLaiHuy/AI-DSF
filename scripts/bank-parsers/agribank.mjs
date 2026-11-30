import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi suất trong thời gian ưu đãi|lãi suất cho vay ngắn hạn/giu,
  rateColumn: /lãi suất (?:cho vay ngắn hạn|cho vay trung,? dài hạn|trong thời gian ưu đãi)/iu,
  feeColumn: /phí (?:trả nợ trước hạn|thẩm định)/iu,
  promo: /trong thời gian ưu đãi|chương trình vốn ưu đãi/iu,
  floating: /hết thời gian ưu đãi|lãi suất thả nổi/iu,
})
