import { AccentAndVehicleOrganic3D } from './AccentAndVehicleOrganic3D';
import { BathAndBedroomOrganic3D } from './BathAndBedroomOrganic3D';
import { KitchenOrganic3D } from './KitchenOrganic3D';
import { LivingOrganic3D, type OrganicPieceProps } from './LivingOrganic3D';

const LIVING_PRESETS = new Set([
  'sofa_linear',
  'sofa_l_left',
  'sofa_l_right',
  'sofa_corner',
  'sofa_u',
  'outdoor_lounge',
  'armchair',
  'outdoor_chair',
  'pouf',
  'dining_chair',
  'office_chair',
  'bar_stool',
  'dining_table_round',
  'coffee_table',
  'dining_table_rect',
  'dining_table_square',
  'outdoor_table',
  'tv_unit',
  'tv_unit_with_tv',
  'tv_standalone',
  'sideboard',
  'bookcase',
  'rug',
]);

const KITCHEN_PRESETS = new Set([
  'kitchen_base',
  'kitchen_corner',
  'kitchen_hob',
  'kitchen_sink',
  'kitchen_oven',
  'kitchen_fridge',
  'kitchen_dishwasher',
  'kitchen_island',
  'kitchen_wall_unit',
  'kitchen_hood',
]);

const BATH_AND_BEDROOM_PRESETS = new Set([
  'wc',
  'bidet',
  'vanity_sink',
  'laundry_sink',
  'bath_mirror',
  'shower_walkin',
  'shower_box',
  'bathtub',
  'towel_warmer',
  'bath_tall_cabinet',
  'washing_machine',
  'dryer',
  'laundry_tower',
  'bed_double',
  'bed_queen',
  'bed_single',
  'bed_bunk',
  'nightstand',
  'dresser',
  'entry_shoe_cabinet',
  'wardrobe_hinged',
  'wardrobe_sliding',
  'desk',
  'desk_l',
  'pc_workstation',
]);

/**
 * Modular dispatcher rendering sculpted Organic Natural procedural 3D furniture
 * in Realistic mode (covering 100% of the KANTIER catalog).
 */
export function OrganicFurniture3D(props: OrganicPieceProps) {
  if (LIVING_PRESETS.has(props.preset)) {
    return <LivingOrganic3D {...props} />;
  }
  if (KITCHEN_PRESETS.has(props.preset)) {
    return <KitchenOrganic3D {...props} />;
  }
  if (BATH_AND_BEDROOM_PRESETS.has(props.preset)) {
    return <BathAndBedroomOrganic3D {...props} />;
  }
  return <AccentAndVehicleOrganic3D {...props} />;
}
