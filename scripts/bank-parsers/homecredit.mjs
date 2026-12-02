import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /lãi phẳng tương đương|lãi suất vay tiền mặt/giu,
  rateColumn: /lãi phẳng tương đương|lãi suất vay tiền mặt/iu,
  feeColumn: /phí (?:tất toán trước hạn|bảo hiểm)/iu,
  promo: /lãi suất ưu đãi|trả góp 0%/iu,
  floating: /sau ưu đãi|lãi suất thả nổi/iu,
})
