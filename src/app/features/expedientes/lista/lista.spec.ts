import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Router } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ListaExpedientes } from './lista';
import { AuthService } from '../../../core/services/auth.service';
import { ExpedienteService } from '../../../core/services/expediente.service';
import { PlantillaService, SeleccionService } from '../../../core/services/plantilla.service';

describe('Selección de plantillas al volver a la lista', () => {
  const cache = { usuarioId: 1, cartas: [], resoluciones: [], opinionesTecnicas: [], cartaId: 7, resolucionId: 8, opinionTecnicaId: null };
  let selecciones: Subject<any[]>;
  let plantillas: Subject<any>;
  let seleccionService: { catalogo: ReturnType<typeof signal<any>>, listarVigentes: ReturnType<typeof vi.fn>, seleccionar: ReturnType<typeof vi.fn> };
  const auth = { usuarioActual: () => ({ id: 1, rol_codigo: 'ADMINISTRADOR_GENERAL' }), verificarSesion: vi.fn() };
  let plantillaService: { listar: ReturnType<typeof vi.fn>, listarTipos: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.clearAllMocks();
    selecciones = new Subject();
    plantillas = new Subject();
    seleccionService = { catalogo: signal({ ...cache }), listarVigentes: vi.fn(() => selecciones), seleccionar: vi.fn() };
    plantillaService = { listar: vi.fn(() => plantillas), listarTipos: vi.fn(() => of([
      { id: 1, codigo: 'CARTA', nombre: 'Carta' },
      { id: 2, codigo: 'RESOLUCION', nombre: 'Resolución' },
    ])) };
    await TestBed.configureTestingModule({
      imports: [ListaExpedientes],
      providers: [provideRouter([]), MessageService, ConfirmationService,
        { provide: AuthService, useValue: auth },
        { provide: ExpedienteService, useValue: { listar: () => of({ data: [], meta: { total: 0 } }) } },
        { provide: PlantillaService, useValue: plantillaService },
        { provide: SeleccionService, useValue: seleccionService },
      ],
    }).overrideComponent(ListaExpedientes, { set: { template: '' } }).compileComponents();
  });

  function abrir() {
    const fixture = TestBed.createComponent(ListaExpedientes);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('restaura la selección inmediatamente sin esperar otra consulta de sesión', () => {
    const componente = abrir();
    expect(componente['seleccionCartaId']()).toBe(7);
    expect(componente['seleccionResolucionId']()).toBe(8);
    expect(auth.verificarSesion).not.toHaveBeenCalled();
    expect(plantillaService.listar).toHaveBeenCalledWith({ estado: 'ACTIVO' }, 1, 100);
  });

  it('filtra por la validación y abre el detalle para generar la opinión', () => {
    const componente = abrir();
    componente['filtroForm'].controls.validacion.setValue('PENDIENTE');
    componente['aplicarFiltros']();
    expect(componente['filtrosAplicados'].validacion).toBe('PENDIENTE');
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    componente['ejecutarAccion']({ id: 31, accion_principal: { clave: 'generar_opinion' } } as never);
    expect(navegar).toHaveBeenCalledWith(['/expedientes', 31]);
  });

  it('actualiza opciones y selección juntas cuando terminan ambas consultas', () => {
    const componente = abrir();
    plantillas.next({ data: [{ id: 9, estado: 'ACTIVO', sin_mapeo: [], tipo_documento: { codigo: 'CARTA' } }] });
    plantillas.complete();
    expect(componente['seleccionCartaId']()).toBe(7);
    selecciones.next([{ tipo_documento: { codigo: 'CARTA' }, plantilla: { id: 9 } }]);
    selecciones.complete();
    expect(componente['seleccionCartaId']()).toBe(9);
    expect(componente['plantillasCarta']()[0].id).toBe(9);
    expect(seleccionService.catalogo().cartaId).toBe(9);
    expect(componente['actualizandoPlantillas']()).toBe(false);
  });

  it('restaura la selección guardada si falla el cambio de plantilla', () => {
    const componente = abrir();
    plantillas.next({ data: [] }); plantillas.complete();
    selecciones.next([{ tipo_documento: { codigo: 'CARTA' }, plantilla: { id: 7 } }]); selecciones.complete();
    seleccionService.seleccionar.mockReturnValue(throwError(() => new Error('Sin conexión')));
    componente['alCambiarPlantilla'](1, 9);
    expect(componente['seleccionCartaId']()).toBe(7);
    expect(seleccionService.catalogo().cartaId).toBe(7);
  });

  it('permite al administrador elegir la plantilla vigente de Calidad', () => {
    plantillaService.listarTipos.mockReturnValue(of([
      { id: 1, codigo: 'CARTA', nombre: 'Carta' },
      { id: 2, codigo: 'RESOLUCION', nombre: 'Resolución' },
      { id: 3, codigo: 'OPINION_TECNICA', nombre: 'Opinión técnica de Calidad' },
    ]));
    const componente = abrir();
    plantillas.next({ data: [
      { id: 21, estado: 'ACTIVO', sin_mapeo: [], tipo_documento: { id: 3, codigo: 'OPINION_TECNICA' } },
      { id: 22, estado: 'ACTIVO', sin_mapeo: ['otro_token'], tipo_documento: { id: 3, codigo: 'OPINION_TECNICA' } },
    ] });
    plantillas.complete();
    selecciones.next([{ tipo_documento: { codigo: 'OPINION_TECNICA' }, plantilla: { id: 21 } }]);
    selecciones.complete();
    expect(componente['plantillasOpinionTecnica']().map(p => p.id)).toEqual([21]);
    expect(componente['seleccionOpinionTecnicaId']()).toBe(21);

    seleccionService.seleccionar.mockReturnValue(of({ plantilla_id: 21 }));
    componente['alCambiarPlantilla'](3, 21);
    expect(seleccionService.seleccionar).toHaveBeenCalledWith({
      modulo: 'ARTICULOS', tipo_documento_id: 3, plantilla_id: 21,
    });
    expect(seleccionService.catalogo().opinionTecnicaId).toBe(21);
  });

  it('usa el ID real del tipo de documento al seleccionar', () => {
    plantillaService.listarTipos.mockReturnValue(of([
      { id: 10, codigo: 'CARTA', nombre: 'Carta' },
      { id: 20, codigo: 'RESOLUCION', nombre: 'Resolución' },
    ]));
    const componente = abrir();
    plantillas.next({ data: [{ id: 9, estado: 'ACTIVO', sin_mapeo: [], tipo_documento: { id: 10, codigo: 'CARTA' } }] });
    plantillas.complete();
    selecciones.next([]);
    selecciones.complete();
    seleccionService.seleccionar.mockReturnValue(of({ plantilla_id: 9 }));

    expect(componente['tipoCartaId']()).toBe(10);
    componente['alCambiarPlantilla'](10, 9);
    expect(seleccionService.seleccionar).toHaveBeenCalledWith({
      modulo: 'ARTICULOS', tipo_documento_id: 10, plantilla_id: 9,
    });
  });

  it('incluye plantillas activas de páginas posteriores', () => {
    plantillaService.listar.mockImplementation((_filtros: unknown, pagina: number) => of({
      data: [{ id: pagina, estado: 'ACTIVO', sin_mapeo: [], tipo_documento: { codigo: 'CARTA' } }],
      current_page: pagina, last_page: 2,
    }));
    const componente = abrir();
    selecciones.next([]);
    selecciones.complete();

    expect(plantillaService.listar).toHaveBeenCalledTimes(2);
    expect(componente['plantillasCarta']().map(p => p.id)).toEqual([1, 2]);
  });

  it('ofrece editar el expediente validado antes de generar la carta', () => {
    const componente = abrir();
    const fila = { id: 31, codigo: 'ART-2026-000031', estado: 'VALIDADO_CALIDAD' } as any;
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const menu = { toggle: vi.fn() } as any;

    expect(componente['puedeModificar'](fila)).toBe(true);
    componente['abrirOpciones'](new Event('click'), fila, menu);
    expect(componente['opcionesFila']().map(opcion => opcion.label)).toContain('Editar expediente');
    componente['opcionesFila']().find(opcion => opcion.label === 'Editar expediente')?.command?.({} as any);
    expect(navegar).toHaveBeenCalledWith(['/expedientes', 31, 'editar']);
    expect(componente['puedeModificar']({ ...fila, estado: 'EN_ESPERA_OPP' })).toBe(false);
  });
});

