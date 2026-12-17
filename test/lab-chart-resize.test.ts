import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type { BiomarkerSeries } from '@domain/health-tracking';
import { LabSeriesDetail } from '../src/presentation/components/LabSeriesDetail';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('agrupa cambios de ancho y cancela la actualización al desmontar', () => {
  let notify: ResizeObserverCallback | undefined;
  const disconnect = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        notify = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
  );
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
  const host = document.createElement('div');
  document.body.append(host);
  const original = { indicator: 'Indicador', value: 10, unit: 'u/L' };
  const series: BiomarkerSeries = {
    key: 'test',
    indicator: 'Indicador',
    unit: 'u/L',
    alternativeUnits: [],
    provisional: false,
    points: [
      {
        ...original,
        original,
        date: '2026-01-01',
        studyId: 'test',
        studyTitle: 'Informe',
        status: 'validated',
        referenceStatus: 'unknown',
        referenceAssessment: { state: 'unknown' },
        warnings: [],
        scaleSuspect: false,
      },
    ],
  };
  const resize = (width: number) =>
    notify?.([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
  try {
    act(() => render(h(LabSeriesDetail, { series, onClose: () => {}, onReport: () => {} }), host));
    expect(observe).toHaveBeenCalledOnce();
    resize(400);
    resize(420);
    expect(frames.size).toBe(1);
    act(() => {
      const [frame, callback] = [...frames.entries()][0]!;
      frames.delete(frame);
      callback(0);
    });
    expect(host.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 420 224');
    resize(420);
    expect(frames.size).toBe(0);
    resize(480);
    expect(frames.size).toBe(1);
    act(() => render(null, host));
    expect(disconnect).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
