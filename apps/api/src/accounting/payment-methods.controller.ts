import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { paymentMethodSchema, updatePaymentMethodSchema } from '@barakah/contracts';
import { RequirePermission, TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { PaymentMethodsService } from './payment-methods.service.js';

const uuid = new ParseUUIDPipe();
const listQuery = z.object({ all: z.enum(['true', 'false']).optional() }).strict();

/** The business's payment methods: everyone recording a payment reads them; settings managers change them. */
@Controller('accounting/payment-methods')
export class PaymentMethodsController {
  constructor(@Inject(PaymentMethodsService) private readonly methods: PaymentMethodsService) {}

  @Get()
  @TenantMember()
  list(@Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.methods.list(actor().tenantId, q.all === 'true');
  }

  @Post()
  @RequirePermission('org:settings:edit')
  create(@Body(new ZodValidationPipe(paymentMethodSchema)) b: z.infer<typeof paymentMethodSchema>) {
    return this.methods.create(actor(), b);
  }

  @Patch(':id')
  @RequirePermission('org:settings:edit')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePaymentMethodSchema))
    b: z.infer<typeof updatePaymentMethodSchema>,
  ) {
    return this.methods.update(actor(), id, b);
  }

  @Post(':id/default')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  setDefault(@Param('id', uuid) id: string) {
    return this.methods.setDefault(actor(), id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async remove(@Param('id', uuid) id: string) {
    await this.methods.remove(actor(), id);
  }
}
