import { z } from 'zod'

export const EarlySettlementFeeTiersSchema = z.array(z.strictObject({
  throughMonths: z.number().int().min(1).max(600),
  ratePct: z.string().regex(/^\d{1,2}(?:\.\d{1,4})?$|^100(?:\.0{1,4})?$/),
})).max(12).refine(tiers => tiers.every((tier, index) => !index || tier.throughMonths > tiers[index - 1].throughMonths))
