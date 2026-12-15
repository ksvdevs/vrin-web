import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AbstractControl } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ExpedienteDetalle } from '../../../core/models/expediente-detalle.model';
import { AuthService } from '../../../core/services/auth.service';
import { ArchivoService } from '../../../core/services/archivo.service';
import { CartaVrinService } from '../../../core/services/carta-vrin.service';
import { DocumentoService } from '../../../core/services/documento.service';
import { ExpedienteService } from '../../../core/services/expediente.service';
import { ResolucionService } from '../../../core/services/resolucion.service';
import { ValidacionExpediente } from '../../validacion/validacion-expediente';
import { VistaExpediente } from './expediente';

describe('Etapas de carta VRIN y resolución', () => {
  let fixture: ComponentFixture<VistaExpediente>;
  let detalle: ExpedienteDetalle;
  let pasoQuery: string | null;
  let rolActual: string;
  const cartas = { sugerencia: () => of({ siguiente_numero: 67 }), actualizar: vi.fn(), preview: vi.fn(), previewPdf: vi.fn() };
  const resoluciones = { sugerencia: () => of({ siguiente_numero: 13 }), preview: vi.fn() };
  const documentos = { obtenerBlob: vi.fn(), estadoDrive: vi.fn(), autorizarDrive: vi.fn(), subirADrive: vi.fn() };
  const archivos = { obtenerBlob: vi.fn() };
  const api = {
    obtener: vi.fn(),
    validar: vi.fn(),
    generarCarta: vi.fn(),
    registrarRespuestaOpp: vi.fn(),
    actualizarRespuestaOpp: vi.fn(),
    actualizarResolucion: vi.fn(),
    subirArchivo: vi.fn(),
    registrarDesembolso: vi.fn(),
    actualizarDesembolso: vi.fn(),
    cerrarRendicion: vi.fn(),
    retirarComprobante: vi.fn(),
    analizarCartaOpp: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:carta-vrin');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    documentos.obtenerBlob.mockReturnValue(of(new Blob(['PDF'], { type: 'application/pdf' })));
    documentos.estadoDrive.mockReturnValue(of({ connected: true, folder_url: 'https://drive.google.com/drive/folders/carpeta-prueba' }));
    documentos.subirADrive.mockReturnValue(of({ id: 'archivo-drive-123', url: 'https://drive.google.com/file/d/archivo-drive-123/view', already_synced: false }));
    archivos.obtenerBlob.mockReturnValue(of(new Blob(['PDF'], { type: 'application/pdf' })));
    cartas.preview.mockReturnValue(of(new Blob(['DOCX'], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })));
    cartas.previewPdf.mockReturnValue(of(new Blob(['PDF'], { type: 'application/pdf' })));
    resoluciones.preview.mockReturnValue(of(new Blob(['PDF'], { type: 'application/pdf' })));
    pasoQuery = null;
    rolActual = 'SECRETARIA';
    detalle = {
      id: 1, codigo: 'ART-2026-000001', modulo: 'ARTICULOS', estado: 'VALIDADO_CALIDAD',
      etapa: 1, etapa_actual: 1, badge: { label: 'Validado', severity: 'success' },
      documentos_completos: true, carta_docente_numero: '017-2026', carta_docente_registro_numero: '1392-2026', carta_docente_registro_fecha: '2026-10-02', carta_docente_fecha: '2026-10-01',
      registro_mp_numero: null, cerrado_at: null, fecha_registro: '01/10/2026',
      docente: {
        id: 1, nombre_completo: 'Docente de prueba', dni: '12345678', grado: 'Dr.', tipo_contrato: 'NOMBRADO', categoria: null,
        email: null, escuela: { id: 1, nombre: 'Escuela de prueba' }, facultad: { id: 1, nombre: 'Ingeniería' },
      },
      articulo: { titulo: 'Artículo de prueba', revista: 'Revista', base_indexadora: 'Scopus', cuartil: 'Q1', monto_solicitado: 1500, doi: null },
      validacion_calidad: null,
      carta_opinion_tecnica: { numero: 15, anio: 2026, fecha: '2026-10-09', codigo: '015-2026-CALIDAD', tipo: 'FAVORABLE' },
      carta_vrin: null, respuesta_opp: null, resolucion: null, rendicion: null,
      archivos: [], observaciones: [], documentos_generados: [],
      transiciones_disponibles: [{ destino: 'EN_ESPERA_OPP', accion: { clave: 'generar_carta', etiqueta: 'Generar carta' }, habilitada: true }],
    };
    api.obtener.mockImplementation(() => of(detalle));
    api.generarCarta.mockImplementation(() => {
      esperarOpp();
      return of({ estado: 'EN_ESPERA_OPP' });
    });
    api.registrarRespuestaOpp.mockImplementation(() => {
      detalle = {
        ...detalle, estado: 'DISPONIBILIDAD_CONFIRMADA',
        respuesta_opp: { disponibilidad: 'SI', carta_numero: '017-OPP', carta_fecha: '2026-10-05', monto_aprobado: 1500,
          meta_presupuestal: '017', especifica_gasto: '2.3', fuente_financiamiento: 'Recursos',
          registro_vrin_numero: '123', registro_vrin_fecha: '2026-10-05', registrado_por: 'Secretaría' },
        transiciones_disponibles: [{ destino: 'RESOLUCION_EMITIDA', accion: { clave: 'generar_resolucion', etiqueta: 'Generar resolución' }, habilitada: true }],
      };
      return of({ estado: detalle.estado });
    });
    await TestBed.configureTestingModule({
      imports: [VistaExpediente],
      providers: [
        provideRouter([]), MessageService, ConfirmationService,
        { provide: ActivatedRoute, useValue: { snapshot: {
          paramMap: convertToParamMap({ id: '1' }),
          get queryParamMap() { return convertToParamMap(pasoQuery === null ? {} : { paso: pasoQuery }); },
        } } },
        { provide: ExpedienteService, useValue: api },
        { provide: CartaVrinService, useValue: cartas },
        { provide: AuthService, useValue: { usuarioActual: () => ({ rol_codigo: rolActual }) } },
        { provide: ResolucionService, useValue: resoluciones },
        { provide: ArchivoService, useValue: archivos },
        { provide: DocumentoService, useValue: documentos },
      ],
    }).compileComponents();
  });

  function esperarOpp(): void {
    detalle = {
      ...detalle, estado: 'EN_ESPERA_OPP', etapa_actual: 2,
      carta_vrin: { numero: '67', anio: 2026, fecha: '2026-10-05', ciudad: 'Abancay', carta_calidad: 'CARTA N° 015-2026-CALIDAD', registro_mp_calidad: 'REG-CAL-2026', estado: 'EMITIDA', emitida_por: 'Secretaría' },
      transiciones_disponibles: [{ destino: 'DISPONIBILIDAD_CONFIRMADA', accion: null, habilitada: true }],
    };
  }

  async function abrir(): Promise<void> {
    fixture = TestBed.createComponent(VistaExpediente);
    fixture.detectChanges();
    await fixture.whenStable();
    if (!detalle.carta_vrin) {
      fixture.componentInstance['cartaForm'].patchValue({
        carta_calidad: 'CARTA N° 015-2026-CALIDAD',
        registro_mp_calidad: 'REG-CAL-2026',
      });
    }
  }

  it('habilita Generar carta en el detalle tras validar, incluso con opinión no favorable', async () => {
    rolActual = 'CALIDAD';
    detalle.estado = 'EN_REVISION_CALIDAD';
    detalle.carta_opinion_tecnica = null;
    detalle.transiciones_disponibles = [{ destino: 'VALIDADO_CALIDAD', accion: { clave: 'validar', etiqueta: 'Validar Requisitos' }, habilitada: true }];
    await abrir();

    const botonCarta = (): HTMLButtonElement | undefined => Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find((boton) => boton.textContent?.includes('Generar carta'));
    expect(botonCarta()?.disabled).toBe(true);

    detalle = { ...detalle, estado: 'VALIDADO_CALIDAD', validacion_calidad: {
      resultado: 'CUMPLE', opinion_tipo: 'FAVORABLE', checklist: {}, observacion: null, validado_at: null, validado_por: null,
    } };
    fixture.componentInstance['detalle'].set(detalle);
    fixture.detectChanges();
    expect(botonCarta()?.disabled).toBe(false);

    detalle = { ...detalle, estado: 'NO_CUMPLE', validacion_calidad: { ...detalle.validacion_calidad!, resultado: 'NO_CUMPLE', opinion_tipo: 'DESFAVORABLE' } };
    fixture.componentInstance['detalle'].set(detalle);
    fixture.detectChanges();
    expect(botonCarta()?.disabled).toBe(false);

    detalle = { ...detalle, carta_opinion_tecnica: { numero: 92, anio: 2026, fecha: '2026-11-27', codigo: '092-2026-CALIDAD', tipo: 'DESFAVORABLE' } };
    fixture.componentInstance['detalle'].set(detalle);
    fixture.detectChanges();
    expect(botonCarta()?.disabled).toBe(false);
  });

  function boton(label: string): HTMLButtonElement {
    const botones = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
    const encontrado = botones.find((b) => b.textContent?.trim() === label);
    expect(encontrado, `Botón ${label}`).toBeDefined();
    return encontrado!;
  }

  it('descarga la carta de Calidad sin sincronizarla con Drive', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    rolActual = 'CALIDAD';
    pasoQuery = '0';
    detalle.carta_opinion_tecnica = { numero: 29, anio: 2026, fecha: '2026-11-26', codigo: '029-2026-FLC-VRIN-UNAMBA', tipo: 'FAVORABLE' };
    detalle.documentos_generados = [{ id: 29, tipo: 'OPINION_TECNICA', version: 1, nombre_archivo: 'CARTA_CALIDAD_029-2026-FLC-VRIN-UNAMBA_v1.docx', drive_file_id: null, pdf_path: null, es_vigente: true, generado_at: '2026-11-26 12:00:00', plantilla: null }];
    await abrir();
    fixture.componentInstance['descargarDocGenerado'](detalle.documentos_generados[0]);

    expect(documentos.obtenerBlob).toHaveBeenCalledWith(1, 29, 'docx', true);
    expect(documentos.subirADrive).not.toHaveBeenCalled();
  });

  it('oculta la carta de Calidad a Secretaria', async () => {
    pasoQuery = '0';
    detalle.carta_opinion_tecnica = { numero: 29, anio: 2026, fecha: '2026-11-26', codigo: '029-2026-FLC-VRIN-UNAMBA', tipo: 'FAVORABLE' };
    detalle.documentos_generados = [{ id: 29, tipo: 'OPINION_TECNICA', version: 1, nombre_archivo: 'CARTA_CALIDAD_029-2026-FLC-VRIN-UNAMBA_v1.docx', drive_file_id: null, pdf_path: null, es_vigente: true, generado_at: '2026-11-26 12:00:00', plantilla: null }];
    await abrir();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Ver carta de Calidad');
    expect(fixture.componentInstance['puedeVerCartaCalidad']()).toBe(false);
  });

  it('permite abrir la edición de un expediente validado antes de generar la carta', async () => {
    pasoQuery = '0';
    detalle.carta_opinion_tecnica = null;
    await abrir();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button[aria-label="Editar datos del expediente"]')).not.toBeNull();
  });

  it.each([
    ['EN_REVISION_CALIDAD', [false, true, true, true]],
    ['NO_CUMPLE', [false, true, true, true]],
    ['VALIDADO_CALIDAD', [false, false, true, true]],
    ['EN_ESPERA_OPP', [false, false, false, true]],
    ['DISPONIBILIDAD_CONFIRMADA', [false, false, false, true]],
    ['RESOLUCION_EMITIDA', [false, false, false, false]],
  ] as const)('bloquea los pasos futuros en %s', async (estado, bloqueados) => {
    detalle.estado = estado;
    pasoQuery = '3';
    await abrir();

    const pasos = Array.from(fixture.nativeElement.querySelectorAll('.pasos-solicitud button')) as HTMLButtonElement[];
    expect(pasos.map((paso) => paso.disabled)).toEqual([...bloqueados]);
    for (const indice of [1, 2, 3]) {
      if (bloqueados[indice]) {
        const actual = fixture.componentInstance['indiceActivoVisible']();
        fixture.componentInstance['cambiarPaso'](indice);
        expect(fixture.componentInstance['indiceActivoVisible']()).toBe(actual);
      }
    }
  });

  it('muestra Reevaluar solo a Calidad en el detalle evaluado y oculta el historial', async () => {
    rolActual = 'CALIDAD';
    detalle.carta_opinion_tecnica = null;
    detalle.estado = 'NO_CUMPLE';
    detalle.validacion_calidad = { resultado: 'NO_CUMPLE', checklist: { carta_aceptacion: false }, observacion: 'Falta carta', validado_at: '2026-10-09 09:00', validado_por: 'Calidad' };
    await abrir();

    expect(fixture.nativeElement.querySelector('.estado-registro')?.textContent?.trim()).toBe('No cumple');
    expect(fixture.nativeElement.textContent).not.toContain('Historial de evaluaciones');
    boton('Reevaluar').click();
    fixture.detectChanges();
    expect(fixture.componentInstance['drawerValidacion']()).toBe(true);
    expect(fixture.componentInstance['pasoDisponible'](1)).toBe(false);
  });

  it('permite reevaluar después de emitir la carta de Calidad mientras OPP no exista', async () => {
    rolActual = 'CALIDAD';
    detalle.estado = 'NO_CUMPLE';
    detalle.validacion_calidad = { resultado: 'NO_CUMPLE', checklist: { carta_aceptacion: 'no_cumple' }, observacion: 'Falta carta', validado_at: '2026-10-09 09:00', validado_por: 'Calidad' };
    detalle.carta_opinion_tecnica = { numero: 51, anio: 2026, fecha: '2026-11-27', codigo: '051-2026-CALIDAD', tipo: 'DESFAVORABLE' };
    await abrir();
    expect(boton('Reevaluar')).toBeDefined();
  });

  it('abre el paso 1 con Reevaluar cuando Calidad consulta un expediente que cumple', async () => {
    rolActual = 'CALIDAD';
    detalle.carta_opinion_tecnica = null;
    detalle.validacion_calidad = { resultado: 'CUMPLE', checklist: { carta_aceptacion: true }, observacion: null, validado_at: '2026-10-09 09:00', validado_por: 'Calidad' };
    await abrir();

    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(0);
    expect(boton('Reevaluar')).toBeDefined();
  });

  it('habilita el paso OPP solo al emitir una opinión favorable', async () => {
    detalle.carta_opinion_tecnica = null;
    await abrir();
    expect(fixture.componentInstance['pasoDisponible'](1)).toBe(false);

    detalle.carta_opinion_tecnica = { numero: 15, anio: 2026, fecha: '2026-10-09', codigo: '015-2026-CALIDAD', tipo: 'DESFAVORABLE' };
    fixture.componentInstance['detalle'].set({ ...detalle });
    expect(fixture.componentInstance['pasoDisponible'](1)).toBe(false);

    detalle.carta_opinion_tecnica = { ...detalle.carta_opinion_tecnica, tipo: 'FAVORABLE_CONDICIONADA' };
    fixture.componentInstance['detalle'].set({ ...detalle });
    expect(fixture.componentInstance['pasoDisponible'](1)).toBe(true);
  });

  it('muestra la carta en revisión como cumplimiento condicionado en el resumen', async () => {
    rolActual = 'CALIDAD';
    detalle.validacion_calidad = {
      resultado: 'CUMPLE', opinion_tipo: 'FAVORABLE_CONDICIONADA',
      checklist: { carta_aceptacion: 'en_revision', revista_indexada: 'cumple' },
      observacion: null, validado_at: '2026-10-09 09:00', validado_por: 'Calidad',
    };

    await abrir();

    const requisitos = [...fixture.nativeElement.querySelectorAll('.requisitos-solicitud li')] as HTMLElement[];
    expect(requisitos[0].textContent).toContain('CUMPLE CON CONDICIÓN');
    expect(requisitos[0].textContent).not.toContain('NO CUMPLE');
    expect(requisitos[0].querySelector('.pi-clock')).not.toBeNull();
    expect(requisitos[1].textContent).toContain('CUMPLE');
  });

  it('envía la nueva evaluación con observación opcional sin mostrar el historial', async () => {
    rolActual = 'CALIDAD';
    detalle.estado = 'NO_CUMPLE';
    detalle.carta_opinion_tecnica = null;
    detalle.validacion_calidad = {
      resultado: 'NO_CUMPLE',
      checklist: { carta_aceptacion: false, docente_ordinario_contratado: true, afiliacion_universidad: true },
      observacion: 'Falta carta', validado_at: '2026-10-09 09:00', validado_por: 'Calidad',
    };
    api.validar.mockReturnValue(of({ estado: 'VALIDADO_CALIDAD', validacion: {} }));
    await abrir();
    boton('Reevaluar').click();
    fixture.detectChanges();
    await fixture.whenStable();

    const drawer = fixture.debugElement.query(By.directive(ValidacionExpediente)).componentInstance as ValidacionExpediente;
    const formulario = drawer['formulario'];
    expect(formulario.controls.carta_aceptacion.value).toBe('no_cumple');
    formulario.patchValue({ carta_aceptacion: 'aceptada', revista_indexada: 'cumple', alcance_reglamento: 'cumple', declaracion_jurada: 'verificada' });
    expect(drawer.resultado).toBe('CUMPLE');
    formulario.controls.observacion.setValue('Se revisó nuevamente la carta.');
    expect(drawer.resultado).toBe('CUMPLE');
    drawer['guardar']();

    expect(api.validar).toHaveBeenCalledWith(1, {
      resultado: 'CUMPLE',
      checklist: { carta_aceptacion: 'aceptada', revista_indexada: 'cumple', alcance_reglamento: 'cumple', afiliacion_universidad: 'cumple', declaracion_jurada: 'verificada' },
      editorial_revista: null,
      etapa_revision: null,
      observacion: 'Se revisó nuevamente la carta.',
    });
    expect(fixture.nativeElement.textContent).not.toContain('Historial de evaluaciones');
  });

  it('oculta Reevaluar para Secretaría', async () => {
    detalle.validacion_calidad = { resultado: 'CUMPLE', checklist: { carta_aceptacion: true }, observacion: null, validado_at: '2026-10-09 09:00', validado_por: 'Calidad' };
    await abrir();
    expect(fixture.nativeElement.textContent).not.toContain('Reevaluar');
  });

  it('oculta Reevaluar a Calidad después de generar la carta', async () => {
    rolActual = 'CALIDAD';
    esperarOpp();
    pasoQuery = '0';
    await abrir();
    expect(fixture.nativeElement.textContent).not.toContain('Reevaluar');
  });

  it('muestra el formulario y la vista previa en el paso 2, sin respuesta OPP', async () => {
    await abrir();
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(1);
    expect((fixture.nativeElement.querySelector('#asunto_carta') as HTMLTextAreaElement).rows).toBe(3);
    expect(fixture.nativeElement.textContent).not.toContain('Fecha de aceptación');
    expect(fixture.nativeElement.querySelector('#carta_opp_numero')).toBeNull();
    expect(boton('Vista previa y guardar')).toBeDefined();
  });

  it('muestra la carta en el modal y permite guardar con el Word listo', async () => {
    pasoQuery = '1';
    await abrir();
    const componente = fixture.componentInstance;
    componente['confirmarGenerarCarta']();
    fixture.detectChanges();

    expect(cartas.preview).toHaveBeenCalledOnce();
    expect(cartas.previewPdf).toHaveBeenCalledOnce();
    expect(componente['cargandoVersionCarta']()).toBe(false);
    expect(componente['urlVersionCarta']()).not.toBeNull();
    expect(componente['borradorWordListo']()).toBe(true);
    expect(fixture.nativeElement.querySelector('iframe.pdf-carta-opp')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Abrir borrador Word');

    componente['generarCarta']();
    expect(api.generarCarta).toHaveBeenCalledOnce();
  });

  it('permite guardar aunque el PDF de la vista previa siga cargando', async () => {
    const pdfPendiente = new Subject<Blob>();
    cartas.previewPdf.mockReturnValue(pdfPendiente.asObservable());
    pasoQuery = '1';
    await abrir();
    const componente = fixture.componentInstance;
    componente['confirmarGenerarCarta']();

    expect(componente['borradorWordListo']()).toBe(true);
    expect(componente['cargandoVersionCarta']()).toBe(true);
    expect(componente['urlVersionCarta']()).toBeNull();
    componente['generarCarta']();
    expect(api.generarCarta).toHaveBeenCalledOnce();
  });

  it('permite pasar de la carta emitida a la respuesta OPP en Resolución', async () => {
    esperarOpp();
    pasoQuery = '1';
    await abrir();
    expect(fixture.nativeElement.textContent).not.toContain('Registrar Respuesta OPP');
    fixture.componentInstance['cambiarPaso'](2);
    fixture.detectChanges();
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(2);
    expect(fixture.nativeElement.querySelector('#carta_opp_numero')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Artículo de prueba');
  });

  it('registra fecha y monto de desembolso desde el paso 4', async () => {
    pasoQuery = '3';
    detalle.estado = 'RESOLUCION_EMITIDA';
    detalle.etapa_actual = 4;
    api.registrarDesembolso.mockReturnValue(NEVER);
    await abrir();

    expect(fixture.nativeElement.querySelector('.rendicion-principal')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.resumen-solicitud')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#monto_desembolsado')).not.toBeNull();
    boton('Registrar y activar plazo').click();
    fixture.detectChanges();

    expect(api.registrarDesembolso).toHaveBeenCalledWith(1, {
      fecha_desembolso: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      monto_desembolsado: 1500,
    });
  });

  it('permite corregir fecha y monto mientras la rendición está abierta', async () => {
    pasoQuery = '3';
    detalle.estado = 'POR_RENDIR';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-07', monto_desembolsado: 1500, fecha_limite: '2026-12-30',
      fecha_informe: null, estado: 'BORRADOR', dias_habiles_restantes: 60,
      con_retraso: false, cerrada_at: null, cerrada_por: null,
    };
    api.actualizarDesembolso.mockImplementation(() => {
      detalle = {
        ...detalle,
        rendicion: {
          ...detalle.rendicion!, fecha_desembolso: '2026-10-08',
          monto_desembolsado: 1750.50, fecha_limite: '2026-12-31',
        },
      };
      return of({});
    });
    await abrir();

    boton('Editar desembolso').click();
    fixture.detectChanges();
    expect(fixture.componentInstance['desembolsoForm'].controls.fecha_desembolso.value?.getDate()).toBe(7);
    expect(fixture.componentInstance['desembolsoForm'].controls.monto_desembolsado.value).toBe(1500);

    fixture.componentInstance['desembolsoForm'].patchValue({
      fecha_desembolso: new Date(2026, 9, 8), monto_desembolsado: 1750.50,
    });
    fixture.detectChanges();
    boton('Guardar cambios').click();

    expect(api.actualizarDesembolso).toHaveBeenCalledWith(1, {
      fecha_desembolso: '2026-10-08', monto_desembolsado: 1750.50,
    });
    fixture.detectChanges();
    expect(fixture.componentInstance['editandoDesembolso']()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('08/10/2026');
  });

  it('no ofrece editar el desembolso de una rendición cerrada', async () => {
    pasoQuery = '3';
    detalle.estado = 'RENDIDO';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-07', monto_desembolsado: 1500, fecha_limite: '2026-12-30',
      fecha_informe: '2026-12-15', estado: 'CERRADA', dias_habiles_restantes: 0,
      con_retraso: false, cerrada_at: '2026-12-15', cerrada_por: null,
    };
    await abrir();

    expect(fixture.nativeElement.textContent).not.toContain('Editar desembolso');
  });

  it('exige comprobantes y permite subir un PDF antes de cerrar la rendición', async () => {
    pasoQuery = '3';
    detalle.estado = 'POR_RENDIR';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-07', monto_desembolsado: 1500, fecha_limite: '2026-12-30',
      fecha_informe: null, estado: 'BORRADOR', dias_habiles_restantes: 60,
      con_retraso: false, cerrada_at: null, cerrada_por: null,
    };
    api.subirArchivo.mockReturnValue(NEVER);
    await abrir();

    expect(boton('Confirmar y cerrar rendición').disabled).toBe(true);
    const input = fixture.nativeElement.querySelector('#comprobante-rendicion') as HTMLInputElement;
    const archivo = new File(['PDF'], 'comprobante.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [archivo] });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    boton('Subir').click();

    expect(api.subirArchivo).toHaveBeenCalledWith(1, archivo, 'COMPROBANTE_RENDICION', 4);
  });

  it.each([
    ['comprobante.jpg', 'image/jpeg', 'JPG'],
    ['comprobante.png', 'image/png', 'PNG'],
  ])('permite subir y visualizar %s como imagen', async (nombre, mime, etiqueta) => {
    pasoQuery = '3';
    detalle.estado = 'POR_RENDIR';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-07', monto_desembolsado: 1500, fecha_limite: '2026-12-30',
      fecha_informe: null, estado: 'BORRADOR', dias_habiles_restantes: 60,
      con_retraso: false, cerrada_at: null, cerrada_por: null,
    };
    api.subirArchivo.mockReturnValue(NEVER);
    await abrir();

    const input = fixture.nativeElement.querySelector('#comprobante-rendicion') as HTMLInputElement;
    expect(input.accept).toContain('.jpg');
    expect(input.accept).toContain('.png');
    const archivo = new File(['imagen'], nombre, { type: mime });
    Object.defineProperty(input, 'files', { configurable: true, value: [archivo] });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    boton('Subir').click();
    expect(api.subirArchivo).toHaveBeenCalledWith(1, archivo, 'COMPROBANTE_RENDICION', 4);

    detalle = { ...detalle, archivos: [{
      id: 20, tipo: 'COMPROBANTE_RENDICION', etapa: 4, nombre_original: nombre,
      mime, tamano_bytes: archivo.size, sha256: null, created_at: '2026-10-09',
    }] };
    api.obtener.mockReturnValue(of(detalle));
    fixture.componentInstance['cargar'](1, true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.rendicion-lista .pdf-insignia')?.textContent).toBe(etiqueta);
    (fixture.nativeElement.querySelector('.rendicion-lista .p-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.modal-comprobante-imagen')).not.toBeNull();
  });

  it('muestra el comprobante cargado y permite cerrar con una fecha posterior al desembolso', async () => {
    pasoQuery = '3';
    detalle.estado = 'POR_RENDIR';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-10', monto_desembolsado: 1500, fecha_limite: '2027-01-05',
      fecha_informe: null, estado: 'BORRADOR', dias_habiles_restantes: 60,
      con_retraso: false, cerrada_at: null, cerrada_por: null,
    };
    api.subirArchivo.mockImplementation(() => {
      detalle = { ...detalle, archivos: [{
        id: 25, tipo: 'COMPROBANTE_RENDICION', etapa: 4, nombre_original: 'pago.pdf',
        mime: 'application/pdf', tamano_bytes: 123, sha256: null, created_at: '2026-10-10',
      }] };
      return of({ id: 25, nombre_original: 'pago.pdf', mime: 'application/pdf', tamano_bytes: 123 });
    });
    api.cerrarRendicion.mockReturnValue(of({ estado: 'RENDIDO' }));
    await abrir();

    expect(fixture.componentInstance['rendicionForm'].controls.fecha_informe.value!.getTime())
      .toBeGreaterThanOrEqual(new Date(2026, 9, 10).getTime());
    fixture.componentInstance['rendicionForm'].controls.fecha_informe.setValue(new Date(2026, 9, 10));
    const doiInput = fixture.nativeElement.querySelector('#doi_rendicion') as HTMLInputElement;
    expect(doiInput).not.toBeNull();
    expect(doiInput.required).toBe(true);
    const input = fixture.nativeElement.querySelector('#comprobante-rendicion') as HTMLInputElement;
    const archivo = new File(['PDF'], 'pago.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [archivo] });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    boton('Subir').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('pago.pdf');
    expect(boton('Confirmar y cerrar rendición').disabled).toBe(true);
    fixture.componentInstance['rendicionForm'].controls.doi.setValue('   ');
    fixture.detectChanges();
    expect(boton('Confirmar y cerrar rendición').disabled).toBe(true);
    fixture.componentInstance['rendicionForm'].controls.doi.setValue('10.1234/articulo.2026');
    fixture.componentInstance['rendicionForm'].controls.doi.markAsDirty();
    fixture.detectChanges();
    expect(boton('Confirmar y cerrar rendición').disabled).toBe(false);
    const confirmar = TestBed.inject(ConfirmationService);
    vi.spyOn(confirmar, 'confirm').mockImplementation((opciones) => {
      opciones.accept?.();
      return confirmar;
    });
    boton('Confirmar y cerrar rendición').click();
    expect(api.cerrarRendicion).toHaveBeenCalledWith(1, { fecha_informe: '2026-10-10', doi: '10.1234/articulo.2026' });
  });

  it('mantiene los cuatro pasos completos y destaca el paso consultado al navegar', async () => {
    pasoQuery = '1';
    detalle.estado = 'RENDIDO';
    detalle.etapa_actual = 4;
    detalle.rendicion = {
      fecha_desembolso: '2026-10-07', monto_desembolsado: 1500, fecha_limite: '2026-12-30',
      fecha_informe: '2026-10-22', estado: 'CERRADA', dias_habiles_restantes: 0,
      con_retraso: false, cerrada_at: '2026-10-22', cerrada_por: 'Secretaría',
    };
    detalle.articulo!.doi = '10.1234/articulo.2026';
    await abrir();
    fixture.componentInstance['cambiarPaso'](3);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('10.1234/articulo.2026');
    fixture.componentInstance['cambiarPaso'](1);
    fixture.detectChanges();

    const obtenerPasos = () => Array.from(fixture.nativeElement.querySelectorAll('.pasos-solicitud button')) as HTMLButtonElement[];
    expect(obtenerPasos()).toHaveLength(4);
    expect(obtenerPasos().every((paso) => paso.classList.contains('terminado') && !!paso.querySelector('.pi-check'))).toBe(true);
    expect(obtenerPasos()[1].classList.contains('activo-completado')).toBe(true);
    expect(obtenerPasos().every((paso) => !paso.disabled)).toBe(true);
    expect(fixture.nativeElement.querySelector('button[aria-label="Editar datos del expediente"]')).toBeNull();
    expect(obtenerPasos()[1].getAttribute('aria-current')).toBe('step');
    obtenerPasos()[2].click();
    fixture.detectChanges();
    expect(obtenerPasos()[2].classList.contains('activo-completado')).toBe(true);
    expect(obtenerPasos()[1].classList.contains('terminado')).toBe(true);
    expect(obtenerPasos()[1].classList.contains('activo-completado')).toBe(false);
  });

  it('abre el paso 2 con una opción visible para editar la carta vigente', async () => {
    esperarOpp();
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(1);
    const filaCarta = fixture.nativeElement.querySelector('.documento-generado') as HTMLElement;
    expect(filaCarta.querySelector('button[aria-label="Editar información de la carta"]')).toBeNull();
    const acciones = fixture.nativeElement.querySelectorAll('.acciones-carta-secundarias button') as NodeListOf<HTMLButtonElement>;
    expect(Array.from(acciones, (accion) => accion.textContent?.trim())).toEqual(['Editar información', 'Ver carta generada']);
    const editar = acciones[0];
    editar.click();
    fixture.detectChanges();
    expect(fixture.componentInstance['editandoCarta']()).toBe(true);
    expect(boton('Cancelar edición')).toBeDefined();
    expect(fixture.nativeElement.textContent).toContain('Se creará una nueva versión');
  });

  it.each(['DISPONIBILIDAD_CONFIRMADA', 'RESOLUCION_EMITIDA'] as const)(
    'mantiene Editar información junto a Ver carta generada en %s', async (estado) => {
      esperarOpp();
      pasoQuery = '1';
      detalle.estado = estado;
      detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
        pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
      await abrir();
      const acciones = fixture.nativeElement.querySelectorAll('.acciones-carta-secundarias button') as NodeListOf<HTMLButtonElement>;
      expect(Array.from(acciones, (accion) => accion.textContent?.trim())).toEqual(['Editar información', 'Ver carta generada']);
      expect(fixture.nativeElement.querySelector('.resumen-titulo button[aria-label="Editar información de la carta"]')).toBeNull();
      acciones[0].click();
      fixture.detectChanges();
      expect(fixture.componentInstance['editandoCarta']()).toBe(true);
    },
  );

  it('genera desde el paso 2 y permanece allí aunque la URL indique el paso 1', async () => {
    pasoQuery = '0';
    await abrir();
    const componente = fixture.componentInstance;
    componente['cambiarPaso'](1);
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('#registro_docente') as HTMLInputElement).value).toBe('1392-2026');
    expect(fixture.nativeElement.textContent).toContain('02/10/2026');
    componente['cartaForm'].patchValue({ numero_completo: 'CARTA Nº 0067-2026-VRIN-UNAMBA',
      fecha: new Date(2026, 9, 5), asunto: 'Asunto de prueba' });
    fixture.detectChanges();
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(api.generarCarta).not.toHaveBeenCalled();
    expect(componente['vistaCartaVrinVisible']()).toBe(true);
    componente['generarCarta']();
    fixture.detectChanges();
    expect(api.generarCarta).toHaveBeenCalledWith(1, expect.objectContaining({
      numero: 67, anio: 2026, asunto: 'Asunto de prueba', carta_docente_registro_fecha: '2026-10-02',
    }));
    expect(componente['indiceActivoVisible']()).toBe(1);
    expect(boton('Volver a expedientes')).toBeDefined();
  });

  it('guarda la respuesta en el paso 3 y habilita la resolución sin volver al paso 2', async () => {
    esperarOpp();
    detalle.articulo!.monto_solicitado = 1600;
    await abrir();
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(1);
    fixture.componentInstance['cambiarPaso'](2);
    fixture.detectChanges();
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(2);
    expect(fixture.nativeElement.querySelector('.resumen-expediente')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Preparar resolución VRIN');
    fixture.componentInstance['oppForm'].patchValue({ disponibilidad: 'SI', monto_aprobado: 1500,
      meta_presupuestal: '017', especifica_gasto: '2.3', fuente_financiamiento: 'Recursos',
      carta_numero: '017-OPP', carta_fecha: new Date(2026, 9, 5),
      registro_vrin_numero: '123', registro_vrin_fecha: new Date(2026, 9, 5) });
    fixture.componentInstance['resolucionForm'].patchValue({
      carta_especialista_investigacion: 'CARTA N° 042-2026',
      fecha_carta_especialista_investigacion: new Date(2026, 9, 4),
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Los montos no son iguales');
    expect(fixture.nativeElement.textContent).toContain('el monto solicitado tomará el valor aprobado');
    expect(boton('Guardar y previsualizar').disabled).toBe(false);
    boton('Guardar y previsualizar').click();
    fixture.detectChanges();
    expect(api.registrarRespuestaOpp).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance['indiceActivoVisible']()).toBe(2);
    expect(resoluciones.preview).toHaveBeenCalledWith(1, expect.objectContaining({ numero: 13, carta_especialista_investigacion: 'CARTA N° 042-2026', fecha_carta_especialista_investigacion: '2026-10-04' }));
    expect(boton('Generar y guardar resolución')).toBeDefined();
  });

  it('habilita guardar y previsualizar solo con todos los datos obligatorios', async () => {
    esperarOpp();
    pasoQuery = '2';
    await abrir();
    const opp = fixture.componentInstance['oppForm'];
    const resolucion = fixture.componentInstance['resolucionForm'];
    expect(boton('Guardar y previsualizar').disabled).toBe(true);

    opp.patchValue({ disponibilidad: 'SI', carta_numero: '017-OPP', carta_fecha: new Date(2026, 9, 5),
      registro_vrin_numero: '123', registro_vrin_fecha: new Date(2026, 9, 5),
      especifica_gasto: '2.3', meta_presupuestal: '017', fuente_financiamiento: 'Recursos', monto_aprobado: 1500 });
    resolucion.patchValue({ numero: 13, anio: 2026, fecha_emision: new Date(2026, 9, 7),
      carta_especialista_investigacion: 'CARTA N° 042-2026', fecha_carta_especialista_investigacion: new Date(2026, 9, 4) });
    fixture.detectChanges();
    expect(boton('Guardar y previsualizar').disabled).toBe(false);

    const obligatorios: AbstractControl[] = [
      opp.controls.carta_numero, opp.controls.carta_fecha, opp.controls.registro_vrin_numero,
      opp.controls.registro_vrin_fecha, opp.controls.especifica_gasto, opp.controls.meta_presupuestal,
      opp.controls.fuente_financiamiento, opp.controls.monto_aprobado,
      resolucion.controls.numero, resolucion.controls.anio, resolucion.controls.fecha_emision,
      resolucion.controls.carta_especialista_investigacion,
      resolucion.controls.fecha_carta_especialista_investigacion,
    ];
    for (const control of obligatorios) {
      const valor = control.value;
      control.setValue(null);
      fixture.detectChanges();
      expect(boton('Guardar y previsualizar').disabled).toBe(true);
      control.setValue(valor);
    }
    fixture.detectChanges();
    expect(boton('Guardar y previsualizar').disabled).toBe(false);
    expect(api.registrarRespuestaOpp).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).not.toContain('Generar y guardar resolución');
  });

  it('permite llenar la carta especialista después de guardar OPP y la envía a la vista previa', async () => {
    esperarOpp();
    pasoQuery = '2';
    detalle = {
      ...detalle, estado: 'DISPONIBILIDAD_CONFIRMADA', etapa_actual: 3,
      respuesta_opp: { disponibilidad: 'SI', carta_numero: '017-OPP', carta_fecha: '2026-10-05',
        monto_aprobado: 1500, meta_presupuestal: '017', especifica_gasto: '2.3',
        fuente_financiamiento: 'Recursos', registro_vrin_numero: '123',
        registro_vrin_fecha: '2026-10-06', registrado_por: 'Secretaría' },
      resolucion_borrador: { numero: 13, anio: 2026, fecha_emision: '2026-10-07',
        carta_especialista_investigacion: null, fecha_carta_especialista_investigacion: null },
      transiciones_disponibles: [{ destino: 'RESOLUCION_EMITIDA', accion: { clave: 'generar_resolucion', etiqueta: 'Generar resolución' }, habilitada: true }],
    };
    await abrir();
    expect(fixture.nativeElement.querySelector('#res_carta_especialista_pendiente')).not.toBeNull();
    const formulario = fixture.componentInstance['resolucionForm'];
    formulario.patchValue({ carta_especialista_investigacion: 'CARTA N° 042-2026',
      fecha_carta_especialista_investigacion: new Date(2026, 9, 4) });
    fixture.componentInstance['confirmarGenerarResolucion']();
    expect(resoluciones.preview).toHaveBeenCalledWith(1, expect.objectContaining({
      carta_especialista_investigacion: 'CARTA N° 042-2026',
      fecha_carta_especialista_investigacion: '2026-10-04',
    }));
  });

  it('solicita el PDF al abrir la carta aunque la conversión siga pendiente', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: null, es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    expect(documentos.obtenerBlob).not.toHaveBeenCalled();
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    fixture.detectChanges();
    expect(fixture.componentInstance['urlVersionCarta']()).not.toBeNull();
    expect(fixture.componentInstance['vistaBorrador']()).toBe(false);
    expect(fixture.nativeElement.querySelector('.columna-derecha iframe')).toBeNull();
    expect(documentos.obtenerBlob).toHaveBeenCalledWith(1, 9, 'pdf');
  });

  it('carga los datos al editar una resolución emitida y descarga la versión en Word', async () => {
    esperarOpp();
    pasoQuery = '2';
    detalle.estado = 'RESOLUCION_EMITIDA';
    detalle.etapa_actual = 3;
    detalle.respuesta_opp = { disponibilidad: 'SI', carta_numero: '017-OPP', carta_fecha: '2026-10-05',
      monto_aprobado: 1500, meta_presupuestal: '017', especifica_gasto: '2.3',
      fuente_financiamiento: 'Recursos', registro_vrin_numero: '123',
      registro_vrin_fecha: '2026-10-06', registrado_por: 'Secretaría' };
    detalle.resolucion = { numero: '13', anio: 2026, fecha_emision: '2026-10-07', carta_especialista_investigacion: 'CARTA N° 042-2026', fecha_carta_especialista_investigacion: '2026-10-04', estado: 'EMITIDA', emitida_por: 'Secretaría' };
    detalle.documentos_generados = [{ id: 10, tipo: 'RESOLUCION', version: 2,
      pdf_path: 'resolucion.pdf', es_vigente: true, generado_at: '2026-10-07', plantilla: null }];
    await abrir();
    expect(fixture.nativeElement.textContent).toContain('Resolución · Versión 2.docx');
    boton('Editar información').click();
    fixture.detectChanges();
    expect(fixture.componentInstance['oppForm'].controls.carta_numero.value).toBe('017-OPP');
    expect(fixture.componentInstance['resolucionForm'].controls.numero.value).toBe(13);
    expect(fixture.componentInstance['resolucionForm'].controls.carta_especialista_investigacion.value).toBe('CARTA N° 042-2026');
    expect(fixture.nativeElement.querySelector('#res_numero')).not.toBeNull();
    api.actualizarRespuestaOpp.mockReturnValue(of({ estado: 'RESOLUCION_EMITIDA' }));
    api.actualizarResolucion.mockReturnValue(of({}));
    fixture.componentInstance['guardarRespuestaOpp']();
    expect(api.actualizarRespuestaOpp).toHaveBeenCalledWith(1, expect.objectContaining({ carta_numero: '017-OPP' }));
    expect(resoluciones.preview).toHaveBeenCalledWith(1, expect.objectContaining({ numero: 13 }));
    fixture.componentInstance['generarResolucion']();
    expect(api.actualizarResolucion).toHaveBeenCalledWith(1, expect.objectContaining({ numero: 13, carta_especialista_investigacion: 'CARTA N° 042-2026' }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    (fixture.nativeElement.querySelector('button[aria-label="Descargar resolución en Word (.docx)"]') as HTMLButtonElement).click();
    expect(documentos.obtenerBlob).toHaveBeenCalledWith(1, 10, 'docx', false);
    expect(documentos.subirADrive).toHaveBeenCalledWith(1, 10);
    expect(fixture.componentInstance['detalle']()?.documentos_generados[0].drive_file_id).toBe('archivo-drive-123');
  });

  it('muestra en la resolución la carta y fecha vigentes del tab 2', async () => {
    esperarOpp();
    pasoQuery = '2';
    detalle.carta_vrin = {
      ...detalle.carta_vrin!,
      carta_calidad: 'CARTA N° 001-2026-FLC-VRIN-UNAMBA',
      fecha_carta_especialista_investigacion: '2026-12-01',
    };
    detalle.resolucion_borrador = {
      numero: 13, anio: 2026, fecha_emision: '2026-12-15',
      carta_especialista_investigacion: 'CARTA N° anterior',
      fecha_carta_especialista_investigacion: '2026-11-01',
    };
    await abrir();
    const form = fixture.componentInstance['resolucionForm'];
    expect(form.controls.carta_especialista_investigacion.value).toBe('N° 001-2026-FLC-VRIN-UNAMBA');
    expect(form.controls.fecha_carta_especialista_investigacion.value).toEqual(new Date(2026, 11, 1));
    expect((fixture.nativeElement.querySelector('#res_carta_especialista') as HTMLInputElement).readOnly).toBe(true);
    const fecha = fixture.nativeElement.querySelector('#res_fecha_carta_especialista') as HTMLInputElement;
    expect(fecha.readOnly).toBe(true);
    expect(fecha.value).toBe('01/12/2026');
  });

  it('usa la IA de la carta OPP para proponer datos editables antes de guardar', async () => {
    esperarOpp();
    pasoQuery = '2';
    api.subirArchivo.mockImplementation(() => {
      detalle = { ...detalle, archivos: [{ id: 31, tipo: 'CARTA_OPP', etapa: 3, nombre_original: 'respuesta.pdf',
        mime: 'application/pdf', tamano_bytes: 5, sha256: null, created_at: '2026-10-05' }] };
      return of({ nombre_original: 'respuesta.pdf' });
    });
    api.analizarCartaOpp.mockReturnValue(of({ datos: {
      disponibilidad: 'SI', monto_aprobado: 1500, meta_presupuestal: '017',
      especifica_gasto: '2.3.27.11', fuente_financiamiento: 'Recursos ordinarios',
      carta_numero: '017-2026-OPP', carta_fecha: '2026-10-05',
      registro_vrin_numero: '1538-2026-VRIN', registro_vrin_fecha: '2026-10-06',
    }, nombre_archivo: 'respuesta.pdf' }));
    await abrir();
    const tieneBotonAnalizar = () => Array.from(fixture.nativeElement.querySelectorAll('button'))
      .some((element) => (element as HTMLButtonElement).textContent?.trim() === 'Analizar');
    expect(tieneBotonAnalizar()).toBe(false);
    const archivo = new File(['carta'], 'respuesta.pdf', { type: 'application/pdf' });
    const selector = fixture.nativeElement.querySelector('#archivo_opp') as HTMLInputElement;
    Object.defineProperty(selector, 'files', { configurable: true, value: [archivo] });
    selector.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.etiqueta-archivo-opp')?.textContent).toContain('PDF');
    expect(fixture.nativeElement.querySelector('.nombre-archivo-opp')?.textContent).toContain('respuesta.pdf');
    fixture.componentInstance['subirEscaneoOpp']();
    fixture.detectChanges();
    expect(api.subirArchivo).toHaveBeenCalledWith(1, archivo, 'CARTA_OPP', 3);
    expect(api.analizarCartaOpp).not.toHaveBeenCalled();
    expect(boton('Ver')).toBeDefined();
    expect(boton('Analizar')).toBeDefined();
    fixture.componentInstance['modoOpp'].set('MANUAL');
    fixture.detectChanges();
    expect(tieneBotonAnalizar()).toBe(false);
    fixture.componentInstance['modoOpp'].set('IA');
    fixture.detectChanges();
    boton('Analizar').click();
    expect(archivos.obtenerBlob).toHaveBeenCalledWith(1, 31);
    expect(api.analizarCartaOpp).toHaveBeenCalledWith(1, expect.objectContaining({ name: 'respuesta.pdf' }));
    expect(fixture.componentInstance['oppForm'].controls.carta_numero.value).toBe('017-2026-OPP');
    expect(fixture.componentInstance['oppForm'].controls.meta_presupuestal.value).toBe('017');
    expect(fixture.componentInstance['oppForm'].controls.carta_fecha.value?.getFullYear()).toBe(2026);
  });

  it('permite corregir la respuesta OPP guardada antes de emitir la resolución', async () => {
    esperarOpp();
    detalle = { ...detalle, estado: 'DISPONIBILIDAD_CONFIRMADA', etapa_actual: 3,
      respuesta_opp: { disponibilidad: 'SI', monto_aprobado: 1500, meta_presupuestal: '017',
        especifica_gasto: '2.3', fuente_financiamiento: 'Recursos', carta_numero: '017-OPP',
        carta_fecha: '2026-10-05', registro_vrin_numero: '1538-VRIN', registro_vrin_fecha: '2026-10-06', registrado_por: 'Secretaría' },
      resolucion_borrador: { numero: 13, anio: 2026, fecha_emision: '2026-10-07', carta_especialista_investigacion: 'CARTA N° 042-2026', fecha_carta_especialista_investigacion: '2026-10-04' },
      transiciones_disponibles: [{ destino: 'RESOLUCION_EMITIDA', accion: { clave: 'generar_resolucion', etiqueta: 'Generar resolución' }, habilitada: true }],
    };
    api.actualizarRespuestaOpp.mockReturnValue(of({ estado: 'DISPONIBILIDAD_CONFIRMADA', etapa_actual: 3 }));
    await abrir();
    expect(boton('Editar información')).toBeDefined();
    boton('Editar información').click();
    fixture.detectChanges();
    expect(fixture.componentInstance['oppForm'].controls.meta_presupuestal.value).toBe('017');
    fixture.componentInstance['oppForm'].controls.meta_presupuestal.setValue('018');
    fixture.detectChanges();
    boton('Guardar y previsualizar').click();
    expect(api.actualizarRespuestaOpp).toHaveBeenCalledWith(1, expect.objectContaining({ meta_presupuestal: '018', resolucion_numero: 13 }));
  });

  it('permite volver a comprobar el PDF sin cerrar la vista de la carta', async () => {
    esperarOpp();
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: null, es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    documentos.obtenerBlob.mockReturnValue(NEVER);
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    fixture.componentInstance['cargandoVersionCarta'].set(false);
    fixture.componentInstance['esperaVistaCartaAgotada'].set(true);
    fixture.detectChanges();
    boton('Volver a comprobar').click();
    fixture.detectChanges();
    expect(fixture.componentInstance['vistaCartaVrinVisible']()).toBe(true);
    expect(fixture.componentInstance['esperaVistaCartaAgotada']()).toBe(false);
  });

  it('carga la carta docente solo al abrirla y la reutiliza después', async () => {
    detalle.archivos = [{ id: 2, tipo: 'CARTA_DOCENTE', etapa: 1,
      nombre_original: 'CARTA_DOCENTE_N°047.pdf', mime: 'application/pdf', tamano_bytes: 120,
      sha256: null, created_at: '2026-10-06' }];
    await abrir();
    fixture.componentInstance['cargar'](1, true);
    expect(archivos.obtenerBlob).not.toHaveBeenCalled();
    fixture.componentInstance['verCartaDocente']();
    fixture.componentInstance['verCartaDocente']();
    expect(archivos.obtenerBlob).toHaveBeenCalledTimes(1);
    expect(archivos.obtenerBlob).toHaveBeenCalledWith(1, 2);
  });

  it('abre la carpeta de Drive desde una carta anterior sin descargar el DOCX', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [
      { id: 10, tipo: 'CARTA_VRIN', version: 2, pdf_path: 'carta-v2.pdf', es_vigente: true, generado_at: '2026-10-07', plantilla: null },
      { id: 9, tipo: 'CARTA_VRIN', version: 1, nombre_archivo: 'CARTA_VRIN_067-2026_v1.docx', pdf_path: null, es_vigente: false, generado_at: '2026-10-06', plantilla: null },
    ];
    await abrir();
    const abrirDrive = vi.spyOn(window, 'open').mockImplementation(() => null);
    const botonDrive = fixture.nativeElement.querySelector('.historial-cartas button[aria-label="Abrir carpeta de cartas en Google Drive"]') as HTMLButtonElement;
    expect(botonDrive).not.toBeNull();
    botonDrive.click();
    expect(abrirDrive).toHaveBeenCalledWith(
      'https://drive.google.com/drive/folders/1Ps3pNZnwYAqUUlNGcWrVjuvnPxvXoRO8',
      '_blank',
      'noopener,noreferrer',
    );
    expect(documentos.obtenerBlob).not.toHaveBeenCalledWith(1, 9, 'docx', true);
    abrirDrive.mockRestore();
  });

  it('descarga la carta anterior con su número y versión para subirla a Drive', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [
      { id: 10, tipo: 'CARTA_VRIN', version: 2, pdf_path: 'carta-v2.pdf', es_vigente: true, generado_at: '2026-10-07', plantilla: null },
      { id: 9, tipo: 'CARTA_VRIN', version: 1, nombre_archivo: 'CARTA_VRIN_067-2026_v1.docx', pdf_path: null, es_vigente: false, generado_at: '2026-10-06', plantilla: null },
    ];
    await abrir();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('CARTA_VRIN_067-2026_v1.docx');
    });
    fixture.componentInstance['descargarDocGenerado'](detalle.documentos_generados[1]);
    expect(documentos.obtenerBlob).toHaveBeenCalledWith(1, 9, 'docx', true);
    expect(documentos.subirADrive).toHaveBeenCalledWith(1, 9);
    expect(click).toHaveBeenCalledOnce();
    expect(detalle.documentos_generados[1].drive_file_id).toBeUndefined();
    expect(fixture.componentInstance['detalle']()?.documentos_generados[1].drive_file_id).toBe('archivo-drive-123');
    click.mockRestore();
  });

  it('carga el PDF al abrir la carta vigente y lo reutiliza', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      nombre_archivo: 'CARTA_VRIN_067-2026_v1.docx', pdf_path: 'carta.pdf',
      es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    expect(documentos.obtenerBlob).not.toHaveBeenCalled();
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    expect(documentos.obtenerBlob).toHaveBeenCalledTimes(1);
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    expect(documentos.obtenerBlob).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expect(fixture.componentInstance['urlVersionCarta']()).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('CARTA_VRIN_067-2026_v1.docx');
  });

  it('espera la descarga en curso sin solicitar el PDF dos veces', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    const descarga = new Subject<Blob>();
    documentos.obtenerBlob.mockReturnValue(descarga.asObservable());
    await abrir();
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    expect(documentos.obtenerBlob).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance['cargandoVersionCarta']()).toBe(true);
    descarga.next(new Blob(['PDF'], { type: 'application/pdf' }));
    expect(fixture.componentInstance['cargandoVersionCarta']()).toBe(false);
    expect(fixture.componentInstance['urlVersionCarta']()).not.toBeNull();
  });

  it('permite reintentar la descarga de una versión sin perder la selección', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: null, es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    documentos.obtenerBlob.mockReturnValueOnce(throwError(() => new Error('Error de red')));
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    expect(fixture.componentInstance['errorVersionCarta']()).toBe(true);
    fixture.componentInstance['verVersionCarta'](detalle.documentos_generados[0]);
    expect(fixture.componentInstance['errorVersionCarta']()).toBe(false);
    expect(fixture.componentInstance['urlVersionCarta']()).not.toBeNull();
  });

  it('cancela la edición y restaura los datos de la carta vigente', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.carta_vrin!.asunto = 'Asunto vigente';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    const componente = fixture.componentInstance;
    componente['editarCarta']();
    expect(componente['cartaForm'].valid).toBe(true);
    expect(componente['cartaForm'].controls.numero_completo.valid).toBe(true);
    componente['cartaForm'].patchValue({ asunto: 'Cambio sin guardar' });
    componente['descartarCarta']();
    expect(componente['editandoCarta']()).toBe(false);
    expect(componente['cartaForm'].controls.asunto.value).toBe('Asunto vigente');
    expect(cartas.actualizar).not.toHaveBeenCalled();
  });

  it('guarda la edición como nueva versión y conserva el formulario ante un error', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    const componente = fixture.componentInstance;
    componente['editarCarta']();
    componente['cartaForm'].patchValue({ asunto: 'Asunto nuevo' });
    componente['confirmarGenerarCarta']();
    cartas.actualizar.mockReturnValueOnce(throwError(() => new Error('Conflicto')));
    componente['generarCarta']();
    expect(cartas.actualizar).toHaveBeenCalledWith(1, expect.objectContaining({ version_actual: 1, asunto: 'Asunto nuevo' }));
    expect(api.generarCarta).not.toHaveBeenCalled();
    expect(componente['editandoCarta']()).toBe(true);
    expect(componente['vistaCartaVrinVisible']()).toBe(true);
    expect(componente['guardandoCarta']()).toBe(false);
    cartas.actualizar.mockReturnValueOnce(of({}));
    componente['generarCarta']();
    expect(componente['editandoCarta']()).toBe(false);
    expect(componente['vistaCartaVrinVisible']()).toBe(false);
  });

  it('envía la versión que se empezó a editar aunque el detalle se actualice', async () => {
    esperarOpp();
    pasoQuery = '1';
    detalle.documentos_generados = [{ id: 9, tipo: 'CARTA_VRIN', version: 1,
      pdf_path: 'carta.pdf', es_vigente: true, generado_at: '2026-10-06', plantilla: null }];
    await abrir();
    const componente = fixture.componentInstance;
    componente['editarCarta']();
    componente['cartaForm'].patchValue({ asunto: 'Mi edición' });
    detalle = { ...detalle, documentos_generados: [{ ...detalle.documentos_generados[0], id: 10, version: 2 }] };
    componente['cargar'](1, true);
    cartas.actualizar.mockReturnValueOnce(throwError(() => new Error('Conflicto')));
    componente['generarCarta']();
    expect(cartas.actualizar).toHaveBeenCalledWith(1, expect.objectContaining({ version_actual: 1 }));
    expect(componente['cartaForm'].controls.asunto.value).toBe('Mi edición');
  });

  it('mantiene la respuesta OPP en consulta para usuarios sin permiso de registro', async () => {
    esperarOpp();
    detalle.transiciones_disponibles = [];
    await abrir();
    fixture.componentInstance['cambiarPaso'](2);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#carta_opp_numero')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Pendiente de registro por Secretaría');
    expect(api.registrarRespuestaOpp).not.toHaveBeenCalled();
  });
});
