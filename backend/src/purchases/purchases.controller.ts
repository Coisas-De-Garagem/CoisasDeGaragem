import {
  Controller,
  Post,
  Patch,
  Body,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PurchasesService } from './purchases.service';
import { CreatePurchaseDto } from './dto/create-purchase.dto';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth-user.interface';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiBody,
} from '@nestjs/swagger';

@ApiTags('purchases')
@Controller('purchases')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@ApiBearerAuth()
export class PurchasesController {
  constructor(private readonly purchasesService: PurchasesService) {}

  @Get()
  @ApiOperation({
    summary: 'Listar compras do comprador',
    description:
      'Retorna uma lista paginada de compras feitas pelo usuário autenticado',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({
    name: 'status',
    required: false,
    type: String,
    description: 'Filtrar por status (PENDING, COMPLETED, CANCELLED, REFUNDED)',
  })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
  ) {
    const pageNumber = page ? parseInt(page, 10) : 1;
    const limitNumber = limit ? parseInt(limit, 10) : 20;

    return this.purchasesService.findAllByBuyer(
      user?.userId,
      isNaN(pageNumber) ? 1 : pageNumber,
      isNaN(limitNumber) ? 20 : limitNumber,
      status,
    );
  }

  @Post()
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Criar nova compra (arrematar produto)',
    description:
      'Cria uma nova compra/arremate de um produto usando PIX, BOLETO, CARD (via AbacatePay) ou CASH (dinheiro no evento).',
  })
  @ApiResponse({ status: 201, description: 'Compra criada com sucesso' })
  @ApiResponse({ status: 400, description: 'Dados inválidos' })
  @ApiResponse({ status: 401, description: 'Não autorizado' })
  @ApiResponse({ status: 409, description: 'Produto já reservado ou vendido' })
  @ApiBody({ type: CreatePurchaseDto })
  create(
    @Body() createPurchaseDto: CreatePurchaseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.purchasesService.create(createPurchaseDto, user.userId);
  }

  @Get('history')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Histórico de compras',
    description: 'Retorna todo o histórico de compras do usuário autenticado',
  })
  getHistory(@CurrentUser() user: AuthenticatedUser) {
    return this.purchasesService.findAllByBuyer(user?.userId);
  }

  @Get('sales')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Histórico de vendas',
    description: 'Retorna todo o histórico de vendas do usuário autenticado',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({
    name: 'status',
    required: false,
    type: String,
    description: 'Filtrar por status (PENDING, COMPLETED, CANCELLED, REFUNDED)',
  })
  getSales(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
  ) {
    const pageNumber = page ? parseInt(page, 10) : 1;
    const limitNumber = limit ? parseInt(limit, 10) : 20;

    return this.purchasesService.findAllBySeller(
      user?.userId,
      isNaN(pageNumber) ? 1 : pageNumber,
      isNaN(limitNumber) ? 20 : limitNumber,
      status,
    );
  }

  @Patch(':id/confirm-cash')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Confirmar recebimento em dinheiro',
    description:
      'Permite ao vendedor confirmar o pagamento presencial em dinheiro, marcando a venda como concluída e o produto como vendido.',
  })
  @ApiParam({ name: 'id', description: 'ID da venda' })
  confirmCash(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.purchasesService.confirmCashPurchase(id, user.userId);
  }

  @Patch(':id/revert-cash')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Reverter venda/reserva em dinheiro',
    description:
      'Permite ao vendedor voltar o produto para disponível (cancelando a reserva/venda) ou de vendido para reservado.',
  })
  @ApiParam({ name: 'id', description: 'ID da venda' })
  revertCash(
    @Param('id') id: string,
    @Body('targetStatus') targetStatus: 'available' | 'reserved' | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const safeTarget = targetStatus === 'reserved' ? 'reserved' : 'available';
    return this.purchasesService.revertCashPurchase(
      id,
      user.userId,
      safeTarget,
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Buscar compra por ID',
    description: 'Retorna os detalhes de uma compra específica',
  })
  @ApiParam({ name: 'id', description: 'ID da compra' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.purchasesService.findOne(id, user.userId);
  }
}