describe('Columnas del listado por rol', () => {
  it('muestra Validación solo a Calidad y ajusta la tabla para Administración y Secretaría', async () => {
    const usuarioActual = signal<{ id: number; rol_codigo: string }>({ id: 2, rol_codigo: 'CALIDAD' });
    await TestBed.configureTestingModule({
      imports: [ListaExpedientes],
      providers: [
        provideRouter([]), MessageService, ConfirmationService,
        { provide: AuthService, useValue: { usuarioActual } },
        { provide: ExpedienteService, useValue: { listar: () => of({ data: [], meta: { total: 0 } }) } },
        { provide: PlantillaService, useValue: {} },
        { provide: SeleccionService, useValue: {} },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ListaExpedientes);
    const tabla = () => fixture.nativeElement.querySelector('table') as HTMLTableElement;
    const encabezados = () => Array.from(tabla().querySelectorAll('th')).map((th) => th.textContent?.trim());
    fixture.detectChanges();
    await fixture.whenStable();

    expect(encabezados()).toContain('Validación');
    expect(tabla().querySelectorAll('col').length).toBe(6);
    expect(tabla().querySelector('td.estado-lista')?.getAttribute('colspan')).toBe('6');

    for (const rol_codigo of ['ADMINISTRADOR_GENERAL', 'SECRETARIA']) {
      usuarioActual.set({ id: 2, rol_codigo });
      fixture.detectChanges();
      expect(encabezados()).not.toContain('Validación');
      expect(tabla().querySelectorAll('col').length).toBe(5);
      expect(tabla().querySelector('td.estado-lista')?.getAttribute('colspan')).toBe('5');
    }
  });
});
