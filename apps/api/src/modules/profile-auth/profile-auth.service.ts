import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, Optional, UnauthorizedException } from '@nestjs/common'
import { Prisma, type FinancialProfile } from '@prisma/client'
import {
  AuthProvider, FinancialProfileSchema, UserRole, type AuthLogin, type AuthRegister, type AuthSessionResponse,
  type FinancialProfileDto, type FinancialProfileUpdate, type SessionContext,
} from '@fincopilot/shared-types'
import { PrismaService } from '../../common/prisma.service'
import { PresenceService } from '../../common/presence.service'
import type { OAuthIdentity } from './oauth.service'
import { hashPassword, verifyPassword } from './password'
import { PortfolioService } from './portfolio.service'

const publicUser = { id: true, email: true, fullName: true, authProvider: true, role: true, avatarUpdatedAt: true } satisfies Prisma.UserSelect
const authUser = { ...publicUser, sessionVersion: true } satisfies Prisma.UserSelect
type UserDetails = Prisma.UserGetPayload<{ select: typeof publicUser }>
type SessionUser = Extract<AuthSessionResponse, { kind: 'user' }>['user']
type SignedInUser = SessionUser & { sessionVersion: number }

const moneyFields = ['monthlyIncomeVnd', 'monthlyExpenseVnd', 'existingDebtPaymentVnd', 'liquidSavingsVnd', 'otherMonthlyDebtVnd'] as const

function profileOwner(session: SessionContext) {
  return session.kind === 'user' ? { userId: session.userId } : { guestSessionId: session.guestSessionId }
}

function serializeUser(user: UserDetails): SessionUser {
  return {
    id: user.id, email: user.email, displayName: user.fullName,
    avatarUrl: user.avatarUpdatedAt ? '/api/v1/profile/avatar/' + user.id + '?v=' + user.avatarUpdatedAt.getTime() : null,
    authProvider: AuthProvider.parse(user.authProvider), role: UserRole.parse(user.role),
  }
}

function serializeProfile(profile: FinancialProfile, debt?: Awaited<ReturnType<PortfolioService['trackedDebt']>>): FinancialProfileDto {
  return FinancialProfileSchema.parse({
    id: profile.id,
    userId: profile.userId,
    monthlyIncomeVnd: profile.monthlyIncomeVnd?.toFixed() ?? null,
    monthlyExpenseVnd: profile.monthlyExpenseVnd?.toFixed() ?? null,
    existingDebtPaymentVnd: debt?.trackedLoanCount ? debt.totalMonthlyDebtVnd : profile.existingDebtPaymentVnd?.toFixed() ?? null,
    ...(debt?.trackedLoanCount && { trackedLoanCount: debt.trackedLoanCount, trackedLoanPaymentVnd: debt.loanMonthlyDebtVnd }),
    ...(profile.userId && {
      otherMonthlyDebtVnd: debt?.trackedLoanCount ? debt.otherMonthlyDebtVnd : profile.otherMonthlyDebtVnd?.toFixed(),
      proactiveAlertsEnabled: profile.proactiveAlertsEnabled,
    }),
    liquidSavingsVnd: profile.liquidSavingsVnd?.toFixed() ?? null,
    riskAppetite: profile.riskAppetite,
    primaryGoal: profile.primaryGoal,
  })
}

function prismaError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

