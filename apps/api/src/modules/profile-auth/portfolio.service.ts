import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { Prisma, type UserFinancialGoal as GoalRow, type UserLoanAccount as LoanRow } from '@prisma/client'
import { portfolioDebtTotals, simulateDebtPayoffStrategies, simulatePortfolioStress, type PortfolioLoan } from '@fincopilot/financial-math'
import {
  UserFinancialGoalSchema, UserLoanAccountInputSchema, UserLoanAccountSchema,
  type SessionContext, type UserFinancialGoalInput, type UserLoanAccountInput,
} from '@fincopilot/shared-types'
import { maskPii } from '../../common/pii-masker'
import { catalogInstitutions } from '../../common/catalog-institutions'
import { PrismaService } from '../../common/prisma.service'
import type { PortfolioOptimization } from './portfolio-optimizer.worker'

type DebtProfile = {
  otherMonthlyDebtVnd?: Pick<Prisma.Decimal, 'toFixed'> | null
  existingDebtPaymentVnd?: Pick<Prisma.Decimal, 'toFixed'> | null
}

export function reconcilePortfolioDebt(loans: readonly PortfolioLoan[], profile: DebtProfile | null) {
  const other = profile?.otherMonthlyDebtVnd?.toFixed() ?? '0'
  const declared = profile?.existingDebtPaymentVnd?.toFixed()
  if (!loans.length) return portfolioDebtTotals(loans, declared ?? other)
  const tracked = portfolioDebtTotals(loans, other)
  if (!declared || !new Prisma.Decimal(other).isZero()) return tracked
  const remainder = Prisma.Decimal.max(0, new Prisma.Decimal(declared).sub(tracked.loanMonthlyDebtVnd))
  return { ...tracked, otherMonthlyDebtVnd: remainder.toFixed(),
    totalMonthlyDebtVnd: remainder.add(tracked.loanMonthlyDebtVnd).toFixed() }
}

export function requirePortfolioUser(session: SessionContext) {
  if (session.kind !== 'user') throw new UnauthorizedException('Đăng nhập để quản lý Sổ vay và mục tiêu.')
  return session.userId
}

export function serializeLoan(row: LoanRow) {
  return UserLoanAccountSchema.parse({
    id: row.id, label: row.label, institutionName: row.institutionName, loanCategory: row.loanCategory,
    remainingPrincipalVnd: row.remainingPrincipalVnd.toFixed(), remainingTermMonths: row.remainingTermMonths, elapsedMonths: row.elapsedMonths,
    disbursementDate: row.disbursementDate?.toISOString().slice(0, 10) ?? null, annualRatePct: row.annualRatePct.toFixed(),
    rateType: row.rateType, promoRemainingMonths: row.promoRemainingMonths, postPromoAnnualRatePct: row.postPromoAnnualRatePct?.toFixed() ?? null,
    calcMethod: row.calcMethod === 'ANNUITY' ? 'REDUCING_BALANCE' : row.calcMethod,
    interestBasis: row.interestBasis, monthlyFeeVnd: row.monthlyFeeVnd.toFixed(),
    flatInterestBaseVnd: row.flatInterestBaseVnd?.toFixed() ?? null,
    earlySettlementFeePct: row.earlySettlementFeePct.toFixed(), earlySettlementFeeTiers: row.earlySettlementFeeTiers,
    minPrepaymentFeeVnd: row.minPrepaymentFeeVnd.toFixed(), nextPaymentDay: row.nextPaymentDay, sourceAuditId: row.sourceAuditId,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  })
}

function serializeGoal(row: GoalRow) {
  return UserFinancialGoalSchema.parse({
    id: row.id, title: row.title, goalType: row.goalType, targetAmountVnd: row.targetAmountVnd.toFixed(),
    currentSavedVnd: row.currentSavedVnd.toFixed(), monthlyContributionVnd: row.monthlyContributionVnd.toFixed(),
    targetMonths: row.targetMonths, expectedReturnPct: row.expectedReturnPct.toFixed(),
    maxLoanSharePct: row.maxLoanSharePct?.toFixed() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  })
}

