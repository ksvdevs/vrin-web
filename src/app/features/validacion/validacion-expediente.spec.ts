import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { vi } from 'vitest';
import { ExpedienteService } from '../../core/services/expediente.service';
import { ValidacionExpediente } from './validacion-expediente';

describe('Validación de Calidad', () => {
  it('solo aprueba cuando los cinco requisitos están verificados', async () => {
    const validar = vi.fn();
    await TestBed.configureTestingModule({
      imports: [ValidacionExpediente],
      providers: [
        { provide: ExpedienteService, useValue: { validar } },
        { provide: MessageService, useValue: { add: vi.fn() } },
      ],
    }).overrideComponent(ValidacionExpediente, { set: { template: '' } }).compileComponents();

    const componente = TestBed.createComponent(ValidacionExpediente).componentInstance;
    const controles = componente['formulario'].controls;
    expect(componente.resultado).toBe('REVISAR');
    expect(componente.verificados).toBe(0);
    expect(controles.revista_indexada.value).toBeNull();
    expect(controles.alcance_reglamento.value).toBeNull();
    expect(controles.afiliacion_universidad.value).toBeNull();
    expect(controles.carta_aceptacion.value).toBeNull();
    expect(controles.declaracion_jurada.value).toBeNull();
    expect(componente['opciones'].map(opcion => opcion.value)).toEqual(['cumple', 'no_cumple']);
    expect(componente['opcionesCarta'].map(opcion => opcion.value)).toEqual(['aceptada', 'en_revision', 'no_cumple']);
    expect(componente['opcionesDeclaracion'].map(opcion => opcion.value)).toEqual(['verificada', 'no_presentada']);
    controles.revista_indexada.setValue('cumple');
    controles.alcance_reglamento.setValue('cumple');
    controles.afiliacion_universidad.setValue('cumple');
    controles.carta_aceptacion.setValue('aceptada');
    expect(componente.resultado).toBe('REVISAR');
    controles.declaracion_jurada.setValue('verificada');
    expect(componente.resultado).toBe('CUMPLE');
    controles.observacion.setValue('Sí cumple con el Anexo 2.');
    expect(componente.resultado).toBe('CUMPLE');
    expect(controles.observacion.invalid).toBe(false);

    controles.observacion.setValue('');
    controles.declaracion_jurada.setValue('no_presentada');
    expect(componente.resultado).toBe('NO_CUMPLE');
    expect(controles.observacion.invalid).toBe(false);
    controles.observacion.setValue('No se presentó el Anexo 2.');
    expect(controles.observacion.valid).toBe(true);
  });
});