@Injectable()
export class ProfileAuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly portfolio?: PortfolioService,
    @Optional() private readonly presence?: PresenceService,
  ) {}

  private async serializeActiveProfile(profile: FinancialProfile, db: Prisma.TransactionClient = this.prisma) {
    const debt = profile.userId ? await this.portfolio?.trackedDebt(profile.userId, profile, db) : undefined
    return serializeProfile(profile, debt)
  }

  async getActiveProfile(session: SessionContext): Promise<FinancialProfileDto | null> {
    const profile = await this.prisma.financialProfile.findUnique({ where: profileOwner(session) })
    return profile ? this.serializeActiveProfile(profile) : null
  }

  async updateProfile(session: SessionContext, data: FinancialProfileUpdate, db: Prisma.TransactionClient = this.prisma): Promise<FinancialProfileDto> {
    for (const key of moneyFields) {
      const value = data[key]
      if (value == null) continue
      if (value.length > 19 || !/^\d{1,16}(?:\.\d{1,2})?$/.test(value)) {
        throw new BadRequestException({
          errorCode: 'ERR_VALIDATION_FAILED',
          message: 'Giá trị tiền phải có tối đa 16 chữ số nguyên và 2 chữ số thập phân.',
        })
      }
    }
    const owner = profileOwner(session)
    // An explicit declaration replaces the legacy debt estimate used for reconciliation.
    const debts = session.kind !== 'user' ? {}
      : data.otherMonthlyDebtVnd !== undefined && data.existingDebtPaymentVnd === undefined
        ? { existingDebtPaymentVnd: data.otherMonthlyDebtVnd }
        : data.existingDebtPaymentVnd !== undefined && data.otherMonthlyDebtVnd === undefined
          ? { otherMonthlyDebtVnd: null } : {}
    const profile = await db.financialProfile.upsert({
      where: owner,
      create: { ...data, ...debts, ...owner, id: randomUUID() },
      update: { ...data, ...debts, updatedAt: new Date() },
    })
    return this.serializeActiveProfile(profile, db)
  }

  async saveAvatar(id: string, input: Buffer) {
    let image: Buffer | undefined
    try {
      const jpeg = input.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      const png = input.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      const webp = input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP'
      if (!jpeg && !png && !webp) throw new BadRequestException('Ảnh phải là JPEG, PNG hoặc WebP.')
      try {
        image = await sharp(input, { limitInputPixels: 40000000 }).rotate().resize(256, 256, { fit: 'cover', position: 'attention' }).webp({ quality: 80 }).toBuffer()
      } catch { throw new BadRequestException('Không thể đọc ảnh chân dung.') }
      return await this.setAvatar(id, image.toString('base64'))
    } finally { input.fill(0); image?.fill(0) }
  }

  async setAvatar(id: string, avatarData: string | null) {
    const now = new Date()
    const user = await this.prisma.user.update({ where: { id }, data: { avatarData, avatarUpdatedAt: avatarData ? now : null, updatedAt: now }, select: publicUser })
    return { avatarUrl: serializeUser(user).avatarUrl }
  }

  async avatar(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { avatarData: true } })
    return user?.avatarData ? Buffer.from(user.avatarData, 'base64') : null
  }

  async getUser(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: publicUser })
    if (!user) throw new UnauthorizedException()
    return serializeUser(user)
  }

  async logoutAll(id: string) {
    try {
      await this.prisma.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } }, select: { id: true } })
    } catch (error) {
      if (prismaError(error, 'P2025')) throw new UnauthorizedException()
      throw error
    } finally {
      this.presence?.invalidateUser(id)
    }
  }

  async register(input: AuthRegister, guestSessionId?: string): Promise<SignedInUser> {
    const passwordHash = await hashPassword(input.password)
    return this.authenticate(guestSessionId, (tx) => tx.user.create({
      data: {
        id: randomUUID(), email: input.email, fullName: input.displayName,
        authProvider: 'EMAIL', passwordHash, role: 'USER',
      },
      select: authUser,
    }))
  }

  async login(input: AuthLogin, guestSessionId?: string): Promise<SignedInUser> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { ...publicUser, passwordHash: true },
    })
    const authorized = await verifyPassword(input.password, user?.authProvider === 'EMAIL' ? user.passwordHash : null)
    if (!authorized || !user) {
      throw new UnauthorizedException({ errorCode: 'ERR_UNAUTHORIZED', message: 'Email hoặc mật khẩu không chính xác.' })
    }
    return this.authenticate(guestSessionId, (tx) => tx.user.findUniqueOrThrow({
      where: { id: user.id }, select: authUser,
    }))
  }

  async oauthLogin(identity: OAuthIdentity, guestSessionId?: string): Promise<SignedInUser> {
    return this.authenticate(guestSessionId, async (tx) => {
      const where = { authProvider: identity.provider, providerUserId: identity.subject }
      const account = await tx.user.findFirst({ where, select: authUser })
      if (account) return account
      // OAuthService only returns email addresses verified by the provider.
      const existing = await tx.user.findUnique({ where: { email: identity.email }, select: authUser })
      if (existing?.role === 'ADMIN') throw this.accountConflict()
      if (existing) return existing
      return tx.user.create({
        data: { ...where, id: randomUUID(), email: identity.email, fullName: identity.name, role: 'USER' },
        select: authUser,
      })
    })
  }

  private accountConflict() {
    return new ConflictException({
      errorCode: 'ERR_VALIDATION_FAILED',
      message: 'Email này đã được đăng ký. Hãy đăng nhập bằng phương thức đã sử dụng.',
    })
  }

  private async authenticate(
    guestSessionId: string | undefined,
    getUser: (tx: Prisma.TransactionClient) => Promise<Prisma.UserGetPayload<{ select: typeof authUser }>>,
  ): Promise<SignedInUser> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const user = await getUser(tx)
          if (guestSessionId) await this.mergeGuest(tx, user.id, guestSessionId)
          return { ...serializeUser(user), sessionVersion: user.sessionVersion }
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      } catch (error) {
        // Concurrent merges can race on the unique profile owner before either transaction sees it.
        const conflict = prismaError(error, 'P2002')
        if (attempt < 3 && (prismaError(error, 'P2034') || conflict)) continue
        if (conflict) throw this.accountConflict()
        throw error
      }
    }
  }

  private async mergeGuest(tx: Prisma.TransactionClient, userId: string, guestSessionId: string) {
    const where = { guestSessionId, userId: null }
    const transfer = { where, data: { userId, guestSessionId: null } }
    // Audit linking takes the audit row lock before touching its thread.
    await tx.forensicAudit.updateMany(transfer)
    // Action confirmation locks the thread before it changes the profile.
    await tx.copilotThread.updateMany(transfer)
    const existingProfile = await tx.financialProfile.findUnique({ where: { userId }, select: { id: true } })
    // Preserve the old profile for historical calculation references while retiring its guest owner.
    await tx.financialProfile.updateMany({
      where, data: { guestSessionId: null, userId: existingProfile ? null : userId },
    })
    await tx.calculationSession.updateMany(transfer)
  }
}
