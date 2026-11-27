import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { adminGuard } from './auth.guard';

describe('Acceso al gestor de plantillas', () => {
  const usuarioActual = signal<{ rol_codigo: string } | null>(null);

  beforeEach(() => {
    usuarioActual.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: {
          usuarioActual,
          get estaAutenticado() { return usuarioActual() !== null; },
          verificarSesion: () => of(true),
        } },
      ],
    });
  });

  it('redirige a Calidad al inicio aunque abra la URL directamente', () => {
    usuarioActual.set({ rol_codigo: 'CALIDAD' });

    const resultado = TestBed.runInInjectionContext(() => adminGuard({} as never, {} as never));

    expect(resultado).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(resultado as UrlTree)).toBe('/');
  });

  it('permite el acceso al administrador', () => {
    usuarioActual.set({ rol_codigo: 'ADMINISTRADOR_GENERAL' });

    expect(TestBed.runInInjectionContext(() => adminGuard({} as never, {} as never))).toBe(true);
  });
});
