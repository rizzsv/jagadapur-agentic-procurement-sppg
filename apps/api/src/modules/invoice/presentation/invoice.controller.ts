import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  InvoiceQuerySchema,
  RecordInvoiceRequestSchema,
  type InvoiceDetail,
  type InvoiceList,
} from '@dapurjaga/shared';

import { CurrentUser, Roles } from '../../../common/decorators/auth.decorators.js';
import { ActiveUserGuard } from '../../../common/guards/active-user.guard.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { parseRequest } from '../../../common/validation/parse-request.js';
import { InvoiceService } from '../application/invoice.service.js';
import { InvoiceError } from '../domain/errors.js';

/**
 * Supplier bills (T-50, BACKEND.md §4).
 *
 * All three roles may read; only the Pengawas Keuangan records and matches.
 * There is no route that changes a bill: a wrong one is answered with a new one.
 */
@Controller({ path: 'invoices', version: '1' })
export class InvoiceController {
  public constructor(private readonly invoices: InvoiceService) {}

  @Get()
  public async findMany(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ): Promise<InvoiceList> {
    const { status } = parseRequest(InvoiceQuerySchema, query ?? {});
    return this.invoices.findMany(user, status);
  }

  @Get(':id')
  public async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<InvoiceDetail> {
    return mapErrors(async () => this.invoices.findDetail(id, user));
  }

  @Roles('PENGAWAS_KEUANGAN')
  @UseGuards(ActiveUserGuard)
  @Post()
  public async record(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<InvoiceDetail> {
    const request = parseRequest(RecordInvoiceRequestSchema, body);
    return mapErrors(async () => this.invoices.record(request, user));
  }

  /** The same matching the agent runs, for the button on one bill. */
  @Roles('PENGAWAS_KEUANGAN')
  @UseGuards(ActiveUserGuard)
  @Post(':id/match')
  @HttpCode(HttpStatus.OK)
  public async match(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<InvoiceDetail> {
    return mapErrors(async () => this.invoices.match(id, user));
  }
}

async function mapErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InvoiceError) {
      const { code, message, status } = error;
      throw new HttpException({ error: { code, message, details: {} } }, status);
    }
    throw error;
  }
}