function loanData(input: UserLoanAccountInput) {
  const label = input.label.toLocaleLowerCase('vi-VN')
  const known = catalogInstitutions.find(bank => [bank.name, bank.code].some(name => name.toLocaleLowerCase('vi-VN') === label))
  const institutionName = input.institutionName ?? known?.name
  return {
    ...input, label: maskPii(input.label, true),
    institutionName: institutionName ? maskPii(institutionName, true) : null,
    disbursementDate: input.disbursementDate ? new Date(input.disbursementDate + 'T00:00:00Z') : null,
    promoRemainingMonths: input.rateType === 'PROMO_THEN_FLOATING' ? input.promoRemainingMonths : null,
    postPromoAnnualRatePct: input.rateType === 'PROMO_THEN_FLOATING' ? input.postPromoAnnualRatePct : null,
    flatInterestBaseVnd: input.calcMethod === 'FLAT_RATE' ? input.flatInterestBaseVnd : null,
    earlySettlementFeeTiers: input.earlySettlementFeeTiers ?? Prisma.DbNull,
  }
}

function notFound() { return new NotFoundException('Không tìm thấy mục trong sổ của bạn.') }

function validLoan(input: unknown) {
  const validated = UserLoanAccountInputSchema.safeParse(input)
  if (!validated.success) throw new BadRequestException({
    errorCode: 'ERR_VALIDATION_FAILED', message: 'Kiểm tra thông tin khoản vay.', details: validated.error.issues,
  })
  const loan = validated.data
  if (loan.calcMethod === 'FLAT_RATE' && loan.flatInterestBaseVnd && new Prisma.Decimal(loan.flatInterestBaseVnd).lt(loan.remainingPrincipalVnd)) {
    throw new BadRequestException('Số tiền vay ban đầu phải bằng hoặc lớn hơn phần gốc còn nợ.')
  }
  return validated.data
}

