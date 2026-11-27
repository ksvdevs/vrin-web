import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageService } from 'primeng/api';
import { Select } from 'primeng/select';
import { Textarea } from 'primeng/textarea';
import type { ExpedienteDetalle } from '../../core/models/expediente-detalle.model';
import { ExpedienteService } from '../../core/services/expediente.service';

type EstadoRequisito = 'cumple' | 'no_cumple';
type EstadoCarta = 'aceptada' | 'en_revision' | 'no_cumple';
type EstadoDeclaracion = 'verificada' | 'no_presentada';
type ClaveRequisito = 'revista_indexada' | 'alcance_reglamento' | 'afiliacion_universidad';

const ETAPA_REVISION_SUGERIDA = 'proceso de levantamiento de observaciones formuladas por los pares evaluadores';

const REQUISITOS: { clave: ClaveRequisito; etiqueta: string; ayuda: string }[] = [
  { clave: 'revista_indexada', etiqueta: '1. Revista indexada', ayuda: 'La revista se encuentra indexada en una base de datos admitida.' },
  { clave: 'alcance_reglamento', etiqueta: '2. Alcance del Reglamento', ayuda: 'El docente se encuentra comprendido en el artículo 4.' },
  { clave: 'afiliacion_universidad', etiqueta: '3. Afiliación institucional', ayuda: 'El artículo consigna la afiliación a la UNAMBA.' },
];

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-validacion-expediente',
  imports: [ReactiveFormsModule, Select, Textarea],
  templateUrl: './validacion-expediente.html',
  styleUrl: './validacion-expediente.scss',
})
export class ValidacionExpediente {
  private readonly fb = inject(FormBuilder);
  private readonly expedienteService = inject(ExpedienteService);
  private readonly mensajes = inject(MessageService);
  readonly visible = model(false);
  readonly expediente = input<ExpedienteDetalle | null>(null);
  readonly guardado = output<void>();
  protected readonly esReevaluacion = computed(() => ['VALIDADO_CALIDAD', 'NO_CUMPLE'].includes(this.expediente()?.estado ?? ''));
  protected readonly guardando = signal(false);
  protected readonly requisitos = REQUISITOS;
  protected readonly opciones = [
    { label: 'Cumple', value: 'cumple' },
    { label: 'No cumple', value: 'no_cumple' },
  ];
  protected readonly opcionesCarta: { label: string; value: EstadoCarta }[] = [
    { label: 'Cuenta con aceptación oficial verificada', value: 'aceptada' },
    { label: 'En revisión o levantamiento de observaciones', value: 'en_revision' },
    { label: 'No cumple', value: 'no_cumple' },
  ];
  protected readonly opcionesDeclaracion = [
    { label: 'Presentada y verificada', value: 'verificada' },
    { label: 'No presentada', value: 'no_presentada' },
  ];
  protected readonly formulario = this.fb.group({
    editorial_revista: ['', Validators.maxLength(255)],
    revista_indexada: [null as EstadoRequisito | null, Validators.required],
    alcance_reglamento: [null as EstadoRequisito | null, Validators.required],
    afiliacion_universidad: [null as EstadoRequisito | null, Validators.required],
    carta_aceptacion: [null as EstadoCarta | null, Validators.required],
    declaracion_jurada: [null as EstadoDeclaracion | null, Validators.required],
    etapa_revision: [ETAPA_REVISION_SUGERIDA, Validators.maxLength(255)],
    observacion: [''],
  });

