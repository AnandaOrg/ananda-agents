import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Inject } from '@nestjs/common';
import { customerFixSchema, newCustomerSchema, priceRequestSchema, takeOverSchema, type CustomerFixInput, type NewCustomerInput } from '@ananda-agents/shared';
import { CurrentUser, Roles, type AuthUser } from '../core/context';
import { ZodPipe } from '../core/zod.pipe';
import { CustomersService } from './customers.service';

@Roles('agent')
@Controller('customers')
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly customers: CustomersService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.customers.overview(user);
  }

  @Get('search')
  search(@CurrentUser() user: AuthUser, @Query('q') q = '') {
    return this.customers.search(user, String(q).slice(0, 100));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(newCustomerSchema)) body: NewCustomerInput) {
    return this.customers.create(user, body);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.detail(user, id);
  }

  @Post(':id/claim')
  claim(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.claim(user, id);
  }

  @Post(':id/take-over')
  takeOver(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(takeOverSchema)) body: { reason: string; note?: string }) {
    return this.customers.requestTakeOver(user, id, body.reason, body.note);
  }

  /** Fix and send: a customer the Admin sent back for changes goes for approval again. */
  @Put(':id')
  fix(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(customerFixSchema)) body: CustomerFixInput) {
    return this.customers.fix(user, id, body);
  }

  @Post(':id/remind-when-free')
  remindWhenFree(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.remindWhenFree(user, id);
  }

  @Post(':id/price-requests')
  priceRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(priceRequestSchema)) body: { targetUnitPriceCents: number; note?: string },
  ) {
    return this.customers.requestPrice(user, id, body.targetUnitPriceCents, body.note);
  }
}
