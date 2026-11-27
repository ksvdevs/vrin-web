import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, debounceTime, distinctUntilChanged, expand, forkJoin, Observable, reduce, Subscription } from 'rxjs';
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink, RouterOutlet } from '@angular/router';

import { DatePicker } from 'primeng/datepicker';
import { ConfirmationService, MessageService, type MenuItem } from 'primeng/api';
import { Menu } from 'primeng/menu';
import { Toast } from 'primeng/toast';

import {
  type ExpedienteFila,
} from '../../../core/models/expediente.model';
import type { Plantilla } from '../../../core/models/plantilla.model';
import { AuthService } from '../../../core/services/auth.service';
import {
  ExpedienteService,
  type FiltrosExpediente,
} from '../../../core/services/expediente.service';
import { PlantillaService, SeleccionService } from '../../../core/services/plantilla.service';
import { BadgeEtapa } from '../../../shared/badge-etapa/badge-etapa';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ValidacionExpediente } from '../../validacion/validacion-expediente';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-lista-expedientes',
  imports: [
    BadgeEtapa,
    ConfirmDialog,
    DatePicker,
    FormsModule,
    ReactiveFormsModule,
    RouterLink,
    RouterOutlet,
    Menu,
    Toast,
    ValidacionExpediente,
  ],
  templateUrl: './lista.html',
  styleUrl: './lista.scss',
})
export class ListaExpedientes implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly expedienteService = inject(ExpedienteService);
  private readonly plantillaService = inject(PlantillaService);
  private readonly seleccionService = inject(SeleccionService);
  private readonly mensajes = inject(MessageService);
  private readonly destroyRef = inject(DestroyRef);
  private cargaActual?: Subscription;

  protected readonly filas = signal<ExpedienteFila[]>([]);
  protected readonly filasVista = computed(() => this.filas().map((fila) => ({
    ...fila,
    fechaCorta: this.fechaCorta(fila.fecha_registro),
    inicialesDocente: this.iniciales(fila.docente.nombre_completo),
  })));
  protected readonly cargando = signal(false);
  protected readonly total = signal(0);
  protected readonly primeraFila = signal(0);
  protected readonly errorCarga = signal(false);
  protected readonly opcionesFila = signal<MenuItem[]>([]);
  protected readonly paginaActual = computed(() => Math.floor(this.primeraFila() / 5) + 1);
  protected readonly ultimaPagina = computed(() => Math.max(1, Math.ceil(this.total() / 5)));
  protected readonly paginas = computed(() => {
    const inicio = Math.max(1, Math.min(this.paginaActual() - 1, this.ultimaPagina() - 2));
    return Array.from({ length: Math.min(3, this.ultimaPagina()) }, (_, i) => inicio + i);
  });

  // HU-41 — selección vigente de plantillas (solo administrador).
  protected readonly plantillasCarta = signal<Plantilla[]>([]);
  protected readonly plantillasResolucion = signal<Plantilla[]>([]);
  protected readonly plantillasOpinionTecnica = signal<Plantilla[]>([]);
  protected readonly actualizandoPlantillas = signal(false);
  protected readonly seleccionCartaId = signal<number | null>(null);
  protected readonly seleccionResolucionId = signal<number | null>(null);
  protected readonly seleccionOpinionTecnicaId = signal<number | null>(null);
  protected readonly tipoCartaId = signal<number | null>(null);
  protected readonly tipoResolucionId = signal<number | null>(null);
  protected readonly tipoOpinionTecnicaId = signal<number | null>(null);

  protected readonly esSecretariaOAdmin = computed(() =>
    ['SECRETARIA', 'ADMINISTRADOR_GENERAL'].includes(this.auth.usuarioActual()?.rol_codigo ?? ''),
  );

  protected readonly esAdmin = computed(
    () => this.auth.usuarioActual()?.rol_codigo === 'ADMINISTRADOR_GENERAL',
  );

  protected readonly filtroForm = this.fb.group({
    busqueda: [''],
    validacion: [null as 'PENDIENTE' | 'VALIDADO' | null],
    desde: [null as Date | null],
    hasta: [null as Date | null],
  });

  private filtrosAplicados: FiltrosExpediente = {};

  ngOnInit(): void {
    if (this.esAdmin()) this.cargarSeleccionPlantillas();
    this.filtroForm.controls.busqueda.valueChanges
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.aplicarFiltros());
    this.destroyRef.onDestroy(() => this.cargaActual?.unsubscribe());
    this.cargar(1);
  }

  protected alCerrarRegistro(): void {
    this.cargar(this.paginaActual());
  }

  // HU-41 — plantillas activas por tipo + selección vigente (solo admin).
  private cargarSeleccionPlantillas(): void {
    const usuarioId = this.auth.usuarioActual()?.id;
    if (usuarioId === undefined) return;
    const cache = this.seleccionService.catalogo();
    if (cache?.usuarioId === usuarioId) {
      this.plantillasCarta.set(cache.cartas);
      this.plantillasResolucion.set(cache.resoluciones);
      this.plantillasOpinionTecnica.set(cache.opinionesTecnicas);
      this.seleccionCartaId.set(cache.cartaId);
      this.seleccionResolucionId.set(cache.resolucionId);
      this.seleccionOpinionTecnicaId.set(cache.opinionTecnicaId);
    }
    this.actualizandoPlantillas.set(true);
    forkJoin({ tipos: this.plantillaService.listarTipos(), plantillas: this.listarPlantillasActivas(), selecciones: this.seleccionService.listarVigentes() })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ tipos, plantillas, selecciones }) => {
          const cartas = plantillas.filter(p => p.tipo_documento?.codigo === 'CARTA' && p.sin_mapeo.length === 0);
          const resoluciones = plantillas.filter(p => p.tipo_documento?.codigo === 'RESOLUCION' && p.sin_mapeo.length === 0);
          const opinionesTecnicas = plantillas.filter(p => p.tipo_documento?.codigo === 'OPINION_TECNICA' && p.sin_mapeo.length === 0);
          this.tipoCartaId.set(tipos.find(t => t.codigo === 'CARTA')?.id ?? null);
          this.tipoResolucionId.set(tipos.find(t => t.codigo === 'RESOLUCION')?.id ?? null);
          this.tipoOpinionTecnicaId.set(tipos.find(t => t.codigo === 'OPINION_TECNICA')?.id ?? null);
          const cartaId = selecciones.find(s => s.tipo_documento?.codigo === 'CARTA')?.plantilla?.id ?? null;
          const resolucionId = selecciones.find(s => s.tipo_documento?.codigo === 'RESOLUCION')?.plantilla?.id ?? null;
          const opinionTecnicaId = selecciones.find(s => s.tipo_documento?.codigo === 'OPINION_TECNICA')?.plantilla?.id ?? null;
          this.plantillasCarta.set(cartas);
          this.plantillasResolucion.set(resoluciones);
          this.plantillasOpinionTecnica.set(opinionesTecnicas);
          this.seleccionCartaId.set(cartaId);
          this.seleccionResolucionId.set(resolucionId);
          this.seleccionOpinionTecnicaId.set(opinionTecnicaId);
          this.seleccionService.catalogo.set({ usuarioId, cartas, resoluciones, opinionesTecnicas, cartaId, resolucionId, opinionTecnicaId });
          this.actualizandoPlantillas.set(false);
        },
        error: () => {
          this.actualizandoPlantillas.set(false);
          this.mensajes.add({ severity: 'warn', summary: 'Plantillas no actualizadas', detail: 'No se pudo consultar la selección vigente. Vuelve a intentar recargando la lista.' });
        },
      });
  }

  private listarPlantillasActivas(): Observable<Plantilla[]> {
    return this.plantillaService.listar({ estado: 'ACTIVO' }, 1, 100).pipe(
      expand((respuesta) => respuesta.current_page < respuesta.last_page
        ? this.plantillaService.listar({ estado: 'ACTIVO' }, respuesta.current_page + 1, 100)
        : EMPTY),
      reduce((todas, respuesta) => [...todas, ...respuesta.data], [] as Plantilla[]),
    );
  }

  protected alCambiarPlantilla(tipoDocumentoId: number | null, plantillaId: number | null): void {
    if (tipoDocumentoId === null || plantillaId === null || this.actualizandoPlantillas() || !this.esAdmin()) {
      return;
    }
    const seleccion = tipoDocumentoId === this.tipoCartaId() ? this.seleccionCartaId
      : tipoDocumentoId === this.tipoResolucionId() ? this.seleccionResolucionId
      : tipoDocumentoId === this.tipoOpinionTecnicaId() ? this.seleccionOpinionTecnicaId : null;
    if (!seleccion) return;
    const anterior = seleccion();
    seleccion.set(plantillaId);
    this.actualizandoPlantillas.set(true);
    this.seleccionService
      .seleccionar({
        modulo: 'ARTICULOS',
        tipo_documento_id: tipoDocumentoId,
        plantilla_id: plantillaId,
      })
      .subscribe({
        next: () => {
          this.seleccionService.catalogo.update(cache => cache ? {
            ...cache,
            cartaId: this.seleccionCartaId(),
            resolucionId: this.seleccionResolucionId(),
            opinionTecnicaId: this.seleccionOpinionTecnicaId(),
          } : null);
          this.actualizandoPlantillas.set(false);
          this.mensajes.add({
            severity: 'success',
            summary: 'Plantilla seleccionada',
            detail: 'La selección vigente se actualizó (RN-13).',
          });
        },
        error: (error) => {
          seleccion.set(anterior);
          this.actualizandoPlantillas.set(false);
          this.mensajes.add({
            severity: 'error',
            summary: 'No se pudo seleccionar',
            detail:
              (error as { error?: { message?: string } })?.error?.message ??
              'Ocurrió un error inesperado.',
          });
        },
      });
  }

  protected cambiarPagina(pagina: number): void {
    if (pagina < 1 || pagina > this.ultimaPagina() || this.cargando()) return;
    this.primeraFila.set((pagina - 1) * 5);
    this.cargar(pagina);
  }

  protected abrirOpciones(event: Event, fila: ExpedienteFila, menu: Menu): void {
    event.stopPropagation();
    const opciones: MenuItem[] = [];
    if (this.puedeModificar(fila)) {
      opciones.push({ label: 'Editar expediente', icon: 'pi pi-pencil', command: () => this.editarFila(fila) });
    }
    if (this.puedeRetirar(fila)) {
      opciones.push({
        label: 'Retirar de la lista',
        icon: 'pi pi-times',
        command: () => this.confirmarRetirar(fila),
      });
    }
    if (this.puedeEliminar(fila)) {
      opciones.push({
        label: 'Eliminar definitivamente de la base de datos',
        icon: 'pi pi-trash',
        command: () => this.confirmarEliminar(fila),
      });
    }
    this.opcionesFila.set(opciones);
    menu.toggle(event);
  }

  protected puedeModificar(fila: ExpedienteFila): boolean {
    return this.esSecretariaOAdmin() && !fila.carta_opinion_generada && ['OBSERVADO', 'EN_REVISION_CALIDAD', 'VALIDADO_CALIDAD'].includes(fila.estado);
  }

  protected puedeRetirar(_fila: ExpedienteFila): boolean {
    return this.esAdmin();
  }

  protected puedeEliminar(_fila: ExpedienteFila): boolean {
    return this.esAdmin();
  }

  protected iniciales(nombre: string | null): string {
    return (
      (nombre ?? '')
        .replace(/^(dr\.?|dra\.?|mg\.?|lic\.?)\s+/i, '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join('')
        .toUpperCase() || '—'
    );
  }

  protected fechaCorta(fecha: string): string {
    const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fecha);
    if (!partes) return fecha;
    const meses = [
      'ene.',
      'feb.',
      'mar.',
      'abr.',
      'may.',
      'jun.',
      'jul.',
      'ago.',
      'sep.',
      'oct.',
      'nov.',
      'dic.',
    ];
    return `${partes[1]} ${meses[Number(partes[2]) - 1]} ${partes[3]}`;
  }

  protected aplicarFiltros(): void {
    const valores = this.filtroForm.getRawValue();
    this.filtrosAplicados = {
      busqueda: valores.busqueda?.trim() || undefined,
      validacion: valores.validacion ?? undefined,
      desde: this.fechaIso(valores.desde),
      hasta: this.fechaIso(valores.hasta),
    };
    this.primeraFila.set(0);
    this.cargar(1);
  }

  protected limpiarFiltros(): void {
    this.filtroForm.reset(
      { busqueda: '', validacion: null, desde: null, hasta: null },
      { emitEvent: false },
    );
    this.filtrosAplicados = {};
    this.primeraFila.set(0);
    this.cargar(1);
  }

  protected hayFiltros(): boolean {
    return Boolean(
      this.filtrosAplicados.busqueda ||
      this.filtrosAplicados.validacion ||
      this.filtrosAplicados.desde ||
      this.filtrosAplicados.hasta,
    );
  }

  protected navegar(fila: ExpedienteFila): void {
    this.router.navigate(['/expedientes', fila.id]);
  }

  protected editarFila(fila: ExpedienteFila): void {
    this.router.navigate(['/expedientes', fila.id, 'editar']);
  }

  private readonly confirmacion = inject(ConfirmationService);

  protected confirmarRetirar(fila: ExpedienteFila): void {
    this.confirmacion.confirm({
      message: `¿Retirar ${fila.codigo} de la lista? Sus datos y documentos permanecerán en la base de datos.`,
      header: 'Retirar expediente de la lista',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, retirar',
      rejectLabel: 'Cancelar',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => {
        this.cargando.set(true);
        this.expedienteService.eliminar(fila.id).subscribe({
          next: () => {
            this.mensajes.add({
              severity: 'success',
              summary: 'Expediente retirado',
              detail: `El expediente ${fila.codigo} dejó de aparecer en la lista. Sus datos se conservaron.`,
            });
            const pagina = Math.min(this.paginaActual(), Math.max(1, Math.ceil((this.total() - 1) / 5)));
            this.primeraFila.set((pagina - 1) * 5);
            this.cargar(pagina);
          },
          error: (error) => {
            this.cargando.set(false);
            this.mensajes.add({
              severity: 'error',
              summary: 'Error al retirar',
              detail: (error as any)?.error?.message ?? 'No se pudo retirar el expediente.',
            });
          },
        });
      },
    });
  }

  protected confirmarEliminar(fila: ExpedienteFila): void {
    this.confirmacion.confirm({
      message: `¿Eliminar definitivamente ${fila.codigo} de la base de datos? Se borrarán el expediente y sus registros asociados. Esta acción no se puede deshacer. Los archivos físicos se conservarán por la regla de archivo del sistema.`,
      header: 'Eliminar expediente de la base de datos',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, eliminar definitivamente',
      rejectLabel: 'Cancelar',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => {
        this.cargando.set(true);
        this.expedienteService.eliminarDefinitivo(fila.id).subscribe({
          next: () => {
            this.mensajes.add({
              severity: 'success',
              summary: 'Expediente eliminado',
              detail: `El expediente ${fila.codigo} y sus registros asociados se eliminaron de la base de datos.`,
            });
            const pagina = Math.min(
              this.paginaActual(),
              Math.max(1, Math.ceil((this.total() - 1) / 5)),
            );
            this.primeraFila.set((pagina - 1) * 5);
            this.cargar(pagina);
          },
          error: (error) => {
            this.cargando.set(false);
            this.mensajes.add({
              severity: 'error',
              summary: 'Error al eliminar',
              detail: (error as any)?.error?.message ?? 'No se pudo eliminar el expediente.',
            });
          },
        });
      },
    });
  }

  protected ejecutarAccion(fila: ExpedienteFila): void {
    if (fila.accion_principal.clave === 'validar') {
      this.abrirValidacion(fila);
    } else if (fila.accion_principal.clave === 'generar_opinion') {
      this.navegar(fila);
    } else if (fila.accion_principal.clave === 'generar_carta') {
      this.router.navigate(['/expedientes', fila.id], { queryParams: { paso: 1 } });
    } else {
      this.navegar(fila);
    }
  }

  protected readonly dialogoValidacion = signal(false);
  protected readonly expedienteValidar = signal<any>(null); // We fetch the full detail

  private abrirValidacion(fila: ExpedienteFila): void {
    this.cargando.set(true);
    this.expedienteService.obtener(fila.id).subscribe({
      next: (detalle) => {
        this.expedienteValidar.set(detalle);
        this.cargando.set(false);
        this.dialogoValidacion.set(true);
      },
      error: () => {
        this.cargando.set(false);
        this.mensajes.add({
          severity: 'error',
          summary: 'Error',
          detail: 'No se pudo cargar el expediente para validación.',
        });
      },
    });
  }

  protected alValidado(): void {
    this.dialogoValidacion.set(false);
    this.cargar(Math.floor(this.primeraFila() / 5) + 1);
  }

  protected cargar(pagina: number): void {
    this.cargaActual?.unsubscribe();
    this.cargando.set(true);
    this.errorCarga.set(false);
    this.cargaActual = this.expedienteService.listar(this.filtrosAplicados, pagina).subscribe({
      next: (respuesta) => {
        this.filas.set(respuesta.data);
        this.total.set(respuesta.meta.total);
        this.cargando.set(false);
      },
      error: (error) => {
        this.cargando.set(false);
        this.errorCarga.set(true);
        this.mensajes.add({
          severity: 'error',
          summary: 'Sin conexión',
          detail:
            (error as { error?: { message?: string } })?.error?.message ??
            'No se pudo obtener la bandeja de expedientes.',
        });
      },
    });
  }

  private fechaIso(fecha: Date | null): string | undefined {
    if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) {
      return undefined;
    }
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }
}
