import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MessageService } from 'primeng/api';
import { DatePicker } from 'primeng/datepicker';
import { Dialog } from 'primeng/dialog';
import { InputNumber } from 'primeng/inputnumber';
import { InputText } from 'primeng/inputtext';
import type { ExpedienteDetalle } from '../../core/models/expediente-detalle.model';
import { ExpedienteService, type OpinionTecnicaPayload } from '../../core/services/expediente.service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-opinion-tecnica-dialog',
  imports: [DatePicker, Dialog, InputNumber, InputText, ReactiveFormsModule],
  templateUrl: './opinion-tecnica-dialog.html',
  styleUrl: './opinion-tecnica-dialog.scss',
})
export class OpinionTecnicaDialog {
  private readonly fb = inject(FormBuilder);
  private readonly expedientes = inject(ExpedienteService);
  private readonly mensajes = inject(MessageService);

  readonly visible = model(false);
  readonly expediente = input<ExpedienteDetalle | null>(null);
  readonly guardado = output<void>();
  protected readonly cargando = signal(false);
  protected readonly guardando = signal(false);
  protected readonly formulario = this.fb.group({
    numero: [null as number | null, [Validators.required, Validators.min(1)]],
    fecha: [new Date(), Validators.required],
    serie: ['', Validators.required],
    denominacion_anio: ['', Validators.required],
    saludo_destinatario: ['', Validators.required],
    destinatario: ['', Validators.required],
    cargo_destinatario: ['', Validators.required],
    firmante: ['', Validators.required],
    cargo_firmante: ['', Validators.required],
  });

  constructor() {
    effect(() => {
      if (!this.visible() || !this.expediente()) return;
      const hoy = new Date();
      this.formulario.reset({ numero: null, fecha: hoy });
      this.cargando.set(true);
      this.expedientes.sugerirOpinionTecnica(hoy.getFullYear()).subscribe({
        next: (datos) => {
          if (!this.visible()) return;
          this.formulario.patchValue({ numero: datos.siguiente_numero, ...datos });
          this.cargando.set(false);
        },
        error: () => {
          this.cargando.set(false);
          this.mensajes.add({ severity: 'error', summary: 'Sin sugerencia de número', detail: 'Ingresa el número y los datos de emisión manualmente.' });
        },
      });
    });
  }

  protected codigoSugerido(): string {
    const numero = this.formulario.controls.numero.value;
    const fecha = this.formulario.controls.fecha.value;
    return numero && fecha ? `${String(numero).padStart(3, '0')}-${fecha.getFullYear()}-${this.formulario.controls.serie.value ?? ''}` : '—';
  }

  protected estadoRequisito(clave: string): string {
    if (clave === 'carta_aceptacion' && this.expediente()?.validacion_calidad?.opinion_tipo === 'FAVORABLE_CONDICIONADA') {
      return 'Cumple con condición';
    }
    const valor = this.expediente()?.validacion_calidad?.checklist?.[clave];
    if (valor === 'en_revision') return 'Cumple con condición';
    if (valor === 'cumple' || valor === 'aceptada' || valor === 'verificada' || valor === true) return 'Cumple';
    if (valor === 'no_cumple' || valor === 'no_presentada' || valor === false) return 'No cumple';
    return 'Sin evaluar';
  }

  protected guardar(): void {
    const expediente = this.expediente();
    if (!expediente || this.guardando() || this.cargando() || this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      return;
    }
    const datos = this.formulario.getRawValue();
    const fecha = datos.fecha!;
    const payload: OpinionTecnicaPayload = {
      numero: datos.numero!,
      fecha: `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`,
      serie: (datos.serie ?? '').trim(),
      denominacion_anio: (datos.denominacion_anio ?? '').trim(),
      saludo_destinatario: (datos.saludo_destinatario ?? '').trim(),
      destinatario: (datos.destinatario ?? '').trim(),
      cargo_destinatario: (datos.cargo_destinatario ?? '').trim(),
      firmante: (datos.firmante ?? '').trim(),
      cargo_firmante: (datos.cargo_firmante ?? '').trim(),
    };
    this.guardando.set(true);
    this.expedientes.generarOpinionTecnica(expediente.id, payload).subscribe({
      next: (respuesta) => {
        this.guardando.set(false);
        this.visible.set(false);
        this.mensajes.add({ severity: 'success', summary: 'Opinión técnica generada', detail: `CARTA N° ${respuesta.carta.codigo}` });
        this.guardado.emit();
      },
      error: (error) => {
        this.guardando.set(false);
        this.mensajes.add({ severity: 'error', summary: 'No se pudo generar la carta', detail: (error as { error?: { message?: string } })?.error?.message ?? 'Revisa la plantilla vigente y los datos de emisión.' });
      },
    });
  }
}
