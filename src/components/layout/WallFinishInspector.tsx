import { useMemo } from 'react';
import { Paintbrush, RotateCcw } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import {
  getWallFinishCatalogItem,
  WALL_FINISH_CATALOG,
} from '@/engine/pbrMaterials';
import { getWallFaceRoomNames } from '@/engine/wallElevation';
import type {
  FloorLevel,
  Wall,
  WallFaceFinish,
  WallFinishPreset,
} from '@/types/project';

function WallFaceFinishPicker({
  sideLabel,
  roomName,
  finish,
  onChange,
}: {
  sideLabel: 'Lato A' | 'Lato B';
  roomName: string;
  finish: WallFaceFinish | undefined;
  onChange: (next: WallFaceFinish | undefined) => void;
}) {
  const activePreset: WallFinishPreset = finish?.preset ?? 'default';
  const meta = getWallFinishCatalogItem(activePreset);
  const currentHex = finish?.color || meta.swatchHex;
  const isModified = activePreset !== 'default' || Boolean(finish?.color);

  return (
    <div className="space-y-1.5 rounded-sm border border-canvas-border bg-canvas-bg p-2">
      <div className="flex items-center justify-between gap-1">
        <div className="min-w-0">
          <span className="font-mono text-[10px] font-bold uppercase text-ink-primary">
            {sideLabel}
          </span>{' '}
          <span className="truncate text-[10px] text-ink-secondary">({roomName})</span>
        </div>
        {isModified && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            title="Ripristina finitura predefinita"
            className="flex items-center gap-0.5 rounded-sm px-1 py-0.5 text-[10px] text-ink-muted hover:bg-canvas-panel hover:text-ink-primary"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            <span>Ripristina</span>
          </button>
        )}
      </div>

      {/* Swatch grid */}
      <div className="grid grid-cols-7 gap-1">
        {WALL_FINISH_CATALOG.map((item) => {
          const selected = activePreset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                onChange(item.id === 'default' ? undefined : { preset: item.id })
              }
              title={item.label}
              aria-label={`${sideLabel}: ${item.label}`}
              className={`relative h-5 w-full rounded-[2px] border transition-transform ${
                selected
                  ? 'border-ink-primary ring-1 ring-ink-primary scale-105 z-10'
                  : 'border-canvas-borderStrong/70 hover:scale-105'
              }`}
              style={{
                background:
                  item.id === 'wood_slats_oak'
                    ? 'repeating-linear-gradient(90deg, #B88E62 0px, #B88E62 3px, #2D2A26 3px, #2D2A26 5px)'
                    : item.id === 'wood_slats_walnut'
                      ? 'repeating-linear-gradient(90deg, #6F4E37 0px, #6F4E37 3px, #231F1C 3px, #231F1C 5px)'
                      : item.id === 'boiserie_cream'
                        ? 'linear-gradient(135deg, #F5F1E8 0%, #DFD6C7 100%)'
                        : item.swatchHex,
              }}
            />
          );
        })}
      </div>

      {/* Active preset name + optional custom hex color tint */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="truncate text-[10px] font-medium text-ink-primary">
          {meta.label}
        </span>
        <label
          className="flex items-center gap-1 text-[10px] text-ink-secondary cursor-pointer shrink-0"
          title="Personalizza tinta colore"
        >
          <span>Tinta</span>
          <input
            type="color"
            value={currentHex}
            onChange={(e) =>
              onChange({
                preset: activePreset,
                color: e.target.value,
              })
            }
            className="h-4 w-5 cursor-pointer rounded-sm border border-canvas-border bg-transparent p-0"
          />
        </label>
      </div>
    </div>
  );
}

export function WallFinishInspector({
  wall,
  floor,
}: {
  wall: Wall;
  floor: FloorLevel;
}) {
  const updateWall = useProjectStore((s) => s.updateWall);
  const triggerInvalidate3D = useUiStore((s) => s.triggerInvalidate3D);

  const { sideAName, sideBName } = useMemo(
    () => getWallFaceRoomNames(wall, floor),
    [wall, floor],
  );

  const handleSetFinish = (
    key: 'finishSideA' | 'finishSideB',
    next: WallFaceFinish | undefined,
  ) => {
    updateWall(wall.id, { [key]: next }, floor.id);
    triggerInvalidate3D();
  };

  return (
    <div className="space-y-2 border-t border-canvas-border pt-2.5">
      <div className="flex items-center gap-1.5">
        <Paintbrush className="h-3.5 w-3.5 text-ink-secondary" />
        <span className="text-[11px] font-semibold text-ink-primary">
          Finiture pareti (Lato A / B)
        </span>
      </div>

      <WallFaceFinishPicker
        sideLabel="Lato A"
        roomName={sideAName}
        finish={wall.finishSideA}
        onChange={(next) => handleSetFinish('finishSideA', next)}
      />

      <WallFaceFinishPicker
        sideLabel="Lato B"
        roomName={sideBName}
        finish={wall.finishSideB}
        onChange={(next) => handleSetFinish('finishSideB', next)}
      />
    </div>
  );
}
