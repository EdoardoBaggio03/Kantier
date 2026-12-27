import { memo, useRef, useState } from 'react';
import { Circle, Group, Line, Rect, Text } from 'react-konva';
import type Konva from 'konva';
import { computePolygonAreaSqm, distance2D } from '@/engine/geometry';
import {
  computeRoomEdgeDrag,
  computeRoomLabelPoint,
  computeRoomVertexSnap,
  validateRoomPolygon,
} from '@/engine/roomGeometry';
import type { Point2D, Room, Wall } from '@/types/project';
import type { SnapKind, SnapSettings } from '@/types/tools';

export interface RoomEditPreviewState {
  roomId: string;
  points: Point2D[];
  valid: boolean;
  reason?: string;
  snapGuide?: { point: Point2D; kind: SnapKind } | null;
}

interface RoomEditHandles2DProps {
  room: Room;
  preview: RoomEditPreviewState | null;
  walls: Wall[];
  rooms: Room[];
  snap: SnapSettings;
  scale: number;
  onPreviewChange: (next: RoomEditPreviewState | null) => void;
  onCommitPoints: (points: Point2D[], message?: string) => void;
  onInvalidEdit: (reason: string) => void;
}

function setStageCursor(node: Konva.Node | null, cursor: string): void {
  const container = node?.getStage()?.container();
  if (container) container.style.cursor = cursor;
}

function getEdgeNormalCursor(a: Point2D, b: Point2D): string {
  const angle = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) % Math.PI;
  if (angle < Math.PI / 6 || angle > (5 * Math.PI) / 6) return 'ns-resize';
  if (angle > Math.PI / 3 && angle < (2 * Math.PI) / 3) return 'ew-resize';
  return 'move';
}

