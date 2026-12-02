import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({
  extraCue: /mức lãi ưu đãi|lãi suất trên dư nợ ban đầu/giu,
  rateColumn: /lãi suất (?:thực tế|trên dư nợ ban đầu)|mức lãi ưu đãi/iu,
  feeColumn: /phí (?:trả nợ|giải ngân)/iu,
  promo: /mức lãi ưu đãi|giai đoạn ưu đãi/iu,
  floating: /sau ưu đãi|lãi suất điều chỉnh/iu,
})