  constructor() {
    this.formulario.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      const etapa = this.formulario.controls.etapa_revision;
      etapa.setValidators(this.formulario.controls.carta_aceptacion.value === 'en_revision' ? [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)] : [Validators.maxLength(255)]);
      etapa.updateValueAndValidity({ emitEvent: false });
    });
    effect(() => {
      if (!this.visible()) return;
      const anterior = this.esReevaluacion() ? this.expediente()?.validacion_calidad : null;
      const checklist = anterior?.checklist;
      this.formulario.reset({
        editorial_revista: anterior?.editorial_revista ?? '',
        revista_indexada: this.respuestaAnterior<EstadoRequisito>(checklist?.['revista_indexada']),
        alcance_reglamento: this.respuestaAnterior<EstadoRequisito>(checklist?.['alcance_reglamento']),
        afiliacion_universidad: checklist?.['afiliacion_universidad'] === true ? 'cumple' : checklist?.['afiliacion_universidad'] === false ? 'no_cumple' : this.respuestaAnterior<EstadoRequisito>(checklist?.['afiliacion_universidad']),
        carta_aceptacion: checklist?.['carta_aceptacion'] === true ? 'aceptada' : checklist?.['carta_aceptacion'] === false ? 'no_cumple' : this.respuestaAnterior<EstadoCarta>(checklist?.['carta_aceptacion']),
        declaracion_jurada: this.respuestaAnterior<EstadoDeclaracion>(checklist?.['declaracion_jurada']),
        etapa_revision: anterior?.etapa_revision ?? ETAPA_REVISION_SUGERIDA,
        observacion: anterior?.observacion ?? '',
      });
    });
  }

  private respuestaAnterior<T extends string>(valor: unknown): T | null {
    return typeof valor === 'string' && valor !== 'pendiente' ? valor as T : null;
  }

  get verificados(): number {
    return REQUISITOS.filter((r) => ['cumple', 'no_cumple'].includes(this.formulario.controls[r.clave].value ?? '')).length
      + Number(['aceptada', 'en_revision', 'no_cumple'].includes(this.formulario.controls.carta_aceptacion.value ?? ''))
      + Number(['verificada', 'no_presentada'].includes(this.formulario.controls.declaracion_jurada.value ?? ''));
  }

  get resultado(): 'CUMPLE' | 'NO_CUMPLE' | 'REVISAR' {
    if (this.verificados < 5) return 'REVISAR';
    const todosCumplen = REQUISITOS.every((r) => this.formulario.controls[r.clave].value === 'cumple')
      && ['aceptada', 'en_revision'].includes(this.formulario.controls.carta_aceptacion.value ?? '')
      && this.formulario.controls.declaracion_jurada.value === 'verificada';
    return todosCumplen ? 'CUMPLE' : 'NO_CUMPLE';
  }

  get opinionTipo(): 'FAVORABLE' | 'FAVORABLE_CONDICIONADA' | 'DESFAVORABLE' | 'INCOMPLETA' {
    if (this.resultado === 'REVISAR') return 'INCOMPLETA';
    if (this.resultado === 'NO_CUMPLE') return 'DESFAVORABLE';
    return this.formulario.controls.carta_aceptacion.value === 'en_revision' ? 'FAVORABLE_CONDICIONADA' : 'FAVORABLE';
  }

  protected fechaCorta(fecha: string | null | undefined): string {
    if (!fecha) return '—';
    const [anio, mes, dia] = fecha.slice(0, 10).split('-');
    return anio && mes && dia ? `${dia}/${mes}/${anio}` : fecha;
  }

  protected guardar(): void {
    if (this.formulario.invalid || this.resultado === 'REVISAR' || this.guardando()) {
      this.formulario.markAllAsTouched();
      return;
    }
    const expediente = this.expediente();
    if (!expediente) return;
    const valores = this.formulario.getRawValue();
    this.guardando.set(true);
    this.expedienteService.validar(expediente.id, {
      resultado: this.resultado,
      checklist: {
        revista_indexada: valores.revista_indexada!,
        alcance_reglamento: valores.alcance_reglamento!,
        afiliacion_universidad: valores.afiliacion_universidad!,
        carta_aceptacion: valores.carta_aceptacion!,
        declaracion_jurada: valores.declaracion_jurada!,
      },
      editorial_revista: valores.editorial_revista?.trim() || null,
      etapa_revision: valores.carta_aceptacion === 'en_revision' ? valores.etapa_revision?.trim() || null : null,
      observacion: valores.observacion?.trim() || null,
    }).subscribe({
      next: () => {
        this.guardando.set(false);
        this.mensajes.add({
          severity: this.resultado === 'CUMPLE' ? 'success' : 'warn',
          summary: this.resultado === 'CUMPLE' ? 'Expediente validado' : 'Expediente marcado No cumple',
          detail: `${expediente.codigo} · ${this.verificados}/5 requisitos verificados.`,
        });
        this.formulario.reset();
        this.guardado.emit();
      },
      error: (error) => {
        this.guardando.set(false);
        this.mensajes.add({
          severity: 'error',
          summary: 'No se pudo guardar la validación',
          detail: (error as { error?: { message?: string } })?.error?.message ?? 'Ocurrió un error inesperado.',
        });
      },
    });
  }
}