export const RoomEditHandles2D = memo(function RoomEditHandles2D({
  room,
  preview,
  walls,
  rooms,
  snap,
  scale,
  onPreviewChange,
  onCommitPoints,
  onInvalidEdit,
}: RoomEditHandles2DProps) {
  const [hoveredEdgeIdx, setHoveredEdgeIdx] = useState<number | null>(null);
  const [hoveredVertexIdx, setHoveredVertexIdx] = useState<number | null>(null);
  const [hoveredMidIdx, setHoveredMidIdx] = useState<number | null>(null);

  // Refs capture stable snapshots at dragStart so preview updates never shift drag origin
  const vertexDragBaseRef = useRef<Point2D[] | null>(null);
  const edgeDragBaseRef = useRef<{ edgeIdx: number; points: Point2D[] } | null>(null);
  const midDragBaseRef = useRef<{ edgeIdx: number; points: Point2D[]; moved: boolean } | null>(
    null,
  );

  const activePreview = preview && preview.roomId === room.id ? preview : null;
  const displayPoints = activePreview ? activePreview.points : room.points;
  const snapRadiusCm = Math.max(10, Math.min(14, 14 / scale));
  const n = displayPoints.length;

  const tryRemoveVertex = (vertexIdx: number) => {
    if (room.points.length <= 3) {
      onInvalidEdit('Un locale deve avere almeno 3 vertici.');
      return;
    }
    const nextPts = room.points.filter((_, idx) => idx !== vertexIdx);
    const val = validateRoomPolygon(nextPts);
    if (!val.valid) {
      onInvalidEdit(val.reason ?? 'Impossibile rimuovere questo vertice.');
      return;
    }
    onCommitPoints(val.simplified, 'Vertice rimosso.');
  };

  const handleMidpointClickInsert = (edgeIdx: number, midPt: Point2D) => {
    const nextPts = [...room.points];
    nextPts.splice(edgeIdx + 1, 0, {
      x: Math.round(midPt.x * 10) / 10,
      y: Math.round(midPt.y * 10) / 10,
    });
    // Do not strip the freshly inserted collinear vertex so the user can immediately drag it
    onCommitPoints(nextPts, 'Vertice aggiunto sul lato.');
  };

  const labelPos = activePreview ? computeRoomLabelPoint(activePreview.points) : null;
  const previewAreaSqm = activePreview ? computePolygonAreaSqm(activePreview.points) : 0;

  return (
    <Group>
      {/* 1. Draggable Edge Segments (fast perpendicular room expansion) */}
      {room.points.map((p0, i) => {
        const p1 = room.points[(i + 1) % room.points.length];
        if (!p1) return null;
        const isDraggingThisEdge = edgeDragBaseRef.current?.edgeIdx === i;
        const isHovered = hoveredEdgeIdx === i;
        const edgeLen = distance2D(p0, p1);
        if (edgeLen < 4) return null;

        // Inset hit line slightly from vertices so corner circles always get priority
        const inset = Math.min(edgeLen * 0.22, 10 / scale);
        const ux = (p1.x - p0.x) / edgeLen;
        const uy = (p1.y - p0.y) / edgeLen;
        const ax = p0.x + ux * inset;
        const ay = p0.y + uy * inset;
        const bx = p1.x - ux * inset;
        const by = p1.y - uy * inset;

        return (
          <Line
            key={`room_edge_${room.id}_${i}`}
            points={[ax, ay, bx, by]}
            stroke={isHovered || isDraggingThisEdge ? '#0EA5E9' : 'rgba(2, 132, 199, 0.01)'}
            strokeWidth={(isHovered || isDraggingThisEdge ? 3.2 : 2) / scale}
            hitStrokeWidth={12 / scale}
            lineCap="round"
            draggable
            onMouseEnter={(e) => {
              setHoveredEdgeIdx(i);
              setStageCursor(e.target, getEdgeNormalCursor(p0, p1));
            }}
            onMouseLeave={(e) => {
              setHoveredEdgeIdx((cur) => (cur === i ? null : cur));
              setStageCursor(e.target, 'default');
            }}
            onMouseDown={(e) => {
              e.cancelBubble = true;
            }}
            onClick={(e) => {
              e.cancelBubble = true;
            }}
            onDragStart={(e) => {
              e.cancelBubble = true;
              edgeDragBaseRef.current = { edgeIdx: i, points: room.points.map((p) => ({ ...p })) };
              setHoveredEdgeIdx(i);
            }}
            onDragMove={(e) => {
              e.cancelBubble = true;
              const base = edgeDragBaseRef.current;
              if (!base) return;
              const rawDelta = { x: e.target.x(), y: e.target.y() };
              const res = computeRoomEdgeDrag(
                base.points,
                base.edgeIdx,
                rawDelta,
                walls,
                rooms,
                room.id,
                snap,
                snapRadiusCm,
              );
              const val = validateRoomPolygon(res.points);
              onPreviewChange({
                roomId: room.id,
                points: res.points,
                valid: val.valid,
                reason: val.reason,
                snapGuide: res.guidePoint ? { point: res.guidePoint, kind: res.kind } : null,
              });
            }}
            onDragEnd={(e) => {
              e.cancelBubble = true;
              const base = edgeDragBaseRef.current;
              edgeDragBaseRef.current = null;
              const rawDelta = { x: e.target.x(), y: e.target.y() };
              // Reset Konva node offset before committing updated coordinates
              e.target.position({ x: 0, y: 0 });
              onPreviewChange(null);
              if (!base) return;
              if (Math.hypot(rawDelta.x, rawDelta.y) < 0.5) return;

              const res = computeRoomEdgeDrag(
                base.points,
                base.edgeIdx,
                rawDelta,
                walls,
                rooms,
                room.id,
                snap,
                snapRadiusCm,
              );
              const val = validateRoomPolygon(res.points);
              if (!val.valid) {
                onInvalidEdit(val.reason ?? 'Modifica poligono non valida.');
                return;
              }
              onCommitPoints(val.simplified);
            }}
          />
        );
      })}

      {/* 2. Midpoint "+" Handles (click to insert vertex, or drag directly to carve an L-shape) */}
      {!edgeDragBaseRef.current &&
        room.points.map((p0, i) => {
          const p1 = room.points[(i + 1) % room.points.length];
          if (!p1) return null;
          const edgeLen = distance2D(p0, p1);
          if (edgeLen < Math.max(18, 28 / scale)) return null;

          const mid = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
          const isHovered = hoveredMidIdx === i;
          const r = 6 / scale;
          const plusHalf = 3 / scale;

          return (
            <Group
              key={`room_mid_${room.id}_${i}`}
              x={mid.x}
              y={mid.y}
              draggable
              onMouseEnter={(e) => {
                setHoveredMidIdx(i);
                setStageCursor(e.target, 'copy');
              }}
              onMouseLeave={(e) => {
                setHoveredMidIdx((cur) => (cur === i ? null : cur));
                setStageCursor(e.target, 'default');
              }}
              onMouseDown={(e) => {
                e.cancelBubble = true;
              }}
              onClick={(e) => {
                e.cancelBubble = true;
                if (midDragBaseRef.current?.moved) return;
                handleMidpointClickInsert(i, mid);
              }}
              onDragStart={(e) => {
                e.cancelBubble = true;
                const withInserted = room.points.map((p) => ({ ...p }));
                withInserted.splice(i + 1, 0, { ...mid });
                midDragBaseRef.current = { edgeIdx: i, points: withInserted, moved: false };
              }}
              onDragMove={(e) => {
                e.cancelBubble = true;
                const state = midDragBaseRef.current;
                if (!state) return;
                const raw = { x: e.target.x(), y: e.target.y() };
                if (distance2D(raw, mid) > 1.5 / scale) {
                  state.moved = true;
                }
                const insertIdx = state.edgeIdx + 1;
                const prevPt = state.points[state.edgeIdx]!;
                const nextPt = state.points[(insertIdx + 1) % state.points.length]!;
                const res = computeRoomVertexSnap(raw, walls, rooms, room.id, snap, {
                  snapRadiusCm,
                  adjacentVertices: [prevPt, nextPt],
                });
                e.target.position(res.point);
                const nextPts = state.points.map((pt, idx) =>
                  idx === insertIdx ? res.point : pt,
                );
                const val = validateRoomPolygon(nextPts);
                onPreviewChange({
                  roomId: room.id,
                  points: nextPts,
                  valid: val.valid,
                  reason: val.reason,
                  snapGuide: res.guidePoint ? { point: res.guidePoint, kind: res.kind } : null,
                });
              }}
              onDragEnd={(e) => {
                e.cancelBubble = true;
                const state = midDragBaseRef.current;
                midDragBaseRef.current = null;
                const raw = { x: e.target.x(), y: e.target.y() };
                e.target.position(mid);
                onPreviewChange(null);
                if (!state) return;

                if (!state.moved) {
                  handleMidpointClickInsert(i, mid);
                  return;
                }

                const insertIdx = state.edgeIdx + 1;
                const prevPt = state.points[state.edgeIdx]!;
                const nextPt = state.points[(insertIdx + 1) % state.points.length]!;
                const res = computeRoomVertexSnap(raw, walls, rooms, room.id, snap, {
                  snapRadiusCm,
                  adjacentVertices: [prevPt, nextPt],
                });
                const nextPts = state.points.map((pt, idx) =>
                  idx === insertIdx ? res.point : pt,
                );
                const val = validateRoomPolygon(nextPts);
                if (!val.valid) {
                  onInvalidEdit(val.reason ?? 'Nuovo vertice non valido.');
                  return;
                }
                onCommitPoints(val.simplified, 'Nuovo vertice aggiunto.');
              }}
            >
              <Circle
                radius={r}
                fill={isHovered ? '#0284C7' : '#FFFFFF'}
                stroke="#0284C7"
                strokeWidth={1.6 / scale}
                hitStrokeWidth={6 / scale}
              />
              <Line
                points={[-plusHalf, 0, plusHalf, 0]}
                stroke={isHovered ? '#FFFFFF' : '#0284C7'}
                strokeWidth={1.6 / scale}
                listening={false}
              />
              <Line
                points={[0, -plusHalf, 0, plusHalf]}
                stroke={isHovered ? '#FFFFFF' : '#0284C7'}
                strokeWidth={1.6 / scale}
                listening={false}
              />
            </Group>
          );
        })}

      {/* 3. Draggable Vertex Handles (drag to reshape; Alt+Click or Double-Click to delete) */}
      {displayPoints.map((pt, i) => {
        const isHovered = hoveredVertexIdx === i;
        return (
          <Circle
            key={`room_v_${room.id}_${i}`}
            x={pt.x}
            y={pt.y}
            radius={(isHovered ? 7 : 6) / scale}
            fill={isHovered ? '#E0F2FE' : '#FFFFFF'}
            stroke={activePreview && !activePreview.valid ? '#DC2626' : '#0284C7'}
            strokeWidth={2 / scale}
            hitStrokeWidth={6 / scale}
            draggable
            onMouseEnter={(e) => {
              setHoveredVertexIdx(i);
              setStageCursor(e.target, 'grab');
            }}
            onMouseLeave={(e) => {
              setHoveredVertexIdx((cur) => (cur === i ? null : cur));
              setStageCursor(e.target, 'default');
            }}
            onMouseDown={(e) => {
              e.cancelBubble = true;
            }}
            onClick={(e) => {
              e.cancelBubble = true;
              if (e.evt.altKey) {
                tryRemoveVertex(i);
              }
            }}
            onDblClick={(e) => {
              e.cancelBubble = true;
              tryRemoveVertex(i);
            }}
            onDragStart={(e) => {
              e.cancelBubble = true;
              vertexDragBaseRef.current = room.points.map((p) => ({ ...p }));
              setStageCursor(e.target, 'grabbing');
            }}
            onDragMove={(e) => {
              e.cancelBubble = true;
              const base = vertexDragBaseRef.current;
              if (!base || i >= base.length) return;
              const raw = { x: e.target.x(), y: e.target.y() };
              const prevPt = base[(i - 1 + base.length) % base.length]!;
              const nextPt = base[(i + 1) % base.length]!;
              const res = computeRoomVertexSnap(raw, walls, rooms, room.id, snap, {
                snapRadiusCm,
                adjacentVertices: [prevPt, nextPt],
              });
              e.target.position(res.point);
              const nextPts = base.map((p, idx) => (idx === i ? res.point : p));
              const val = validateRoomPolygon(nextPts);
              onPreviewChange({
                roomId: room.id,
                points: nextPts,
                valid: val.valid,
                reason: val.reason,
                snapGuide: res.guidePoint ? { point: res.guidePoint, kind: res.kind } : null,
              });
            }}
            onDragEnd={(e) => {
              e.cancelBubble = true;
              const base = vertexDragBaseRef.current;
              vertexDragBaseRef.current = null;
              setStageCursor(e.target, 'default');
              const raw = { x: e.target.x(), y: e.target.y() };
              onPreviewChange(null);
              if (!base || i >= base.length) return;

              const prevPt = base[(i - 1 + base.length) % base.length]!;
              const nextPt = base[(i + 1) % base.length]!;
              const res = computeRoomVertexSnap(raw, walls, rooms, room.id, snap, {
                snapRadiusCm,
                adjacentVertices: [prevPt, nextPt],
              });
              if (distance2D(res.point, base[i]!) < 0.5) return;

              const nextPts = base.map((p, idx) => (idx === i ? res.point : p));
              const val = validateRoomPolygon(nextPts);
              if (!val.valid) {
                e.target.position(base[i]!);
                onInvalidEdit(val.reason ?? 'Modifica poligono non valida.');
                return;
              }
              onCommitPoints(val.simplified);
            }}
          />
        );
      })}

      {/* 4. Smart Snap Target Indicator during active vertex/edge drag */}
      {activePreview?.snapGuide && (
        <Group
          x={activePreview.snapGuide.point.x}
          y={activePreview.snapGuide.point.y}
          listening={false}
        >
          {activePreview.snapGuide.kind === 'endpoint' && (
            <Rect
              x={-6 / scale}
              y={-6 / scale}
              width={12 / scale}
              height={12 / scale}
              stroke="#0284C7"
              strokeWidth={2 / scale}
              fill="rgba(2, 132, 199, 0.18)"
            />
          )}
          {activePreview.snapGuide.kind === 'midpoint' && (
            <Circle
              radius={6.5 / scale}
              stroke="#15803D"
              strokeWidth={2 / scale}
              fill="rgba(21, 128, 61, 0.14)"
            />
          )}
          {activePreview.snapGuide.kind === 'ortho' && (
            <>
              <Line
                points={[-7 / scale, 0, 7 / scale, 0]}
                stroke="#0284C7"
                strokeWidth={1.6 / scale}
              />
              <Line
                points={[0, -7 / scale, 0, 7 / scale]}
                stroke="#0284C7"
                strokeWidth={1.6 / scale}
              />
            </>
          )}
        </Group>
      )}

      {/* 5. Live Area / Validity Badge during active drag */}
      {activePreview && labelPos && n >= 3 && (
        <Group x={labelPos.x} y={labelPos.y - 26 / scale} listening={false}>
          <Rect
            x={-72 / scale}
            y={-11 / scale}
            width={144 / scale}
            height={22 / scale}
            cornerRadius={4 / scale}
            fill={activePreview.valid ? 'rgba(12, 74, 110, 0.92)' : 'rgba(185, 28, 28, 0.94)'}
          />
          <Text
            x={-72 / scale}
            y={-6 / scale}
            width={144 / scale}
            align="center"
            text={
              activePreview.valid
                ? `${previewAreaSqm.toFixed(2)} mq (${n} vert.)`
                : 'Poligono non valido'
            }
            fontSize={11 / scale}
            fontFamily="JetBrains Mono, Consolas, monospace"
            fontStyle="bold"
            fill="#FFFFFF"
          />
        </Group>
      )}
    </Group>
  );
});