export async function lockLoans(db: Prisma.TransactionClient, userId: string) {
  await db.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'portfolio-loans:' + userId}, 0))`
}
const maxGoals = 30
const optimizerWorkerLimit = 4
const optimizerTimeoutMs = 10_000

@Injectable()
export class PortfolioService {
  private optimizerWorkers = 0

  constructor(private readonly prisma: PrismaService) {}

  async getLoans(userId: string, db: Prisma.TransactionClient = this.prisma) {
    const loans = await db.userLoanAccount.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    return loans.map(serializeLoan)
  }

  async listLoans(session: SessionContext) {
    const userId = requirePortfolioUser(session)
    const [loans, profile] = await Promise.all([this.getLoans(userId), this.prisma.financialProfile.findUnique({ where: { userId } })])
    return { loans, ...reconcilePortfolioDebt(loans, profile) }
  }

  async trackedDebt(userId: string, profile: DebtProfile | null, db: Prisma.TransactionClient = this.prisma) {
    const loans = await this.getLoans(userId, db)
    return { trackedLoanCount: loans.length, ...reconcilePortfolioDebt(loans, profile) }
  }

  async getLoan(session: SessionContext, id: string) {
    const loan = await this.prisma.userLoanAccount.findUnique({ where: { id, userId: requirePortfolioUser(session) } })
    if (!loan) throw notFound()
    return serializeLoan(loan)
  }

  async createLoan(session: SessionContext, input: UserLoanAccountInput, db?: Prisma.TransactionClient) {
    const userId = requirePortfolioUser(session)
    const create = async (tx: Prisma.TransactionClient) => {
      await lockLoans(tx, userId)
      if (await tx.userLoanAccount.count({ where: { userId } }) >= 15) throw new ConflictException('Sổ vay đã có tối đa 15 khoản vay.')
      await this.checkAudit(tx, userId, input.sourceAuditId)
      return serializeLoan(await tx.userLoanAccount.create({ data: { ...loanData(validLoan(input)), userId } }))
    }
    return db ? create(db) : this.prisma.$transaction(create)
  }

  async updateLoan(session: SessionContext, id: string, patch: Partial<UserLoanAccountInput>) {
    const userId = requirePortfolioUser(session)
    return this.prisma.$transaction(async tx => {
      await lockLoans(tx, userId)
      const current = await tx.userLoanAccount.findUnique({ where: { id, userId } })
      if (!current) throw notFound()
      const merged = validLoan({ ...this.inputFromLoan(current), ...patch })
      await this.checkAudit(tx, userId, merged.sourceAuditId)
      return serializeLoan(await tx.userLoanAccount.update({ where: { id, userId }, data: loanData(merged) }))
    })
  }

  private inputFromLoan(row: LoanRow) {
    const record = serializeLoan(row)
    return Object.fromEntries(Object.entries(record).filter(([key]) => !['id', 'createdAt', 'updatedAt'].includes(key)))
  }

  async deleteLoan(session: SessionContext, id: string) {
    const userId = requirePortfolioUser(session)
    await this.prisma.$transaction(async tx => {
      await lockLoans(tx, userId)
      if (!(await tx.userLoanAccount.deleteMany({ where: { id, userId } })).count) throw notFound()
    })
  }

  private async checkAudit(db: Prisma.TransactionClient, userId: string, id?: string | null) {
    if (id && !await db.forensicAudit.findFirst({ where: { id, userId }, select: { id: true } })) throw notFound()
  }

  async listGoals(session: SessionContext) {
    const goals = await this.prisma.userFinancialGoal.findMany({ where: { userId: requirePortfolioUser(session) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: maxGoals })
    return { goals: goals.map(serializeGoal) }
  }

  async getGoal(session: SessionContext, id: string) {
    const goal = await this.prisma.userFinancialGoal.findUnique({ where: { id, userId: requirePortfolioUser(session) } })
    if (!goal) throw notFound()
    return serializeGoal(goal)
  }

  async createGoal(session: SessionContext, input: UserFinancialGoalInput, db?: Prisma.TransactionClient) {
    const userId = requirePortfolioUser(session)
    const create = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'portfolio-goals:' + userId}, 0))`
      if (await tx.userFinancialGoal.count({ where: { userId } }) >= maxGoals) throw new ConflictException('Sổ mục tiêu đã có tối đa 30 mục.')
      return serializeGoal(await tx.userFinancialGoal.create({ data: { ...input, title: maskPii(input.title, true), userId } }))
    }
    return db ? create(db) : this.prisma.$transaction(create)
  }

  async updateGoal(session: SessionContext, id: string, patch: Partial<UserFinancialGoalInput>) {
    const userId = requirePortfolioUser(session)
    try {
      const data = { ...patch, ...(patch.title && { title: maskPii(patch.title, true) }) }
      return serializeGoal(await this.prisma.userFinancialGoal.update({ where: { id, userId }, data }))
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw notFound()
      throw error
    }
  }

  async deleteGoal(session: SessionContext, id: string) {
    if (!(await this.prisma.userFinancialGoal.deleteMany({ where: { id, userId: requirePortfolioUser(session) } })).count) throw notFound()
  }

  async optimizeDebt(session: SessionContext, extraMonthlyBudgetVnd: string) {
    const loans = await this.getLoans(requirePortfolioUser(session))
    const projectionWork = loans.reduce((total, loan) => total + loan.remainingTermMonths ** 2, 0)
    if (projectionWork <= 250_000 || /^0+(?:\.0+)?$/.test(extraMonthlyBudgetVnd)) return simulateDebtPayoffStrategies(loans, extraMonthlyBudgetVnd)

    if (this.optimizerWorkers >= optimizerWorkerLimit) throw new ServiceUnavailableException('Đang có nhiều lượt tính toán. Vui lòng thử lại.')
    this.optimizerWorkers += 1
    let worker: Worker | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const workerData: PortfolioOptimization = { loans, extraMonthlyBudgetVnd }
      const compiled = join(__dirname, 'portfolio-optimizer.worker.js')
      const workerPath = existsSync(compiled) ? compiled : join(__dirname, 'portfolio-optimizer.worker.ts')
      const running = worker = new Worker(workerPath, { workerData })
      return await new Promise<ReturnType<typeof simulateDebtPayoffStrategies>>((resolve, reject) => {
        timeout = setTimeout(() => reject(new ServiceUnavailableException('Tính toán vượt quá thời gian cho phép.')), optimizerTimeoutMs)
        running.once('message', resolve)
        running.once('error', reject)
        running.once('exit', code => reject(new Error(`Portfolio optimization worker exited before completion (${code}).`)))
      })
    } finally {
      clearTimeout(timeout)
      if (worker) await worker.terminate().catch(() => undefined)
      this.optimizerWorkers -= 1
    }
  }

  async stress(session: SessionContext, shocks: { rateShockPct: string; incomeDropPct: string }) {
    const userId = requirePortfolioUser(session)
    const [loans, profile] = await Promise.all([this.getLoans(userId), this.prisma.financialProfile.findUnique({ where: { userId } })])
    return simulatePortfolioStress({
      monthlyIncomeVnd: profile?.monthlyIncomeVnd?.toFixed(), monthlyExpenseVnd: profile?.monthlyExpenseVnd?.toFixed(),
      liquidSavingsVnd: profile?.liquidSavingsVnd?.toFixed(), otherMonthlyDebtVnd: reconcilePortfolioDebt(loans, profile).otherMonthlyDebtVnd,
    }, loans, shocks)
  }
}
