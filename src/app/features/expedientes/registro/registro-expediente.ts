import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { Subject, Subscription, catchError, debounceTime, distinctUntilChanged, forkJoin, of, switchMap } from 'rxjs';

import { ConfirmationService, MessageService } from 'primeng/api';
import { AutoComplete, type AutoCompleteCompleteEvent } from 'primeng/autocomplete';
import { Button } from 'primeng/button';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { DatePicker } from 'primeng/datepicker';
import { Dialog } from 'primeng/dialog';
import { InputNumber } from 'primeng/inputnumber';
import { InputText } from 'primeng/inputtext';
import { MultiSelect } from 'primeng/multiselect';
import { Select } from 'primeng/select';
import { Toast } from 'primeng/toast';

import { Docente } from '../../../core/models/docente.model';
import {
  BASES_INDEXADORAS,
  CUARTILES,
  type BaseIndexadora,
  type Cuartil,
  type EstadoExpediente,
  type Expediente,
  type ExpedientePayload,
  type OcrDatosCarta,
  type RespuestaDuplicidad,
  type ResultadoOcr,
  esRespuestaDuplicidad,
} from '../../../core/models/expediente.model';
import { AuthService } from '../../../core/services/auth.service';
import { ArchivoService } from '../../../core/services/archivo.service';
import { DocenteService } from '../../../core/services/docente.service';
import {
  ArchivoExpediente,
  ExpedienteService,
} from '../../../core/services/expediente.service';
import { DocenteFormulario } from '../../../shared/docente-formulario/docente-formulario';

interface SugerenciaDocente {
  label: string;
  valor: Docente;
}

