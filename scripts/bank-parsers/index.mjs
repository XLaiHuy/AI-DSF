import { makeBankParser } from './shared-filters.mjs'
import vcb from './vcb.mjs'
import bidv from './bidv.mjs'
import tcb from './tcb.mjs'
import vpbank from './vpbank.mjs'
import vib from './vib.mjs'
import tpbank from './tpbank.mjs'
import acb from './acb.mjs'
import agribank from './agribank.mjs'
import fecredit from './fecredit.mjs'
import homecredit from './homecredit.mjs'

const parsers = { VCB: vcb, BIDV: bidv, TCB: tcb, VPB: vpbank, VIB: vib, TPB: tpbank, ACB: acb, AGR: agribank, FEC: fecredit, HMC: homecredit }
const fallback = makeBankParser()

export function parseLoanRateEvidence(text, source, tables) {
  const parser = Object.hasOwn(parsers, source.institutionCode) ? parsers[source.institutionCode] : fallback
  return parser(text, source, tables)
}
