import { memo } from 'react';
import { Layer, Line, Shape, Image as KonvaImage } from 'react-konva';
import { getWallPolygon } from '@/engine/geometry';
import type { FloorLevel, FloorUnderlay, LayerState, MepRoute } from '@/types/project';

/**
 * Layer 1: Adaptive CAD metric drafting grid + world origin axes.
 * Strictly `listening={false}` and memoized so mouse hover/selection never redraws it.
 */
export const StaticGridLayer2D = memo(function StaticGridLayer2D({
  camX,
  camY,
  scale,
  width,
  height,
}: {
  camX: number;
  camY: number;
  scale: number;
  width: number;
  height: number;
}) {
  return (
    <Layer listening={false}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
        sceneFunc={(ctx) => {
          const left = -camX / scale;
          const top = -camY / scale;
          const right = left + width / scale;
          const bottom = top + height / scale;

          const minorStep = scale >= 0.6 ? 10 : scale >= 0.25 ? 50 : 100;
          const majorStep = minorStep < 100 ? 100 : 500;

          const startX = Math.floor(left / minorStep) * minorStep;
          const startY = Math.floor(top / minorStep) * minorStep;

          ctx.beginPath();
          for (let x = startX; x <= right; x += minorStep) {
            if (x % majorStep === 0) continue;
            ctx.moveTo(x, top);
            ctx.lineTo(x, bottom);
          }
          for (let y = startY; y <= bottom; y += minorStep) {
            if (y % majorStep === 0) continue;
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
          }
          ctx.strokeStyle = 'rgba(180, 176, 164, 0.35)';
          ctx.lineWidth = 1 / scale;
          ctx.stroke();

          const majorStartX = Math.floor(left / majorStep) * majorStep;
          const majorStartY = Math.floor(top / majorStep) * majorStep;
          ctx.beginPath();
          for (let x = majorStartX; x <= right; x += majorStep) {
            ctx.moveTo(x, top);
            ctx.lineTo(x, bottom);
          }
          for (let y = majorStartY; y <= bottom; y += majorStep) {
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
          }
          ctx.strokeStyle = 'rgba(140, 136, 124, 0.55)';
          ctx.lineWidth = 1 / scale;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(left, 0);
          ctx.lineTo(right, 0);
          ctx.moveTo(0, top);
          ctx.lineTo(0, bottom);
          ctx.strokeStyle = 'rgba(30, 31, 29, 0.28)';
          ctx.lineWidth = 1.5 / scale;
          ctx.stroke();
        }}
      />
    </Layer>
  );
});

/**
 * Layer 2: Background Floorplan Image (listening disabled whenever locked or outside Select tool).
 */
export const StaticFloorplanLayer2D = memo(function StaticFloorplanLayer2D({
  floorplanImg,
  floorplan,
  worldWidth,
  worldHeight,
  interactive,
  onSelect,
  onDragEnd,
}: {
  floorplanImg: HTMLImageElement | null;
  floorplan: FloorLevel['floorplan'];
  worldWidth: number;
  worldHeight: number;
  interactive: boolean;
  onSelect: () => void;
  onDragEnd: (offsetX: number, offsetY: number) => void;
}) {
  return (
    <Layer listening={interactive}>
      {floorplanImg && worldWidth > 0 && worldHeight > 0 && (
        <KonvaImage
          image={floorplanImg}
          x={floorplan.offsetX}
          y={floorplan.offsetY}
          width={worldWidth}
          height={worldHeight}
          opacity={floorplan.opacity}
          draggable={interactive}
          listening={interactive}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
          onClick={(e) => {
            e.cancelBubble = true;
            onSelect();
          }}
          onDragEnd={(e) => {
            onDragEnd(
              Math.round(e.target.x() * 10) / 10,
              Math.round(e.target.y() * 10) / 10,
            );
          }}
        />
      )}
    </Layer>
  );
});

/**
 * Dedicated bottom layer for the local IndexedDB-backed calibratable FloorUnderlay.
 * Strictly `listening={false}` whenever locked, hidden, or outside Select mode so it
 * never intercepts room selection, 2D pan, context menu, or wall drafting.
 */
