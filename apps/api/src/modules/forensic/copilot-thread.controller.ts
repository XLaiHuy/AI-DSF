import { PassThrough } from 'node:stream'
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common'
import {
  CopilotActionRequestSchema, CopilotThreadChatSchema, CopilotThreadCreateSchema, CopilotThreadRenameSchema, UserMemorySettingsSchema,
  type CopilotThreadChat, type SessionContext,
} from '@fincopilot/shared-types'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { GuestSessionGuard } from '../../common/guest-session.guard'
import { RateLimit } from '../../common/rate-limit.guard'
import { ZodValidationPipe } from '../../common/zod-validation.pipe'
import { CopilotThreadService } from './copilot-thread.service'
import { UserMemoryService } from './user-memory.service'

const uuid = new ZodValidationPipe(z.uuid())

export function streamCopilotThread(threads: CopilotThreadService, session: SessionContext, id: string, body: CopilotThreadChat,
  reply: FastifyReply, auditId?: string) {
  if (reply.raw.destroyed) return
  const stream = new PassThrough()
  const controller = new AbortController()
  const close = () => { controller.abort(); stream.destroy() }
  reply.raw.once('close', close)
  stream.on('error', close)
  reply.header('Content-Type', 'text/event-stream; charset=utf-8')
    .header('Cache-Control', 'no-cache, no-transform')
    .header('Connection', 'keep-alive')
    .header('X-Accel-Buffering', 'no')
    .send(stream)
  const emit = (value: unknown) => {
    if (!reply.raw.destroyed && !stream.destroyed) stream.write(`data: ${JSON.stringify(value)}\n\n`)
  }
  void threads.chat(session, id, body, emit, controller.signal, auditId).catch(() => {
    if (!controller.signal.aborted) emit({ error: 'Chưa thể hoàn tất câu trả lời. Vui lòng thử lại.' })
  }).finally(() => {
    reply.raw.off('close', close)
    stream.end()
  })
}

@Controller('forensic')
@UseGuards(GuestSessionGuard)
export class CopilotThreadController {
  constructor(private readonly threads: CopilotThreadService) {}

  @Get('threads')
  list(@Req() request: FastifyRequest, @Query('auditId', new ZodValidationPipe(z.uuid().optional())) auditId?: string) {
    return this.threads.list(request.session, auditId)
  }

  @Post('threads')
  @RateLimit('forensic')
  create(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(CopilotThreadCreateSchema)) body: z.infer<typeof CopilotThreadCreateSchema>) {
    return this.threads.create(request.session, body)
  }

  @Get('threads/:id')
  detail(@Req() request: FastifyRequest, @Param('id', uuid) id: string) {
    return this.threads.detail(request.session, id)
  }

  @Patch('threads/:id')
  rename(@Req() request: FastifyRequest, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(CopilotThreadRenameSchema)) body: z.infer<typeof CopilotThreadRenameSchema>) {
    return this.threads.rename(request.session, id, body.title)
  }

  @Delete('threads/:id')
  @HttpCode(204)
  async remove(@Req() request: FastifyRequest, @Param('id', uuid) id: string) {
    await this.threads.remove(request.session, id)
  }

  @Post('threads/:id/chat')
  @RateLimit('forensic')
  @HttpCode(200)
  chat(@Req() request: FastifyRequest, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(CopilotThreadChatSchema)) body: CopilotThreadChat) {
    return this.threads.chat(request.session, id, body)
  }

  @Post('threads/:id/chat/stream')
  @RateLimit('forensic')
  @HttpCode(200)
  async chatStream(@Req() request: FastifyRequest, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(CopilotThreadChatSchema)) body: CopilotThreadChat, @Res() reply: FastifyReply) {
    await this.threads.assertOwned(request.session, id)
    streamCopilotThread(this.threads, request.session, id, body, reply)
  }

  @Post('actions/execute')
  @RateLimit('forensic')
  @HttpCode(200)
  execute(@Req() request: FastifyRequest,
    @Body(new ZodValidationPipe(CopilotActionRequestSchema)) body: z.infer<typeof CopilotActionRequestSchema>) {
    return this.threads.executeAction(request.session, body.threadId, body.confirmationToken)
  }
}

@Controller('profile/memories')
@UseGuards(GuestSessionGuard)
export class UserMemoryController {
  constructor(private readonly memory: UserMemoryService) {}

  @Get()
  list(@Req() request: FastifyRequest) { return this.memory.list(request.session) }

  @Put('settings')
  settings(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(UserMemorySettingsSchema)) body: z.infer<typeof UserMemorySettingsSchema>) {
    return this.memory.setEnabled(request.session, body.enabled)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: FastifyRequest, @Param('id', uuid) id: string) { await this.memory.remove(request.session, id) }

  @Delete()
  @HttpCode(204)
  async clear(@Req() request: FastifyRequest) { await this.memory.remove(request.session) }
}