const EXTENSIONES_PERMITIDAS = ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png'];
const EXTENSIONES_OCR = ['pdf', 'jpg', 'jpeg', 'png'];
const TAMANO_MAXIMO = 25 * 1024 * 1024; // 25 MB (replica ck_arch_tamano)

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-registro-expediente',
  imports: [
    AutoComplete,
    Button,
    ConfirmDialog,
    DatePicker,
    Dialog,
    DocenteFormulario,
    InputNumber,
    InputText,
    MultiSelect,
    ReactiveFormsModule,
    Select,
    Toast,
  ],
  templateUrl: './registro-expediente.html',
  styleUrl: './registro-expediente.scss',
})
export class RegistroExpediente implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly docenteService = inject(DocenteService);
  private readonly archivoService = inject(ArchivoService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly expedienteService = inject(ExpedienteService);
  private readonly mensajes = inject(MessageService);
  private readonly confirmacion = inject(ConfirmationService);
  private readonly route = inject(ActivatedRoute);

  protected readonly editandoId = signal<number | null>(null);
  protected readonly edicionValidada = signal(false);
  protected readonly guardando = signal(false);
  protected readonly expedienteCreado = signal<Expediente | null>(null);
  protected readonly cartaSubida = signal<ArchivoExpediente | null>(null);
  protected readonly vistaCartaVisible = signal(false);
  protected readonly modalCartaVisible = signal(false);
  protected readonly urlCarta = signal<SafeResourceUrl | null>(null);
  protected readonly cargandoCarta = signal(false);
  private blobUrlCarta?: string;
  protected readonly archivoSeleccionado = signal<File | null>(null);
  protected readonly archivoPreparado = signal<File | null>(null);
  protected readonly subiendo = signal(false);
  protected readonly analizando = signal(false);
  protected readonly resultadoOcr = signal<ResultadoOcr | null>(null);
  protected readonly pasoActual = signal<1 | 2>(1);
  protected readonly modoRegistro = signal<'ia' | 'manual'>('ia');

  protected readonly dialogoDocenteVisible = signal(false);

  protected readonly sugerencias = signal<SugerenciaDocente[]>([]);
  protected readonly buscandoDocenteOcr = signal(false);
  protected readonly avisoDocenteOcr = signal<string | null>(null);
  protected readonly candidatosDocenteOcr = signal<Docente[]>([]);
  private readonly docenteSeleccionado = signal<Docente | null>(null);
  private readonly busquedaDocente$ = new Subject<string>();
  private suscripcionBusqueda?: Subscription;
  private suscripcionDocente?: Subscription;
  private suscripcionDocenteOcr?: Subscription;
  private suscripcionAnalisis?: Subscription;
  private suscripcionCarta?: Subscription;

  protected readonly opcionesBase = BASES_INDEXADORAS.map((b) => ({ label: b, value: b }));
  protected readonly opcionesCuartil = CUARTILES.map((c) => ({ label: c, value: c }));
  protected readonly opcionesDocumentos = [
    { label: 'Sí', value: true },
    { label: 'No', value: false },
  ];

  protected readonly gradoDocente = computed(() => this.docenteSeleccionado()?.grado ?? null);
  protected readonly categoriaDocente = computed(() =>
    this.docenteSeleccionado()?.categoria?.replaceAll('_', ' ').toLowerCase() ?? null,
  );
  protected readonly facultadDocente = computed(
    () => this.docenteSeleccionado()?.escuela?.facultad?.nombre ?? null,
  );
  protected readonly escuelaDocente = computed(
    () => this.docenteSeleccionado()?.escuela?.nombre ?? null,
  );

  protected readonly formulario = this.fb.group({
    carta_docente_numero: ['', [Validators.required, Validators.maxLength(80)]],
    carta_docente_registro_numero: ['', [Validators.required, Validators.maxLength(80), Validators.pattern(/\S/)]],
    carta_docente_registro_fecha: [null as Date | null, Validators.required],
    carta_docente_fecha: [null as Date | null, Validators.required],
    docente: [null as SugerenciaDocente | null, [Validators.required, this.docenteValido]],
    revista: ['', [Validators.required, Validators.maxLength(255)]],
    bases_indexadoras: [[] as BaseIndexadora[], Validators.required],
    cuartil: [null as Cuartil | null, Validators.required],
    titulo: ['', Validators.required],
    monto_solicitado: [null as number | null, [Validators.required, Validators.min(0.01)]],
    doi: [''],
    documentos_completos: [null as boolean | null, Validators.required],
  }, { validators: this.validarOrdenFechasCarta });

  ngOnInit(): void {
    this.auth.verificarSesion().subscribe();

    const idStr = this.route.snapshot.paramMap.get('id');
    if (idStr) {
      const id = Number(idStr);
      this.editandoId.set(id);
      this.cargarParaEdicion(id);
    }

    this.suscripcionBusqueda = this.busquedaDocente$
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        switchMap((q) => q ? this.docenteService.buscarPorNombre(q).pipe(catchError(() => of([]))) : of([])),
      )
      .subscribe((docentes) => this.sugerencias.set(
        docentes.map((d) => ({ label: this.etiquetaDocente(d), valor: d })),
      ));

    this.suscripcionDocente = this.formulario.controls.docente.valueChanges.subscribe((valor) => {
      this.docenteSeleccionado.set(
        valor && typeof valor === 'object' && 'valor' in valor ? valor.valor : null,
      );
    });
  }

  ngOnDestroy(): void {
    if (this.blobUrlCarta) URL.revokeObjectURL(this.blobUrlCarta);
    this.suscripcionBusqueda?.unsubscribe();
    this.suscripcionDocente?.unsubscribe();
    this.suscripcionDocenteOcr?.unsubscribe();
    this.suscripcionAnalisis?.unsubscribe();
    this.suscripcionCarta?.unsubscribe();
  }

  protected alBuscarDocente(event: AutoCompleteCompleteEvent): void {
    this.busquedaDocente$.next(event.query.trim());
  }

  protected abrirNuevoDocente(): void {
    this.dialogoDocenteVisible.set(true);
  }

  protected alGuardarDocenteNuevo(docente: Docente): void {
    this.seleccionarDocente(docente);
  }

  private cargarParaEdicion(id: number): void {
    this.expedienteService.obtener(id).subscribe({
      next: (detalle) => {
        this.edicionValidada.set(detalle.estado === 'VALIDADO_CALIDAD');
        const docente = detalle.docente ? {
          ...detalle.docente,
          escuela: detalle.docente.escuela ? {
            ...detalle.docente.escuela,
            facultad: detalle.docente.facultad ?? undefined,
          } : undefined,
        } as unknown as Docente : null;
        const sugerencia: SugerenciaDocente | null = docente
          ? { label: detalle.docente?.nombre_completo ?? '', valor: docente }
          : null;
        
        let fechaCarta: Date | null = null;
        if (detalle.carta_docente_fecha) {
          const [anio, mes, dia] = detalle.carta_docente_fecha.split('-').map(Number);
          fechaCarta = new Date(anio, mes - 1, dia);
        }
        let fechaRegistro: Date | null = null;
        if (detalle.carta_docente_registro_fecha) {
          const [anio, mes, dia] = detalle.carta_docente_registro_fecha.split('-').map(Number);
          fechaRegistro = new Date(anio, mes - 1, dia);
        }

        this.formulario.patchValue({
          carta_docente_numero: detalle.carta_docente_numero,
          carta_docente_registro_numero: detalle.carta_docente_registro_numero ?? '',
          carta_docente_registro_fecha: fechaRegistro,
          carta_docente_fecha: fechaCarta,
          docente: sugerencia,
          revista: detalle.articulo?.revista,
          bases_indexadoras: (detalle.articulo?.bases_indexadoras?.length
            ? detalle.articulo.bases_indexadoras
            : [detalle.articulo?.base_indexadora]).filter(
              (base): base is BaseIndexadora => BASES_INDEXADORAS.includes(base as BaseIndexadora),
            ),
          cuartil: detalle.articulo?.cuartil as Cuartil,
          titulo: detalle.articulo?.titulo,
          monto_solicitado: detalle.articulo?.monto_solicitado,
          doi: detalle.articulo?.doi,
          documentos_completos: detalle.documentos_completos,
        });

        const cartaDocente = detalle.archivos?.find((a: any) => a.tipo === 'CARTA_DOCENTE');
        if (cartaDocente) {
          this.cartaSubida.set({
            ...cartaDocente,
            sha256: cartaDocente.sha256 ?? undefined,
            mime: cartaDocente.mime ?? undefined
          });
        }
      },
      error: () => {
        this.mensajes.add({ severity: 'error', summary: 'Error', detail: 'No se pudo cargar el expediente para edición.' });
        this.router.navigate(['/expedientes']);
      }
    });
  }

  protected cancelar(): void {
    this.router.navigate(['/expedientes']);
  }

  protected guardar(): void {
    if (this.guardando()) return;
    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      const controles = this.formulario.controls;
      const fechasFueraDeOrden = this.formulario.hasError('registroAnteriorCarta');
      if (controles.carta_docente_numero.invalid || controles.carta_docente_registro_numero.invalid || controles.carta_docente_registro_fecha.invalid || controles.carta_docente_fecha.invalid || controles.docente.invalid || fechasFueraDeOrden) {
        if (fechasFueraDeOrden) controles.carta_docente_registro_fecha.markAsTouched();
        this.pasoActual.set(1);
        this.mensajes.add({
          severity: 'warn',
          summary: fechasFueraDeOrden ? 'Fechas de carta inconsistentes' : 'Faltan datos de la carta o del docente',
          detail: fechasFueraDeOrden
            ? 'La fecha de registro debe ser igual o posterior a la fecha de la carta.'
            : 'Revisa los campos obligatorios marcados antes de registrar el expediente.',
        });
      } else {
        this.mensajes.add({
          severity: 'warn',
          summary: 'Faltan datos del artículo',
          detail: 'Revisa los campos obligatorios marcados antes de registrar el expediente.',
        });
      }
      return;
    }
    const payload = this.construirPayload();
    if (!payload) {
      return;
    }
    this.enviar(payload);
  }

  protected continuar(): void {
    if (this.analizando()) return;
    if (this.formulario.hasError('registroAnteriorCarta')) {
      this.formulario.controls.carta_docente_registro_fecha.markAsTouched();
      return;
    }
    this.pasoActual.set(2);
  }

  private validarOrdenFechasCarta(control: AbstractControl): ValidationErrors | null {
    const fechaCarta = control.get('carta_docente_fecha')?.value;
    const fechaRegistro = control.get('carta_docente_registro_fecha')?.value;
    if (!(fechaCarta instanceof Date) || Number.isNaN(fechaCarta.getTime())
      || !(fechaRegistro instanceof Date) || Number.isNaN(fechaRegistro.getTime())) {
      return null;
    }
    const diaCarta = fechaCarta.getFullYear() * 10000 + (fechaCarta.getMonth() + 1) * 100 + fechaCarta.getDate();
    const diaRegistro = fechaRegistro.getFullYear() * 10000 + (fechaRegistro.getMonth() + 1) * 100 + fechaRegistro.getDate();
    return diaRegistro < diaCarta ? { registroAnteriorCarta: true } : null;
  }

  protected seleccionarArchivo(event: Event): void {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0] ?? null;
    input.value = '';
    if (!archivo) {
      return;
    }
    const extension = archivo.name.split('.').pop()?.toLowerCase() ?? '';
    if (!EXTENSIONES_PERMITIDAS.includes(extension)) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Archivo no permitido',
        detail: 'La carta debe ser PDF, DOC, DOCX, JPG o PNG.',
      });
      return;
    }
    if (archivo.size > TAMANO_MAXIMO) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Archivo muy grande',
        detail: 'La carta no puede superar los 25 MB.',
      });
      return;
    }
    this.archivoSeleccionado.set(archivo);
  }

  protected seleccionarCartaOcr(event: Event): void {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0] ?? null;
    input.value = '';
    if (this.pasoActual() === 2) return;
    if (!archivo) {
      return;
    }
    const extension = archivo.name.split('.').pop()?.toLowerCase() ?? '';
    if (!EXTENSIONES_OCR.includes(extension)) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Archivo no permitido',
        detail: 'Para el análisis IA la carta debe ser PDF, JPG o PNG.',
      });
      return;
    }
    if (archivo.size > TAMANO_MAXIMO) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Archivo muy grande',
        detail: 'La carta no puede superar los 25 MB.',
      });
      return;
    }
    this.archivoSeleccionado.set(archivo);
  }

  protected analizarCarta(): void {
    const archivo = this.archivoPreparado();
    if (!archivo || this.analizando() || this.modoRegistro() !== 'ia' || this.pasoActual() === 2) {
      return;
    }
    this.analizando.set(true);
    this.suscripcionAnalisis = this.expedienteService.analizarCarta(archivo).subscribe({
      next: (resultado) => {
        if (this.archivoPreparado() !== archivo) return;
        this.analizando.set(false);
        if (this.modoRegistro() !== 'ia') return;
        this.resultadoOcr.set(resultado);
        this.aplicarOcr(resultado.datos);
      },
      error: (error) => {
        if (this.archivoPreparado() !== archivo) return;
        this.analizando.set(false);
        this.resultadoOcr.set(null);
        this.mensajes.add({
          severity: 'warn',
          summary: 'Análisis IA no disponible',
          detail: `${this.detalleError(error)} Puede completar el formulario manualmente.`,
        });
      },
    });
  }

  protected subirCartaInicial(): void {
    const archivo = this.archivoSeleccionado();
    if (!archivo || this.pasoActual() === 2) return;
    this.suscripcionAnalisis?.unsubscribe();
    this.suscripcionDocenteOcr?.unsubscribe();
    this.analizando.set(false);
    this.buscandoDocenteOcr.set(false);
    this.avisoDocenteOcr.set(null);
    this.candidatosDocenteOcr.set([]);
    this.resultadoOcr.set(null);
    this.archivoPreparado.set(archivo);
    this.archivoSeleccionado.set(null);
    this.limpiarVistaCarta();
    if (this.vistaCartaVisible()) this.prepararVistaCarta();
    this.mensajes.add({
      severity: 'info',
      summary: 'Carta preparada',
      detail: 'La carta se adjuntará al registrar el expediente.',
    });
  }

  protected cerrarBannerOcr(): void {
    this.resultadoOcr.set(null);
  }

  private aplicarOcr(datos: OcrDatosCarta): void {
    let fechaCarta: Date | null = null;
    if (datos.carta_docente_fecha) {
      const [anio, mes, dia] = datos.carta_docente_fecha.split('-').map(Number);
      if (anio && mes && dia) {
        fechaCarta = new Date(anio, mes - 1, dia);
      }
    }
    let fechaRegistro: Date | null = null;
    if (datos.carta_docente_registro_fecha) {
      const [anio, mes, dia] = datos.carta_docente_registro_fecha.split('-').map(Number);
      if (anio && mes && dia) {
        fechaRegistro = new Date(anio, mes - 1, dia);
      }
    }

    this.formulario.patchValue({
      carta_docente_numero: datos.carta_docente_numero || undefined,
      carta_docente_registro_numero: datos.carta_docente_registro_numero || undefined,
      carta_docente_registro_fecha: fechaRegistro ?? undefined,
      carta_docente_fecha: fechaCarta ?? undefined,
      titulo: datos.titulo || undefined,
      revista: datos.revista || undefined,
      bases_indexadoras: BASES_INDEXADORAS.includes(datos.base_indexadora as BaseIndexadora)
        ? [datos.base_indexadora as BaseIndexadora]
        : undefined,
      cuartil: CUARTILES.includes(datos.cuartil as Cuartil)
        ? (datos.cuartil as Cuartil)
        : undefined,
      monto_solicitado:
        datos.monto_solicitado && datos.monto_solicitado > 0
          ? Number(datos.monto_solicitado)
          : undefined,
      doi: datos.doi || undefined,
    });

    this.buscarDocenteOcr(datos);
  }

  private buscarDocenteOcr(datos: OcrDatosCarta): void {
    const nombre = this.limpiarNombre(datos.docente_nombre ?? '');
    this.suscripcionDocenteOcr?.unsubscribe();
    this.candidatosDocenteOcr.set([]);
    this.avisoDocenteOcr.set(null);

    if (nombre.split(/\s+/).length < 2) {
      this.avisoDocenteOcr.set('La carta no indica nombre y apellido legibles. Busca al docente por nombre y apellido.');
      return;
    }

    this.buscandoDocenteOcr.set(true);
    const partesNombre = nombre.split(/\s+/);
    const busquedaAlterna = partesNombre.length > 2 ? partesNombre.slice(-2).join(' ') : '';
    this.suscripcionDocenteOcr = forkJoin([
      this.docenteService.buscarPorNombre(nombre).pipe(catchError(() => of(null))),
      busquedaAlterna ? this.docenteService.buscarPorNombre(busquedaAlterna).pipe(catchError(() => of(null))) : of([] as Docente[]),
    ]).subscribe({
      next: ([porNombre, porNombreParcial]) => {
        this.buscandoDocenteOcr.set(false);
        if (porNombre === null && porNombreParcial === null) {
          this.avisoDocenteOcr.set('No se pudo consultar el padrón. Busca y selecciona al docente manualmente.');
          return;
        }
        const candidatos = [...new Map([...(porNombre ?? []), ...(porNombreParcial ?? [])]
          .map((docente) => [docente.id, docente])).values()];
        const coincidencias = candidatos.filter((docente) => this.coincideNombreApellido(nombre, docente));
        if (coincidencias.length === 1) {
          this.seleccionarDocente(coincidencias[0]);
          return;
        }

        this.formulario.controls.docente.setValue(null);
        this.candidatosDocenteOcr.set(candidatos);
        this.avisoDocenteOcr.set(candidatos.length
          ? 'Verifica el docente extraído y selecciona una coincidencia del padrón.'
          : `No encontramos a ${nombre} en el padrón. Búscalo o regístralo.`);
      },
      error: () => {
        this.buscandoDocenteOcr.set(false);
        this.avisoDocenteOcr.set('No se pudo consultar el padrón. Busca y selecciona al docente manualmente.');
      },
    });
  }

  protected seleccionarCoincidenciaDocente(docente: Docente): void {
    this.seleccionarDocente(docente);
  }

  private seleccionarDocente(docente: Docente): void {
    const sugerencia: SugerenciaDocente = { label: this.etiquetaDocente(docente), valor: docente };
    this.sugerencias.set([sugerencia]);
    this.formulario.controls.docente.setValue(sugerencia);
    this.avisoDocenteOcr.set(null);
    this.candidatosDocenteOcr.set([]);
  }

  private limpiarNombre(nombre: string): string {
    return nombre.replace(/[,.]/g, ' ').replace(/^(?:(?:dr|dra|mg|msc|ing|lic|abog|phd)\s+)+/i, '')
      .replace(/\s+/g, ' ').trim();
  }

  private normalizarNombre(nombre: string): string {
    return this.limpiarNombre(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('es').split(/\s+/).filter(Boolean).sort().join(' ');
  }

  private coincideNombreApellido(nombreOcr: string, docente: Docente): boolean {
    const partes = this.normalizarNombre(nombreOcr).split(' ').filter(Boolean);
    const nombres = this.normalizarNombre(docente.nombres).split(' ');
    const apellidos = this.normalizarNombre(`${docente.apellido_paterno} ${docente.apellido_materno ?? ''}`).split(' ');
    const completo = new Set([...nombres, ...apellidos]);
    return partes.length >= 2 && partes.every((parte) => completo.has(parte))
      && partes.some((parte) => nombres.includes(parte))
      && partes.some((parte) => apellidos.includes(parte));
  }

  protected subirCarta(): void {
    const expediente = this.expedienteCreado();
    const archivo = this.archivoSeleccionado();
    if (!expediente || !archivo || this.subiendo()) {
      return;
    }
    this.subiendo.set(true);
    this.expedienteService.subirCarta(expediente.id, archivo).subscribe({
      next: (guardado) => {
        this.subiendo.set(false);
        this.cartaSubida.set(guardado);
        this.archivoPreparado.set(null);
        this.archivoSeleccionado.set(null);
        this.mensajes.add({
          severity: 'success',
          summary: 'Carta adjuntada',
          detail: guardado.nombre_original,
        });
      },
      error: (error) => {
        this.subiendo.set(false);
        this.mensajes.add({
          severity: 'error',
          summary: 'No se pudo adjuntar la carta',
          detail: this.detalleError(error),
        });
      },
    });
  }

  protected finalizar(): void {
    this.router.navigate(['/expedientes']);
  }

  protected verCarta(): void {
    if (this.expedienteCreado()) {
      this.modalCartaVisible.set(true);
    } else {
      this.vistaCartaVisible.set(true);
    }
    this.prepararVistaCarta();
  }

  protected ocultarCarta(): void {
    this.vistaCartaVisible.set(false);
  }

  private prepararVistaCarta(): void {
    const seleccionado = this.archivoPreparado();
    const id = this.editandoId() ?? this.expedienteCreado()?.id;
    const carta = this.cartaSubida();
    if (!seleccionado && (!id || !carta)) {
      return;
    }
    if (!this.puedePrevisualizarCarta(seleccionado?.name ?? carta?.nombre_original ?? '')) return;
    if (this.urlCarta() || this.cargandoCarta()) return;
    if (seleccionado) {
      this.mostrarCarta(seleccionado);
      return;
    }
    this.cargandoCarta.set(true);
    this.suscripcionCarta = this.archivoService.obtenerBlob(id!, carta!.id).subscribe({
      next: (blob) => {
        this.cargandoCarta.set(false);
        this.mostrarCarta(blob);
      },
      error: () => {
        this.cargandoCarta.set(false);
        this.mensajes.add({
          severity: 'error',
          summary: 'No se pudo abrir la carta',
          detail: 'Intenta nuevamente.',
        });
      },
    });
  }

  private limpiarVistaCarta(): void {
    this.suscripcionCarta?.unsubscribe();
    if (this.blobUrlCarta) URL.revokeObjectURL(this.blobUrlCarta);
    this.blobUrlCarta = undefined;
    this.urlCarta.set(null);
    this.cargandoCarta.set(false);
  }

  private mostrarCarta(archivo: Blob): void {
    const nombre = this.archivoPreparado()?.name ?? this.cartaSubida()?.nombre_original ?? '';
    const extension = nombre.split('.').pop()?.toLowerCase();
    const tipo = extension === 'pdf' ? 'application/pdf' : extension === 'png' ? 'image/png' : 'image/jpeg';
    this.blobUrlCarta = URL.createObjectURL(new Blob([archivo], { type: tipo }));
    this.urlCarta.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.blobUrlCarta));
  }

  protected puedePrevisualizarCarta(nombre: string): boolean {
    return /\.(pdf|jpe?g|png)$/i.test(nombre);
  }

  protected descargarCarta(): void {
    const id = this.editandoId() ?? this.expedienteCreado()?.id;
    const carta = this.cartaSubida();
    if (!id || !carta) {
      return;
    }
    this.archivoService.obtenerBlob(id, carta.id, true).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = carta.nombre_original;
        enlace.click();
        URL.revokeObjectURL(url);
      },
      error: () => {
        this.mensajes.add({
          severity: 'error',
          summary: 'Descarga fallida',
          detail: 'No se pudo descargar la carta del docente.',
        });
      },
    });
  }

  protected mensajeError(control: AbstractControl): string {
    const errores = control.errors;
    if (!errores) {
      return '';
    }
    if (errores['servidor']) {
      return errores['servidor'] as string;
    }
    if (errores['required']) {
      return 'Obligatorio.';
    }
    if (errores['maxlength']) {
      return `No puede superar los ${(errores['maxlength'] as { requiredLength: number }).requiredLength} caracteres.`;
    }
    if (errores['pattern']) {
      return 'Ingresa un número de registro válido.';
    }
    if (errores['min']) {
      return 'Debe ser mayor que cero.';
    }
    return 'Valor no válido.';
  }

  protected etiquetaDocente(docente: Docente): string {
    const apellidos = [docente.apellido_paterno, docente.apellido_materno]
      .filter(Boolean)
      .join(' ');
    return `${apellidos}, ${docente.nombres} — ${docente.dni}`;
  }

  protected etiquetaEstado(estado: EstadoExpediente): string {
    const etiquetas: Partial<Record<EstadoExpediente, string>> = {
      OBSERVADO: 'Observado',
      EN_REVISION_CALIDAD: 'En revisión de Calidad',
    };
    return etiquetas[estado] ?? estado;
  }

  private docenteValido(control: AbstractControl) {
    const valor = control.value;
    return valor && typeof valor === 'object' && typeof valor.valor?.id === 'number'
      ? null
      : { required: true };
  }

  private construirPayload(): ExpedientePayload | null {
    const valores = this.formulario.getRawValue();
    const fecha = valores.carta_docente_fecha;
    const fechaRegistro = valores.carta_docente_registro_fecha;
    if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())
      || !(fechaRegistro instanceof Date) || Number.isNaN(fechaRegistro.getTime())) {
      return null;
    }
    const fechaIso = (valor: Date): string => `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, '0')}-${String(valor.getDate()).padStart(2, '0')}`;
    const docente = this.docenteSeleccionado();
    const facultadId = docente?.escuela?.facultad?.id;
    if (!docente || facultadId == null) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Docente incompleto',
        detail: 'El docente seleccionado no tiene una facultad asignada.',
      });
      return null;
    }
    return {
      carta_docente_numero: (valores.carta_docente_numero ?? '').trim(),
      carta_docente_registro_numero: (valores.carta_docente_registro_numero ?? '').trim(),
      carta_docente_registro_fecha: fechaIso(fechaRegistro),
      carta_docente_fecha: fechaIso(fecha),
      docente_id: docente.id,
      facultad_id: facultadId,
      titulo: (valores.titulo ?? '').trim(),
      revista: (valores.revista ?? '').trim(),
      bases_indexadoras: valores.bases_indexadoras ?? [],
      cuartil: valores.cuartil as Cuartil,
      monto_solicitado: valores.monto_solicitado ?? 0,
      doi: valores.doi?.trim() || null,
      documentos_completos: valores.documentos_completos ?? false,
    };
  }

  private enviar(payload: ExpedientePayload): void {
    this.guardando.set(true);
    const id = this.editandoId();
    
    if (id) {
      this.expedienteService.actualizar(id, payload).subscribe({
        next: () => {
          const archivoNuevo = this.archivoPreparado();
          if (!archivoNuevo) {
            this.guardando.set(false);
            this.mensajes.add({
              severity: 'success',
              summary: 'Expediente actualizado',
              detail: `Expediente actualizado con éxito.`,
            });
            this.router.navigate(['/expedientes']);
            return;
          }
          // Se eligió una carta de reemplazo: se sube antes de volver al listado.
          this.expedienteService.subirCarta(id, archivoNuevo).subscribe({
            next: () => {
              this.router.navigate(['/expedientes']);
            },
            error: (error) => {
              this.guardando.set(false);
              this.mensajes.add({
                severity: 'warn',
                summary: 'Expediente actualizado, pero no se pudo reemplazar la carta',
                detail: this.detalleError(error),
              });
              this.router.navigate(['/expedientes']);
            },
          });
        },
        error: (error) => {
          this.guardando.set(false);
          this.procesarErrorRegistro(error);
        },
      });
    } else {
      this.expedienteService.registrar(payload).subscribe({
        next: (respuesta) => {
          this.guardando.set(false);
          if (esRespuestaDuplicidad(respuesta)) {
            this.confirmarDuplicado(respuesta, payload);
          } else {
            this.alRegistrar(respuesta);
          }
        },
        error: (error) => {
          this.guardando.set(false);
          this.procesarErrorRegistro(error);
        },
      });
    }
  }

  private confirmarDuplicado(respuesta: RespuestaDuplicidad, payload: ExpedientePayload): void {
    this.confirmacion.confirm({
      header: 'Posible expediente duplicado',
      message: `${respuesta.advertencia}\n\nExistente: ${respuesta.existente.codigo}${respuesta.existente.estado ? ` (${respuesta.existente.estado})` : ''}`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Registrar de todos modos',
      rejectLabel: 'Cancelar',
      accept: () => this.enviar({ ...payload, confirmar_duplicado: true }),
    });
  }

  private alRegistrar(expediente: Expediente): void {
    this.mensajes.add({
      severity: 'success',
      summary: `Expediente ${expediente.codigo} registrado`,
      detail: `Estado: ${this.etiquetaEstado(expediente.estado)}`,
    });

    const archivo = this.archivoPreparado();
    if (!archivo) {
      this.expedienteCreado.set(expediente);
      return;
    }

    // La carta ya se eligió en el bloque OCR: se adjunta y se vuelve al listado.
    this.guardando.set(true);
    this.expedienteService.subirCarta(expediente.id, archivo).subscribe({
      next: () => {
        this.router.navigate(['/expedientes']);
      },
      error: (error) => {
        this.guardando.set(false);
        this.mensajes.add({
          severity: 'warn',
          summary: 'No se pudo adjuntar la carta',
          detail: this.detalleError(error),
        });
        this.expedienteCreado.set(expediente);
      },
    });
  }

  private procesarErrorRegistro(error: unknown): void {
    const respuesta = error as {
      status?: number;
      error?: { message?: string; errors?: Record<string, string[]> };
    };
    if (respuesta.status === 403) {
      this.mensajes.add({
        severity: 'error',
        summary: 'Sin permisos',
        detail: 'Tu rol no puede registrar expedientes.',
      });
      return;
    }
    const errores = respuesta.error?.errors;
    if (errores) {
      for (const [campo, mensajes] of Object.entries(errores)) {
        const nombreControl = campo === 'docente_id' ? 'docente' : campo;
        const control = this.formulario.get(nombreControl);
        if (control) {
          control.setErrors({ servidor: mensajes[0] });
          control.markAsTouched();
        }
      }
    }
    this.mensajes.add({
      severity: 'error',
      summary: 'No se pudo registrar el expediente',
      detail: respuesta.error?.message ?? this.detalleError(error),
    });
  }

  private detalleError(error: unknown): string {
    const mensaje = (error as { error?: { message?: string } })?.error?.message;
    return mensaje ?? 'Ocurrió un error inesperado.';
  }
}
