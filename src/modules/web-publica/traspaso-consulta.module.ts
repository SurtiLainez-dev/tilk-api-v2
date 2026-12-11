import { Body, Controller, Header, Module, Post } from '@nestjs/common';
import { Public } from '../../auth/decorators/public.decorator.js';
import { TraspasoConsultaService } from './traspaso-consulta.service.js';

@Public()
@Controller('web/traspasos')
class TraspasoConsultaController {
    constructor(private readonly consulta: TraspasoConsultaService) {}

    @Post('acceso')
    @Header('Cache-Control', 'no-store')
    acceso(@Body() body: Record<string, unknown>) {
        if (body?.chasis !== undefined) return this.consulta.porChasis(body.documento, body.chasis);
        return this.consulta.porRecibo(body?.documento, body?.recibo);
    }

    @Post('elegir')
    @Header('Cache-Control', 'no-store')
    elegir(@Body() body: Record<string, unknown>) {
        return this.consulta.elegir(body?.acceso, body?.serie);
    }

    @Post('detalle')
    @Header('Cache-Control', 'no-store')
    detalle(@Body() body: Record<string, unknown>) {
        return this.consulta.detalle(body?.acceso, body?.slug, body?.serie);
    }
}

@Module({
    controllers: [TraspasoConsultaController],
    providers: [TraspasoConsultaService],
    exports: [TraspasoConsultaService],
})
export class TraspasoConsultaModule {}
