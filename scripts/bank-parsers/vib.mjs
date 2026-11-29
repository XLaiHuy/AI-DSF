import { makeBankParser } from './shared-filters.mjs'

export default makeBankParser({ extraCue: /mức lãi ưu đãi|lãi suất trên dư nợ ban đầu/giu })
