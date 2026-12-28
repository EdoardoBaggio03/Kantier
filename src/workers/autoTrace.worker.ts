/// <reference lib="webworker" />
import {
  finalizeAutoTrace,
  type AutoTraceParams,
  type AutoTraceResult,
  type UnderlayTransformRef,
  type VectorPrimitives,
} from '@/engine/autoTrace';
import { hasUsableVectorPrimitives, traceFromVectors } from '@/engine/autoTraceVector';
import { traceFromRaster } from '@/engine/autoTraceRaster';

export type AutoTraceWorkerRequest =
  | {
      type: 'init';
      imageId: string;
      width: number;
      height: number;
      rgbaBuffer: ArrayBuffer;
      vectorPrimitives?: VectorPrimitives;
    }
  | {
      type: 'run';
      requestId: number;
      imageId: string;
      params: AutoTraceParams;
      underlay: UnderlayTransformRef;
    };

export type AutoTraceWorkerResponse =
  | {
      type: 'ready';
      imageId: string;
      hasVectorData: boolean;
    }
  | {
      type: 'result';
      requestId: number;
      result: AutoTraceResult;
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

interface CachedUnderlaySource {
  imageId: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  vectorPrimitives?: VectorPrimitives;
}

let cachedSource: CachedUnderlaySource | null = null;

self.onmessage = (event: MessageEvent<AutoTraceWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    cachedSource = {
      imageId: msg.imageId,
      width: msg.width,
      height: msg.height,
      rgba: new Uint8ClampedArray(msg.rgbaBuffer),
      vectorPrimitives: msg.vectorPrimitives,
    };
    const response: AutoTraceWorkerResponse = {
      type: 'ready',
      imageId: msg.imageId,
      hasVectorData: hasUsableVectorPrimitives(msg.vectorPrimitives),
    };
    self.postMessage(response);
    return;
  }

  if (msg.type === 'run') {
    const startMs = performance.now();
    try {
      if (!cachedSource || cachedSource.imageId !== msg.imageId) {
        const errResp: AutoTraceWorkerResponse = {
          type: 'error',
          requestId: msg.requestId,
          message: 'Sottofondo non ancora inizializzato nel worker.',
        };
        self.postMessage(errResp);
        return;
      }

      const hasVectorData = hasUsableVectorPrimitives(cachedSource.vectorPrimitives);
      const useVector =
        hasVectorData && (msg.params.mode === 'vector' || msg.params.mode === 'auto');

      const warnings: string[] = [];
      let mode: 'vector' | 'raster' = useVector ? 'vector' : 'raster';
      let rawWalls = useVector && cachedSource.vectorPrimitives
        ? traceFromVectors(cachedSource.vectorPrimitives, msg.params, msg.underlay.cmPerPx)
        : traceFromRaster(
            cachedSource.rgba,
            cachedSource.width,
            cachedSource.height,
            msg.params,
            msg.underlay.cmPerPx,
          );

      // Silent fallback to Track B (raster) if Track A auto-mode yields zero walls
      if (useVector && msg.params.mode === 'auto' && rawWalls.length === 0) {
        mode = 'raster';
        rawWalls = traceFromRaster(
          cachedSource.rgba,
          cachedSource.width,
          cachedSource.height,
          msg.params,
          msg.underlay.cmPerPx,
        );
      }

      const result = finalizeAutoTrace(
        rawWalls,
        msg.params,
        msg.underlay,
        mode,
        hasVectorData,
        startMs,
        warnings,
      );

      const okResp: AutoTraceWorkerResponse = {
        type: 'result',
        requestId: msg.requestId,
        result,
      };
      self.postMessage(okResp);
    } catch (err) {
      const errResp: AutoTraceWorkerResponse = {
        type: 'error',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : 'Errore imprevisto nel ricalco automatico.',
      };
      self.postMessage(errResp);
    }
  }
};
