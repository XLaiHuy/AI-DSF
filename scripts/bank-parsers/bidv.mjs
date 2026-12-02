import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi suất tham chiếu cho vay|LSCS cho vay/giu,
  rateColumn: /lãi suất (?:ưu đãi|tham chiếu cho vay|áp dụng)/iu,
  feeColumn: /phí (?:trả nợ trước hạn|thẩm định)/iu,
  promo: /lãi suất ưu đãi|trong \d+ tháng đầu/iu,
  floating: /sau (?:thời gian )?ưu đãi|thả nổi/iu,
})
