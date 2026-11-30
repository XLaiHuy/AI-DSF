import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /mức lãi trả góp|lãi suất vay mua xe/giu,
  rateColumn: /mức lãi trả góp|lãi suất vay mua xe/iu,
  feeColumn: /phí (?:trả trước|tất toán|bảo hiểm)/iu,
  promo: /lãi suất ưu đãi|lãi suất 0%/iu,
  floating: /sau ưu đãi|lãi suất điều chỉnh/iu,
})