export const StaticUnderlayLayer2D = memo(function StaticUnderlayLayer2D({
  underlayImg,
  underlay,
  interactive,
  onDragEnd,
}: {
  underlayImg: HTMLImageElement | null;
  underlay: FloorUnderlay | undefined;
  interactive: boolean;
  onDragEnd: (x: number, y: number) => void;
}) {
  if (!underlay || !underlay.visible || !underlayImg) return null;
  const worldWidth = underlay.widthPx * underlay.cmPerPx;
  const worldHeight = underlay.heightPx * underlay.cmPerPx;
  if (worldWidth <= 0 || worldHeight <= 0) return null;

  return (
    <Layer listening={interactive}>
      <KonvaImage
        image={underlayImg}
        x={underlay.x}
        y={underlay.y}
        width={worldWidth}
        height={worldHeight}
        rotation={underlay.rotation}
        opacity={underlay.opacity}
        draggable={interactive}
        listening={interactive}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
        onDragEnd={(e) => {
          onDragEnd(
            Math.round(e.target.x() * 10) / 10,
            Math.round(e.target.y() * 10) / 10,
          );
        }}
      />
    </Layer>
  );
});

/**
 * Layer 2.5: Non-interactive ghost outline of adjacent floors for vertical shaft alignment.
 */
export const GhostFloorsLayer2D = memo(function GhostFloorsLayer2D({
  visible,
  ghostFloors,
  scale,
}: {
  visible: boolean;
  ghostFloors: FloorLevel[];
  scale: number;
}) {
  if (!visible || ghostFloors.length === 0) return null;
  return (
    <Layer listening={false} opacity={0.28}>
      {ghostFloors.map((gf) =>
        gf.walls.map((gw) => {
          const poly = getWallPolygon(gw).flatMap((p) => [p.x, p.y]);
          return (
            <Line
              key={`ghost_${gf.id}_${gw.id}`}
              points={poly}
              closed
              fill="#94A3B8"
              stroke="#475569"
              strokeWidth={1 / scale}
              dash={[6 / scale, 4 / scale]}
              listening={false}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
          );
        }),
      )}
    </Layer>
  );
});

/**
 * Dedicated non-interactive Konva Layer for radiant underfloor heating serpentines.
 * Draws all PEX Ø16 loops + Ø25 backbones in a single native Canvas2D pass (<0.2 ms)
 * with zero Konva hit-graph nodes.
 */
export const RadiantLayer2D = memo(function RadiantLayer2D({
  heatingRoutes,
  layerState,
  scale,
}: {
  heatingRoutes: MepRoute[];
  layerState: LayerState;
  scale: number;
}) {
  if (!layerState.visible || heatingRoutes.length === 0) return null;

  return (
    <Layer listening={false} opacity={layerState.opacity}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
        sceneFunc={(ctx) => {
          const pexWidth = Math.max(1.5 / scale, 1.15);
          const backboneWidth = Math.max(2.6 / scale, 2.2);

          // 1. Batch all Ø16 PEX serpentines into one stroke call
          ctx.beginPath();
          for (const r of heatingRoutes) {
            if (r.diameterMm >= 25 || r.points.length < 2) continue;
            const first = r.points[0]!;
            ctx.moveTo(first.x, first.y);
            for (let i = 1; i < r.points.length; i++) {
              const p = r.points[i]!;
              ctx.lineTo(p.x, p.y);
            }
          }
          ctx.strokeStyle = '#EA580C';
          ctx.lineWidth = pexWidth;
          ctx.lineJoin = 'miter';
          ctx.lineCap = 'round';
          ctx.stroke();

          // 2. Batch Ø25 thermal backbones into one thicker stroke call
          ctx.beginPath();
          for (const r of heatingRoutes) {
            if (r.diameterMm < 25 || r.points.length < 2) continue;
            const first = r.points[0]!;
            ctx.moveTo(first.x, first.y);
            for (let i = 1; i < r.points.length; i++) {
              const p = r.points[i]!;
              ctx.lineTo(p.x, p.y);
            }
          }
          ctx.strokeStyle = '#DC2626';
          ctx.lineWidth = backboneWidth;
          ctx.stroke();
        }}
      />
    </Layer>
  );
});
