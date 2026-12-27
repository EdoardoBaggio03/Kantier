import { memo } from 'react';
import { resolveCanonicalPresetKey } from '@/data/furnitureCatalog';

interface Props {
  presetKey: string;
  color?: string;
  className?: string;
}

/**
 * Ultra-lightweight Braun/CAD architectural SVG thumbnail for every furniture item.
 * Pure vector (zero Canvas/WebGL overhead) so 50+ catalog cards scroll at 60 FPS.
 */
export const FurniturePreviewSvg = memo(function FurniturePreviewSvg({
  presetKey,
  color = '#C8C4BA',
  className = 'h-12 w-full',
}: Props) {
  const key = resolveCanonicalPresetKey(presetKey);
  const stroke = '#2C2E2B';
  const muted = '#787A73';
  const fill = color;

  const renderShape = () => {
    switch (key) {
      // --- SOFAS ---
      case 'sofa_linear':
        return (
          <g>
            <rect x="10" y="14" width="60" height="28" rx="2" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="10" y="14" width="60" height="8" rx="1" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <rect x="10" y="14" width="7" height="28" rx="1" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <rect x="63" y="14" width="7" height="28" rx="1" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <line x1="30" y1="22" x2="30" y2="42" stroke={muted} strokeWidth="1" />
            <line x1="50" y1="22" x2="50" y2="42" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'sofa_l_left':
        return (
          <g>
            <path d="M12,10 H68 V28 H34 V46 H12 Z" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <rect x="12" y="10" width="56" height="7" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="12" y="10" width="6" height="36" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <line x1="34" y1="17" x2="34" y2="28" stroke={muted} strokeWidth="1" />
            <line x1="51" y1="17" x2="51" y2="28" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'sofa_l_right':
        return (
          <g>
            <path d="M12,10 H68 V46 H46 V28 H12 Z" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <rect x="12" y="10" width="56" height="7" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="62" y="10" width="6" height="36" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <line x1="29" y1="17" x2="29" y2="28" stroke={muted} strokeWidth="1" />
            <line x1="46" y1="17" x2="46" y2="28" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'sofa_corner':
        return (
          <g>
            <path d="M14,8 H66 V48 H44 V28 H14 Z" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <rect x="14" y="8" width="52" height="7" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="59" y="8" width="7" height="40" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <line x1="32" y1="15" x2="32" y2="28" stroke={muted} strokeWidth="1" />
            <line x1="44" y1="28" x2="59" y2="28" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'sofa_u':
        return (
          <g>
            <path d="M8,10 H72 V46 H53 V27 H27 V46 H8 Z" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <rect x="8" y="10" width="64" height="7" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="8" y="10" width="5" height="36" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="67" y="10" width="5" height="36" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <line x1="27" y1="17" x2="27" y2="27" stroke={muted} strokeWidth="1" />
            <line x1="53" y1="17" x2="53" y2="27" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'armchair':
        return (
          <g>
            <rect x="24" y="12" width="32" height="32" rx="3" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="24" y="12" width="32" height="8" rx="1" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <rect x="24" y="12" width="6" height="32" rx="1" fill={fill} stroke={stroke} strokeWidth="1.1" />
            <rect x="50" y="12" width="6" height="32" rx="1" fill={fill} stroke={stroke} strokeWidth="1.1" />
          </g>
        );
      case 'pouf':
        return (
          <g>
            <rect x="26" y="15" width="28" height="26" rx="4" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <rect x="30" y="19" width="20" height="18" rx="2" fill="none" stroke={muted} strokeWidth="0.9" strokeDasharray="2 2" />
          </g>
        );

      // --- KITCHEN ---
      case 'kitchen_base':
      case 'kitchen_island':
        return (
          <g>
            <rect x="14" y="13" width="52" height="30" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <line x1="14" y1="39" x2="66" y2="39" stroke={stroke} strokeWidth="1.8" />
            <line x1="40" y1="13" x2="40" y2="39" stroke={muted} strokeWidth="0.9" strokeDasharray="3 2" />
          </g>
        );
      case 'kitchen_corner':
        return (
          <g>
            <path d="M18,10 H62 V46 H40 V28 H18 Z" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <line x1="40" y1="28" x2="18" y2="28" stroke={stroke} strokeWidth="2" />
            <line x1="40" y1="28" x2="40" y2="46" stroke={stroke} strokeWidth="2" />
          </g>
        );
      case 'kitchen_hob':
        return (
          <g>
            <rect x="14" y="11" width="52" height="34" fill={fill} fillOpacity="0.55" stroke={stroke} strokeWidth="1.3" />
            <rect x="20" y="15" width="40" height="26" rx="1.5" fill="#1E2022" stroke={stroke} strokeWidth="1.1" />
            <circle cx="31" cy="23" r="4.5" fill="none" stroke="#CBD5E1" strokeWidth="1.1" />
            <circle cx="49" cy="23" r="5.5" fill="none" stroke="#CBD5E1" strokeWidth="1.1" />
            <circle cx="31" cy="34" r="5.2" fill="none" stroke="#CBD5E1" strokeWidth="1.1" />
            <circle cx="49" cy="34" r="4.2" fill="none" stroke="#CBD5E1" strokeWidth="1.1" />
          </g>
        );
      case 'kitchen_sink':
      case 'laundry_sink':
      case 'vanity_sink':
        return (
          <g>
            <rect x="14" y="12" width="52" height="32" fill={fill} fillOpacity="0.6" stroke={stroke} strokeWidth="1.3" />
            <rect x="20" y="17" width="24" height="22" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="1.2" />
            <circle cx="32" cy="28" r="2.2" fill={muted} />
            <path d="M32,14 V20" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
            {key === 'kitchen_sink' && (
              <>
                <line x1="48" y1="19" x2="60" y2="19" stroke={muted} strokeWidth="1" />
                <line x1="48" y1="24" x2="60" y2="24" stroke={muted} strokeWidth="1" />
                <line x1="48" y1="29" x2="60" y2="29" stroke={muted} strokeWidth="1" />
                <line x1="48" y1="34" x2="60" y2="34" stroke={muted} strokeWidth="1" />
              </>
            )}
          </g>
        );
      case 'kitchen_oven':
        return (
          <g>
            <rect x="22" y="8" width="36" height="40" rx="1.5" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            {/* Control strip + knobs */}
            <rect x="25" y="11" width="30" height="6" fill="#E5E4DF" stroke={stroke} strokeWidth="0.9" />
            <circle cx="30" cy="14" r="1.4" fill={stroke} />
            <circle cx="40" cy="14" r="1.4" fill={stroke} />
            <circle cx="50" cy="14" r="1.4" fill={stroke} />
            {/* Dark glass oven door */}
            <rect x="26" y="20" width="28" height="22" rx="1" fill="#1E293B" stroke={stroke} strokeWidth="1.1" />
            <line x1="30" y1="23" x2="50" y2="23" stroke="#94A3B8" strokeWidth="1.5" />
          </g>
        );
      case 'kitchen_fridge':
        return (
          <g>
            <rect x="22" y="7" width="36" height="42" rx="1.5" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <line x1="40" y1="7" x2="40" y2="49" stroke={stroke} strokeWidth="1.2" />
            <line x1="37" y1="18" x2="37" y2="32" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
            <line x1="43" y1="18" x2="43" y2="32" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
          </g>
        );
      case 'kitchen_dishwasher':
        return (
          <g>
            <rect x="22" y="10" width="36" height="36" rx="1.5" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="25" y="13" width="30" height="6" fill="#373A36" />
            <circle cx="50" cy="16" r="1.3" fill="#38BDF8" />
            <line x1="28" y1="26" x2="52" y2="26" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
            <line x1="28" y1="35" x2="52" y2="35" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
          </g>
        );
      case 'kitchen_wall_unit':
        return (
          <g>
            <rect x="16" y="14" width="48" height="24" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.3" strokeDasharray="4 2" />
            <line x1="40" y1="14" x2="40" y2="38" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'kitchen_hood':
        return (
          <g>
            <rect x="33" y="8" width="14" height="18" fill={fill} stroke={stroke} strokeWidth="1.3" />
            <path d="M16,38 L24,26 H56 L64,38 Z" fill={fill} fillOpacity="0.85" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <rect x="16" y="38" width="48" height="5" fill="#9CA3AF" stroke={stroke} strokeWidth="1.2" />
          </g>
        );

      // --- TV & TABLES ---
      case 'tv_standalone':
        return (
          <g>
            <rect x="12" y="10" width="56" height="32" rx="1.5" fill="#111827" stroke={stroke} strokeWidth="1.5" />
            <rect x="15" y="13" width="50" height="26" fill="#1E293B" />
            <line x1="20" y1="17" x2="34" y2="34" stroke="#334155" strokeWidth="1.2" />
            <rect x="36" y="42" width="8" height="4" fill={stroke} />
            <rect x="28" y="46" width="24" height="2.5" rx="1" fill={stroke} />
          </g>
        );
      case 'tv_unit':
        return (
          <g>
            <rect x="10" y="19" width="60" height="18" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <line x1="30" y1="19" x2="30" y2="37" stroke={muted} strokeWidth="1" />
            <line x1="50" y1="19" x2="50" y2="37" stroke={muted} strokeWidth="1" />
            <line x1="10" y1="37" x2="70" y2="37" stroke={stroke} strokeWidth="2" />
          </g>
        );
      case 'tv_unit_with_tv':
        return (
          <g>
            <rect x="10" y="34" width="60" height="14" fill={fill} fillOpacity="0.75" stroke={stroke} strokeWidth="1.3" />
            <rect x="18" y="8" width="44" height="23" rx="1.2" fill="#111827" stroke={stroke} strokeWidth="1.3" />
            <rect x="37" y="31" width="6" height="3" fill={stroke} />
          </g>
        );
      case 'dining_table_rect':
      case 'coffee_table':
        return (
          <g>
            <rect x="13" y="14" width="54" height="28" rx="1.5" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <circle cx="18" cy="19" r="1.5" fill={stroke} />
            <circle cx="62" cy="19" r="1.5" fill={stroke} />
            <circle cx="18" cy="37" r="1.5" fill={stroke} />
            <circle cx="62" cy="37" r="1.5" fill={stroke} />
          </g>
        );
      case 'dining_table_square':
        return (
          <g>
            <rect x="23" y="11" width="34" height="34" rx="1.5" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <circle cx="28" cy="16" r="1.5" fill={stroke} />
            <circle cx="52" cy="16" r="1.5" fill={stroke} />
            <circle cx="28" cy="40" r="1.5" fill={stroke} />
            <circle cx="52" cy="40" r="1.5" fill={stroke} />
          </g>
        );
      case 'dining_table_round':
        return (
          <g>
            <circle cx="40" cy="28" r="18" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <circle cx="40" cy="28" r="4" fill="none" stroke={muted} strokeWidth="1" strokeDasharray="2 2" />
          </g>
        );

      // --- STUDIO & PC ---
      case 'desk':
        return (
          <g>
            <rect x="14" y="14" width="52" height="24" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <rect x="52" y="18" width="11" height="16" fill="#FFFFFF" fillOpacity="0.5" stroke={muted} strokeWidth="0.9" />
            <line x1="14" y1="38" x2="66" y2="38" stroke={stroke} strokeWidth="2" />
          </g>
        );
      case 'desk_l':
        return (
          <g>
            <path d="M14,10 H66 V46 H46 V26 H14 Z" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
          </g>
        );
      case 'pc_workstation':
        return (
          <g>
            <rect x="12" y="10" width="56" height="24" fill="#D2C5B0" fillOpacity="0.7" stroke={stroke} strokeWidth="1.3" />
            {/* Dual monitors */}
            <rect x="20" y="13" width="18" height="4" rx="0.8" fill="#111827" />
            <rect x="40" y="13" width="18" height="4" rx="0.8" fill="#111827" />
            {/* Keyboard + Mouse */}
            <rect x="29" y="22" width="18" height="5" rx="0.8" fill="#475569" />
            <rect x="50" y="22" width="4" height="5" rx="1.5" fill="#475569" />
            {/* PC Tower */}
            <rect x="59" y="13" width="6" height="15" fill="#1E293B" />
            {/* Chair */}
            <circle cx="38" cy="42" r="7" fill="#64748B" fillOpacity="0.65" stroke={stroke} strokeWidth="1.2" />
          </g>
        );
      case 'office_chair':
        return (
          <g>
            <circle cx="40" cy="29" r="12" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <path d="M30,21 Q40,14 50,21" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" />
          </g>
        );

      // --- BEDROOM ---
      case 'bed_double':
      case 'bed_queen':
        return (
          <g>
            <rect x="18" y="8" width="44" height="40" rx="1.5" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="18" y="8" width="44" height="5" fill="#8A8377" stroke={stroke} strokeWidth="1.2" />
            <rect x="22" y="15" width="16" height="9" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="1" />
            <rect x="42" y="15" width="16" height="9" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="1" />
            <line x1="18" y1="29" x2="62" y2="29" stroke={muted} strokeWidth="1.1" />
          </g>
        );
      case 'bed_single':
        return (
          <g>
            <rect x="26" y="8" width="28" height="40" rx="1.5" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="26" y="8" width="28" height="5" fill="#8A8377" stroke={stroke} strokeWidth="1.2" />
            <rect x="31" y="15" width="18" height="9" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="1" />
            <line x1="26" y1="29" x2="54" y2="29" stroke={muted} strokeWidth="1.1" />
          </g>
        );
      case 'bed_bunk':
        return (
          <g>
            <rect x="22" y="8" width="36" height="40" rx="1.5" fill={fill} fillOpacity="0.55" stroke={stroke} strokeWidth="1.4" />
            <rect x="27" y="14" width="22" height="8" rx="1.5" fill="#FFFFFF" stroke={stroke} strokeWidth="1" />
            <line x1="22" y1="27" x2="58" y2="27" stroke={stroke} strokeWidth="1.2" />
            {/* Side ladder */}
            <line x1="60" y1="16" x2="60" y2="42" stroke={stroke} strokeWidth="1.6" />
            <line x1="56" y1="22" x2="60" y2="22" stroke={stroke} strokeWidth="1.2" />
            <line x1="56" y1="29" x2="60" y2="29" stroke={stroke} strokeWidth="1.2" />
            <line x1="56" y1="36" x2="60" y2="36" stroke={stroke} strokeWidth="1.2" />
          </g>
        );
      case 'wardrobe_hinged':
      case 'wardrobe_sliding':
        return (
          <g>
            <rect x="10" y="15" width="60" height="24" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <line x1="25" y1="15" x2="25" y2="39" stroke={muted} strokeWidth="1" />
            <line x1="40" y1="15" x2="40" y2="39" stroke={muted} strokeWidth="1" />
            <line x1="55" y1="15" x2="55" y2="39" stroke={muted} strokeWidth="1" />
            {key === 'wardrobe_sliding' ? (
              <>
                <line x1="12" y1="36" x2="42" y2="36" stroke={stroke} strokeWidth="1.6" />
                <line x1="38" y1="39" x2="68" y2="39" stroke={stroke} strokeWidth="1.6" />
              </>
            ) : (
              <line x1="10" y1="39" x2="70" y2="39" stroke={stroke} strokeWidth="2" />
            )}
          </g>
        );

      // --- BATHROOM ---
      case 'shower_box':
        return (
          <g>
            <rect x="20" y="10" width="40" height="36" fill="#E0F2FE" fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <line x1="20" y1="10" x2="60" y2="46" stroke="#7DD3FC" strokeWidth="1" />
            <line x1="60" y1="10" x2="20" y2="46" stroke="#7DD3FC" strokeWidth="1" />
            <circle cx="40" cy="28" r="3" fill="#FFFFFF" stroke={stroke} strokeWidth="1.2" />
          </g>
        );
      case 'shower_walkin':
        return (
          <g>
            <rect x="14" y="12" width="52" height="32" fill="#E0F2FE" fillOpacity="0.55" stroke={stroke} strokeWidth="1.2" />
            {/* Fixed glass screen leaving walk-in opening on right */}
            <line x1="14" y1="43" x2="46" y2="43" stroke="#0284C7" strokeWidth="3.2" strokeLinecap="round" />
            <circle cx="28" cy="28" r="3" fill="#FFFFFF" stroke={stroke} strokeWidth="1.1" />
          </g>
        );
      case 'bathtub':
        return (
          <g>
            <rect x="12" y="13" width="56" height="30" rx="2" fill={fill} stroke={stroke} strokeWidth="1.4" />
            <rect x="17" y="17" width="46" height="22" rx="9" fill="#FFFFFF" stroke={stroke} strokeWidth="1.2" />
            <circle cx="55" cy="28" r="2.2" fill={muted} />
          </g>
        );
      case 'wc':
        return (
          <g>
            <rect x="29" y="9" width="22" height="10" rx="1.5" fill="#FFFFFF" stroke={stroke} strokeWidth="1.4" />
            <ellipse cx="40" cy="33" rx="10" ry="14" fill="#FFFFFF" stroke={stroke} strokeWidth="1.4" />
            <ellipse cx="40" cy="34" rx="6" ry="9" fill="#F1F5F9" stroke={muted} strokeWidth="0.9" />
          </g>
        );
      case 'bidet':
        return (
          <g>
            <ellipse cx="40" cy="29" rx="10.5" ry="15" fill="#FFFFFF" stroke={stroke} strokeWidth="1.4" />
            <ellipse cx="40" cy="31" rx="6.5" ry="9.5" fill="#F1F5F9" stroke={muted} strokeWidth="0.9" />
            <circle cx="40" cy="18" r="1.8" fill={stroke} />
          </g>
        );
      case 'towel_warmer':
        return (
          <g>
            <rect x="26" y="8" width="28" height="40" rx="1" fill="none" stroke={stroke} strokeWidth="1.6" />
            {[14, 20, 26, 32, 38, 42].map((y) => (
              <line key={y} x1="26" y1={y} x2="54" y2={y} stroke={stroke} strokeWidth="1.3" />
            ))}
          </g>
        );

      // --- UTILITY & GARAGE / EV ---
      case 'washing_machine':
      case 'dryer':
        return (
          <g>
            <rect x="22" y="9" width="36" height="38" rx="2" fill={fill} stroke={stroke} strokeWidth="1.4" />
            <line x1="22" y1="16" x2="58" y2="16" stroke={stroke} strokeWidth="1" />
            <rect x="25" y="11" width="9" height="3" fill="#FFFFFF" stroke={muted} strokeWidth="0.8" />
            <circle cx="51" cy="12.5" r="1.4" fill={stroke} />
            <circle cx="40" cy="31" r="11" fill="#334155" stroke={stroke} strokeWidth="1.4" />
            <circle cx="40" cy="31" r="7.5" fill="#94A3B8" fillOpacity="0.45" />
          </g>
        );
      case 'laundry_tower':
        return (
          <g>
            <rect x="26" y="5" width="28" height="46" rx="1.5" fill={fill} stroke={stroke} strokeWidth="1.4" />
            <line x1="26" y1="28" x2="54" y2="28" stroke={stroke} strokeWidth="1.3" />
            <circle cx="40" cy="17" r="7" fill="#334155" stroke={stroke} strokeWidth="1.2" />
            <circle cx="40" cy="39" r="7" fill="#334155" stroke={stroke} strokeWidth="1.2" />
          </g>
        );
      case 'ev_wallbox':
        return (
          <g>
            <rect x="26" y="8" width="24" height="36" rx="3" fill="#F8FAFC" stroke={stroke} strokeWidth="1.5" />
            {/* Glowing teal/cyan EV status strip */}
            <rect x="30" y="13" width="16" height="5" rx="1" fill="#0D9488" />
            {/* Lightning bolt */}
            <path d="M40,22 L35,30 H39 L37,38 L44,29 H40 Z" fill="#0F766E" />
            {/* Side cable loop */}
            <path d="M50,24 Q58,24 58,34 Q58,44 48,44" fill="none" stroke="#1E293B" strokeWidth="2.2" strokeLinecap="round" />
          </g>
        );
      case 'car_sedan':
        return (
          <g>
            <rect x="10" y="14" width="60" height="28" rx="8" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="23" y="18" width="30" height="20" rx="4" fill="#CBD5E1" stroke={stroke} strokeWidth="1.1" />
            <line x1="29" y1="18" x2="29" y2="38" stroke={stroke} strokeWidth="1" />
            <line x1="47" y1="18" x2="47" y2="38" stroke={stroke} strokeWidth="1" />
          </g>
        );
      case 'moto_bike':
        return (
          <g>
            <rect x="14" y="24" width="14" height="8" rx="4" fill="#373A36" />
            <rect x="52" y="24" width="14" height="8" rx="4" fill="#373A36" />
            <rect x="24" y="21" width="32" height="14" rx="5" fill={fill} stroke={stroke} strokeWidth="1.3" />
            <line x1="50" y1="15" x2="50" y2="41" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // --- CHAIRS, STOOLS, RUG, OUTDOOR, MIRROR, PLANT ---
      case 'dining_chair':
        return (
          <g>
            <rect x="26" y="14" width="28" height="28" rx="3" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="26" y="14" width="28" height="6" rx="1.5" fill={fill} stroke={stroke} strokeWidth="1.3" />
          </g>
        );
      case 'bar_stool':
        return (
          <g>
            <circle cx="40" cy="28" r="12" fill={fill} fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <circle cx="40" cy="28" r="5" fill="none" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'rug':
        return (
          <g>
            <rect x="12" y="12" width="56" height="32" rx="1" fill={fill} fillOpacity="0.55" stroke={stroke} strokeWidth="1.2" strokeDasharray="3 2" />
            <rect x="17" y="17" width="46" height="22" fill="none" stroke={muted} strokeWidth="0.9" />
          </g>
        );
      case 'bath_mirror':
        return (
          <g>
            <rect x="18" y="10" width="44" height="36" rx="2" fill="#E0F2FE" fillOpacity="0.7" stroke={stroke} strokeWidth="1.4" />
            <rect x="22" y="13" width="36" height="3" rx="1" fill="#FDE68A" />
            <line x1="25" y1="38" x2="39" y2="20" stroke="#FFFFFF" strokeWidth="1.8" />
          </g>
        );
      case 'bath_tall_cabinet':
        return (
          <g>
            <rect x="28" y="8" width="24" height="40" rx="1" fill={fill} fillOpacity="0.75" stroke={stroke} strokeWidth="1.4" />
            <line x1="28" y1="28" x2="52" y2="28" stroke={muted} strokeWidth="1" />
            <line x1="48" y1="16" x2="48" y2="23" stroke={stroke} strokeWidth="1.5" />
          </g>
        );
      case 'outdoor_table':
        return (
          <g>
            <rect x="12" y="14" width="56" height="28" rx="1.5" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            {[20, 26, 32, 38].map((y) => (
              <line key={y} x1="12" y1={y} x2="68" y2={y} stroke={muted} strokeWidth="0.8" />
            ))}
          </g>
        );
      case 'outdoor_lounge':
        return (
          <g>
            <rect x="12" y="15" width="56" height="26" rx="2" fill={fill} fillOpacity="0.6" stroke={stroke} strokeWidth="1.4" />
            <rect x="12" y="15" width="56" height="7" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <line x1="31" y1="22" x2="31" y2="41" stroke={muted} strokeWidth="1" />
            <line x1="49" y1="22" x2="49" y2="41" stroke={muted} strokeWidth="1" />
          </g>
        );
      case 'outdoor_chair':
        return (
          <g>
            <rect x="24" y="14" width="32" height="28" rx="4" fill={fill} fillOpacity="0.65" stroke={stroke} strokeWidth="1.4" />
            <rect x="24" y="14" width="32" height="7" rx="2" fill={fill} stroke={stroke} strokeWidth="1.2" />
          </g>
        );
      case 'plant_pot':
        return (
          <g>
            <circle cx="40" cy="28" r="14" fill="#6B8E6B" fillOpacity="0.45" stroke="#3F6212" strokeWidth="1.2" />
            <circle cx="40" cy="28" r="7" fill="#C29B7B" stroke={stroke} strokeWidth="1.2" />
            <path d="M40,14 L40,42 M26,28 L54,28 M30,18 L50,38 M50,18 L30,38" stroke="#3F6212" strokeWidth="1" opacity="0.65" />
          </g>
        );

      // --- DEFAULT STORAGE / CABINETS ---
      default:
        return (
          <g>
            <rect x="16" y="14" width="48" height="28" rx="1" fill={fill} fillOpacity="0.68" stroke={stroke} strokeWidth="1.4" />
            <line x1="16" y1="42" x2="64" y2="42" stroke={stroke} strokeWidth="2.2" />
            <line x1="40" y1="14" x2="40" y2="42" stroke={muted} strokeWidth="0.9" />
          </g>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 80 56"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {/* Subtle architectural drafting plate background */}
      <rect x="1" y="1" width="78" height="54" rx="2" fill="#F8F7F4" stroke="#E5E3DC" strokeWidth="1" />
      {renderShape()}
    </svg>
  );
});
