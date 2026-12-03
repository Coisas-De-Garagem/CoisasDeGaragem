import { IsString, IsNotEmpty, IsEnum, IsOptional } from 'class-validator';
import { PaymentMethod } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePurchaseDto {
  @ApiProperty({
    example: 'product-id',
    description: 'ID do produto a ser comprado',
  })
  @IsNotEmpty()
  @IsString()
  productId: string;

  @ApiProperty({
    enum: PaymentMethod,
    example: PaymentMethod.PIX,
    description: 'Método de pagamento permitido (PIX, BOLETO, CARD, CASH)',
  })
  @IsNotEmpty({ message: 'Selecione uma forma de pagamento.' })
  @IsEnum(PaymentMethod, {
    message:
      'Forma de pagamento inválida. Use PIX, BOLETO, CARD ou CASH (dinheiro no evento).',
  })
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({
    example: '12345678909',
    description:
      'CPF ou CNPJ do comprador (obrigatório para pagamento via BOLETO)',
  })
  @IsOptional()
  @IsString()
  taxId?: string;

  @ApiPropertyOptional({
    example: 'Posso retirar no fim de semana',
    description: 'Notas adicionais sobre a compra',
  })
  @IsOptional()
  @IsString()
  notes?: string;
}
