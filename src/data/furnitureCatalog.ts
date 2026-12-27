import type { FurnitureCategory } from '@/types/project';

export type CatalogGroupId =
  | 'kitchen'
  | 'living'
  | 'office'
  | 'bedroom'
  | 'bathroom'
  | 'utility'
  | 'storage'
  | 'outdoor';

export interface FurnitureSizeVariant {
  label: string;
  /** Width (X), Depth (Y, front=+Y), Height (Z) in cm */
  w: number;
  d: number;
  h: number;
  /** Optional elevation from floor in cm (overrides preset defaultZCm) */
  z?: number;
}

export interface FurniturePreset {
  key: string;
  name: string;
  group: CatalogGroupId;
  category: FurnitureCategory;
  /** Default dimensions in cm */
  dimensions: { w: number; d: number; h: number };
  /** Default elevation from floor in cm */
  defaultZCm: number;
  color: string;
  /** Search tags for instant filtering */
  tags?: string;
  /** Clickable real-world size variants (in cm) */
  variants?: FurnitureSizeVariant[];
}

export const CATALOG_GROUP_LABELS: Record<CatalogGroupId, string> = {
  kitchen: 'Cucina',
  living: 'Soggiorno & TV',
  office: 'Studio & PC',
  bedroom: 'Camera',
  bathroom: 'Bagno',
  utility: 'Lavanderia & EV',
  storage: 'Mobili & Contenitori',
  outdoor: 'Esterno / Portico',
};

export const CATALOG_GROUP_ORDER: CatalogGroupId[] = [
  'kitchen',
  'living',
  'office',
  'bedroom',
  'bathroom',
  'utility',
  'storage',
  'outdoor',
];

export const FURNITURE_CATALOG: FurniturePreset[] = [
  // ============================================================================
  // CUCINA
  // ============================================================================
  {
    key: 'kitchen_base',
    name: 'Piano cucina / Base lavoro',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 60, d: 60, h: 90 },
    defaultZCm: 0,
    color: '#D6D3CB',
    tags: 'modulo base piano lavoro cucina',
    variants: [
      { label: '45×60', w: 45, d: 60, h: 90 },
      { label: '60×60', w: 60, d: 60, h: 90 },
      { label: '80×60', w: 80, d: 60, h: 90 },
      { label: '90×60', w: 90, d: 60, h: 90 },
      { label: '120×60', w: 120, d: 60, h: 90 },
    ],
  },
  {
    key: 'kitchen_corner',
    name: 'Base angolare cucina',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 90, d: 90, h: 90 },
    defaultZCm: 0,
    color: '#D2CFC6',
    tags: 'angolo base cucina',
    variants: [
      { label: '90×90', w: 90, d: 90, h: 90 },
      { label: '105×65', w: 105, d: 65, h: 90 },
    ],
  },
  {
    key: 'kitchen_hob',
    name: 'Piano a induzione',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 75, d: 60, h: 90 },
    defaultZCm: 0,
    color: '#B8B4AA',
    tags: 'fuochi cottura induzione cucina elettrico',
    variants: [
      { label: '60×60', w: 60, d: 60, h: 90 },
      { label: '75×60', w: 75, d: 60, h: 90 },
      { label: '90×60', w: 90, d: 60, h: 90 },
    ],
  },
  {
    key: 'kitchen_sink',
    name: 'Lavello cucina',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 80, d: 60, h: 90 },
    defaultZCm: 0,
    color: '#CBC8C0',
    tags: 'acqua scarico vasca lavandino cucina',
    variants: [
      { label: '60×60 (1V)', w: 60, d: 60, h: 90 },
      { label: '80×60 (1V+G)', w: 80, d: 60, h: 90 },
      { label: '90×60 (2V)', w: 90, d: 60, h: 90 },
      { label: '120×60', w: 120, d: 60, h: 90 },
    ],
  },
  {
    key: 'kitchen_oven',
    name: 'Forno / Colonna forno',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 60, d: 60, h: 215 },
    defaultZCm: 0,
    color: '#C2BEB4',
    tags: 'forno microonde colonna incasso cucina',
    variants: [
      { label: 'Base 60×60×90', w: 60, d: 60, h: 90 },
      { label: 'Colonna 60×60×215', w: 60, d: 60, h: 215 },
    ],
  },
  {
    key: 'kitchen_fridge',
    name: 'Frigorifero',
    group: 'kitchen',
    category: 'appliance',
    dimensions: { w: 60, d: 65, h: 190 },
    defaultZCm: 0,
    color: '#CBD0D6',
    tags: 'frigo americano doppia porta incasso libera cucina',
    variants: [
      { label: 'Incasso 60×60', w: 60, d: 60, h: 215 },
      { label: 'Libero 60×65', w: 60, d: 65, h: 190 },
      { label: 'XL 70×70', w: 70, d: 70, h: 200 },
      { label: 'Amer. 91×72', w: 91, d: 72, h: 179 },
    ],
  },
  {
    key: 'kitchen_dishwasher',
    name: 'Lavastoviglie',
    group: 'kitchen',
    category: 'appliance',
    dimensions: { w: 60, d: 60, h: 85 },
    defaultZCm: 0,
    color: '#A8A59E',
    tags: 'lavastoviglie cucina elettrodomestico acqua scarico',
    variants: [
      { label: '45×60', w: 45, d: 60, h: 85 },
      { label: '60×60', w: 60, d: 60, h: 85 },
    ],
  },
  {
    key: 'kitchen_island',
    name: 'Isola / Penisola cucina',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 160, d: 90, h: 90 },
    defaultZCm: 0,
    color: '#D2CFC6',
    tags: 'isola penisola snack cucina',
    variants: [
      { label: '120×90', w: 120, d: 90, h: 90 },
      { label: '160×90', w: 160, d: 90, h: 90 },
      { label: '200×100', w: 200, d: 100, h: 90 },
      { label: '240×100', w: 240, d: 100, h: 90 },
    ],
  },
  {
    key: 'kitchen_wall_unit',
    name: 'Pensile cucina',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 60, d: 35, h: 72 },
    defaultZCm: 142,
    color: '#E5E2D9',
    tags: 'pensile sospeso alto cucina',
    variants: [
      { label: '60×35', w: 60, d: 35, h: 72, z: 142 },
      { label: '80×35', w: 80, d: 35, h: 72, z: 142 },
      { label: '90×35', w: 90, d: 35, h: 72, z: 142 },
    ],
  },
  {
    key: 'kitchen_hood',
    name: 'Cappa aspirante',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 90, d: 50, h: 60 },
    defaultZCm: 155,
    color: '#D4D6D9',
    tags: 'cappa aspirazione cucina',
    variants: [
      { label: '60×50', w: 60, d: 50, h: 60, z: 155 },
      { label: '90×50', w: 90, d: 50, h: 60, z: 155 },
    ],
  },
  {
    key: 'bar_stool',
    name: 'Sgabello isola / penisola',
    group: 'kitchen',
    category: 'kitchen',
    dimensions: { w: 38, d: 38, h: 75 },
    defaultZCm: 0,
    color: '#78716C',
    tags: 'sgabello bar isola penisola cucina seduta',
    variants: [
      { label: '38×38', w: 38, d: 38, h: 75 },
      { label: '42×42', w: 42, d: 42, h: 75 },
    ],
  },

  // ============================================================================
  // SOGGIORNO & TV
  // ============================================================================
  {
    key: 'sofa_linear',
    name: 'Divano lineare',
    group: 'living',
    category: 'living',
    dimensions: { w: 210, d: 95, h: 82 },
    defaultZCm: 0,
    color: '#9C968A',
    tags: 'divano 2 3 4 posti salotto soggiorno',
    variants: [
      { label: '2P 160×90', w: 160, d: 90, h: 82 },
      { label: '3P 210×95', w: 210, d: 95, h: 82 },
      { label: '4P 250×95', w: 250, d: 95, h: 82 },
    ],
  },
  {
    key: 'sofa_l_left',
    name: 'Divano a L (penisola SX)',
    group: 'living',
    category: 'living',
    dimensions: { w: 270, d: 170, h: 82 },
    defaultZCm: 0,
    color: '#948E82',
    tags: 'divano penisola sinistra L soggiorno',
    variants: [
      { label: '240×160', w: 240, d: 160, h: 82 },
      { label: '270×170', w: 270, d: 170, h: 82 },
      { label: '300×180', w: 300, d: 180, h: 82 },
    ],
  },
  {
    key: 'sofa_l_right',
    name: 'Divano a L (penisola DX)',
    group: 'living',
    category: 'living',
    dimensions: { w: 270, d: 170, h: 82 },
    defaultZCm: 0,
    color: '#948E82',
    tags: 'divano penisola destra L soggiorno',
    variants: [
      { label: '240×160', w: 240, d: 160, h: 82 },
      { label: '270×170', w: 270, d: 170, h: 82 },
      { label: '300×180', w: 300, d: 180, h: 82 },
    ],
  },
  {
    key: 'sofa_corner',
    name: 'Divano angolare',
    group: 'living',
    category: 'living',
    dimensions: { w: 250, d: 250, h: 82 },
    defaultZCm: 0,
    color: '#8E887C',
    tags: 'divano angolo soggiorno',
    variants: [
      { label: '250×250', w: 250, d: 250, h: 82 },
      { label: '280×280', w: 280, d: 280, h: 82 },
    ],
  },
  {
    key: 'sofa_u',
    name: 'Divano a U',
    group: 'living',
    category: 'living',
    dimensions: { w: 320, d: 170, h: 82 },
    defaultZCm: 0,
    color: '#948E82',
    tags: 'divano U panoramico soggiorno',
    variants: [
      { label: '320×170', w: 320, d: 170, h: 82 },
      { label: '360×190', w: 360, d: 190, h: 82 },
    ],
  },
  {
    key: 'armchair',
    name: 'Poltrona',
    group: 'living',
    category: 'living',
    dimensions: { w: 80, d: 85, h: 82 },
    defaultZCm: 0,
    color: '#A8A297',
    tags: 'poltrona relax soggiorno',
    variants: [
      { label: '80×85', w: 80, d: 85, h: 82 },
      { label: '95×90', w: 95, d: 90, h: 82 },
    ],
  },
  {
    key: 'pouf',
    name: 'Pouf',
    group: 'living',
    category: 'living',
    dimensions: { w: 60, d: 60, h: 42 },
    defaultZCm: 0,
    color: '#B0AAA0',
    tags: 'pouf poggiapiedi soggiorno',
    variants: [
      { label: '60×60', w: 60, d: 60, h: 42 },
      { label: '80×80', w: 80, d: 80, h: 42 },
    ],
  },
  {
    key: 'tv_standalone',
    name: 'Televisione (parete / mobile)',
    group: 'living',
    category: 'living',
    dimensions: { w: 123, d: 6, h: 71 },
    defaultZCm: 85,
    color: '#1E293B',
    tags: 'tv televisore schermo piatto 43 55 65 75 85 pollici antenna',
    variants: [
      { label: '43" (96×56)', w: 96, d: 6, h: 56, z: 85 },
      { label: '55" (123×71)', w: 123, d: 6, h: 71, z: 85 },
      { label: '65" (145×83)', w: 145, d: 6, h: 83, z: 85 },
      { label: '75" (168×96)', w: 168, d: 6, h: 96, z: 85 },
      { label: '85" (190×109)', w: 190, d: 6, h: 109, z: 85 },
    ],
  },
  {
    key: 'tv_unit',
    name: 'Mobile TV',
    group: 'living',
    category: 'living',
    dimensions: { w: 160, d: 42, h: 45 },
    defaultZCm: 0,
    color: '#BFA78A',
    tags: 'mobile tv basso soggiorno console',
    variants: [
      { label: '120×42', w: 120, d: 42, h: 45 },
      { label: '160×42', w: 160, d: 42, h: 45 },
      { label: '200×42', w: 200, d: 42, h: 45 },
      { label: '240×45', w: 240, d: 45, h: 45 },
    ],
  },
  {
    key: 'tv_unit_with_tv',
    name: 'Mobile TV + TV integrata',
    group: 'living',
    category: 'living',
    dimensions: { w: 160, d: 45, h: 125 },
    defaultZCm: 0,
    color: '#BFA78A',
    tags: 'mobile tv televisione schermo soggiorno',
    variants: [
      { label: '160×45', w: 160, d: 45, h: 125 },
      { label: '200×45', w: 200, d: 45, h: 125 },
    ],
  },
  {
    key: 'dining_table_rect',
    name: 'Tavolo rettangolare',
    group: 'living',
    category: 'living',
    dimensions: { w: 160, d: 90, h: 75 },
    defaultZCm: 0,
    color: '#C4A882',
    tags: 'tavolo pranzo cena rettangolare cucina soggiorno',
    variants: [
      { label: '120×80', w: 120, d: 80, h: 75 },
      { label: '140×80', w: 140, d: 80, h: 75 },
      { label: '160×90', w: 160, d: 90, h: 75 },
      { label: '180×90', w: 180, d: 90, h: 75 },
      { label: '200×100', w: 200, d: 100, h: 75 },
      { label: '240×100', w: 240, d: 100, h: 75 },
    ],
  },
  {
    key: 'dining_table_square',
    name: 'Tavolo quadrato',
    group: 'living',
    category: 'living',
    dimensions: { w: 90, d: 90, h: 75 },
    defaultZCm: 0,
    color: '#C4A882',
    tags: 'tavolo pranzo quadrato',
    variants: [
      { label: '80×80', w: 80, d: 80, h: 75 },
      { label: '90×90', w: 90, d: 90, h: 75 },
      { label: '120×120', w: 120, d: 120, h: 75 },
      { label: '140×140', w: 140, d: 140, h: 75 },
    ],
  },
  {
    key: 'dining_table_round',
    name: 'Tavolo rotondo',
    group: 'living',
    category: 'living',
    dimensions: { w: 120, d: 120, h: 75 },
    defaultZCm: 0,
    color: '#C4A882',
    tags: 'tavolo tondo rotondo circolare pranzo',
    variants: [
      { label: 'Ø100', w: 100, d: 100, h: 75 },
      { label: 'Ø120', w: 120, d: 120, h: 75 },
      { label: 'Ø140', w: 140, d: 140, h: 75 },
      { label: 'Ø160', w: 160, d: 160, h: 75 },
    ],
  },
  {
    key: 'coffee_table',
    name: 'Tavolino basso',
    group: 'living',
    category: 'living',
    dimensions: { w: 110, d: 60, h: 40 },
    defaultZCm: 0,
    color: '#CBB494',
    tags: 'tavolino salotto divano basso',
    variants: [
      { label: '90×55', w: 90, d: 55, h: 40 },
      { label: '110×60', w: 110, d: 60, h: 40 },
      { label: 'Ø80', w: 80, d: 80, h: 40 },
    ],
  },
  {
    key: 'dining_chair',
    name: 'Sedia da pranzo',
    group: 'living',
    category: 'living',
    dimensions: { w: 46, d: 48, h: 85 },
    defaultZCm: 0,
    color: '#A69D8E',
    tags: 'sedia pranzo tavolo cucina soggiorno',
    variants: [
      { label: '46×48', w: 46, d: 48, h: 85 },
      { label: '50×52', w: 50, d: 52, h: 85 },
    ],
  },
  {
    key: 'rug',
    name: 'Tappeto decorativo',
    group: 'living',
    category: 'living',
    dimensions: { w: 230, d: 160, h: 2 },
    defaultZCm: 0,
    color: '#D8D2C5',
    tags: 'tappeto soggiorno camera salotto arredo',
    variants: [
      { label: '160×230', w: 230, d: 160, h: 2 },
      { label: '200×300', w: 300, d: 200, h: 2 },
      { label: '240×340', w: 340, d: 240, h: 2 },
      { label: 'Ø160', w: 160, d: 160, h: 2 },
    ],
  },

  // ============================================================================
  // STUDIO & COMPUTER
  // ============================================================================
  {
    key: 'desk',
    name: 'Scrivania',
    group: 'office',
    category: 'bedroom',
    dimensions: { w: 140, d: 70, h: 75 },
    defaultZCm: 0,
    color: '#C4A882',
    tags: 'scrivania studio ufficio smart working pc',
    variants: [
      { label: '100×60', w: 100, d: 60, h: 75 },
      { label: '120×60', w: 120, d: 60, h: 75 },
      { label: '140×70', w: 140, d: 70, h: 75 },
      { label: '160×80', w: 160, d: 80, h: 75 },
      { label: '180×80', w: 180, d: 80, h: 75 },
    ],
  },
  {
    key: 'desk_l',
    name: 'Scrivania angolare / a L',
    group: 'office',
    category: 'bedroom',
    dimensions: { w: 160, d: 140, h: 75 },
    defaultZCm: 0,
    color: '#BFA37D',
    tags: 'scrivania angolo L studio ufficio',
    variants: [
      { label: '140×140', w: 140, d: 140, h: 75 },
      { label: '160×140', w: 160, d: 140, h: 75 },
      { label: '180×160', w: 180, d: 160, h: 75 },
    ],
  },
  {
    key: 'pc_workstation',
    name: 'Postazione Computer',
    group: 'office',
    category: 'bedroom',
    dimensions: { w: 160, d: 80, h: 120 },
    defaultZCm: 0,
    color: '#9FA6AE',
    tags: 'computer pc monitor scrivania gaming lavoro lan prese',
    variants: [
      { label: '1 Mon. 120×70', w: 120, d: 70, h: 120 },
      { label: '2 Mon. 160×80', w: 160, d: 80, h: 120 },
    ],
  },
  {
    key: 'office_chair',
    name: 'Sedia ufficio',
    group: 'office',
    category: 'bedroom',
    dimensions: { w: 60, d: 60, h: 95 },
    defaultZCm: 0,
    color: '#52544F',
    tags: 'sedia poltroncina scrivania ufficio studio',
    variants: [{ label: '60×60', w: 60, d: 60, h: 95 }],
  },

  // ============================================================================
  // CAMERA
  // ============================================================================
  {
    key: 'bed_double',
    name: 'Letto matrimoniale',
    group: 'bedroom',
    category: 'bedroom',
    dimensions: { w: 175, d: 215, h: 95 },
    defaultZCm: 0,
    color: '#B5AFA4',
    tags: 'letto matrimoniale camera notte 160 180',
    variants: [
      { label: '160×200 (175×215)', w: 175, d: 215, h: 95 },
      { label: '180×200 (195×215)', w: 195, d: 215, h: 95 },
    ],
  },
  {
    key: 'bed_queen',
    name: 'Letto 1 piazza e mezza',
    group: 'bedroom',
    category: 'bedroom',
    dimensions: { w: 135, d: 210, h: 95 },
    defaultZCm: 0,
    color: '#B5AFA4',
    tags: 'letto piazza mezza 120 camera',
    variants: [{ label: '120×200 (135×210)', w: 135, d: 210, h: 95 }],
  },
  {
    key: 'bed_single',
    name: 'Letto singolo',
    group: 'bedroom',
    category: 'bedroom',
    dimensions: { w: 100, d: 208, h: 90 },
    defaultZCm: 0,
    color: '#B5AFA4',
    tags: 'letto singolo cameretta 80 90',
    variants: [
      { label: '80×200 (90×208)', w: 90, d: 208, h: 90 },
      { label: '90×200 (100×208)', w: 100, d: 208, h: 90 },
    ],
  },
  {
    key: 'bed_bunk',
    name: 'Letto a castello',
    group: 'bedroom',
    category: 'bedroom',
    dimensions: { w: 98, d: 208, h: 170 },
    defaultZCm: 0,
    color: '#A8A094',
    tags: 'letto castello cameretta doppio',
    variants: [{ label: '90×200×170', w: 98, d: 208, h: 170 }],
  },
  {
    key: 'nightstand',
    name: 'Comodino',
    group: 'bedroom',
    category: 'bedroom',
    dimensions: { w: 45, d: 40, h: 48 },
    defaultZCm: 0,
    color: '#C6B39A',
    tags: 'comodino camera letto',
    variants: [
      { label: '45×40', w: 45, d: 40, h: 48 },
      { label: '55×42', w: 55, d: 42, h: 48 },
    ],
  },
  {
    key: 'wardrobe_hinged',
    name: 'Armadio battente',
    group: 'bedroom',
    category: 'storage',
    dimensions: { w: 200, d: 60, h: 240 },
    defaultZCm: 0,
    color: '#D8D4CB',
    tags: 'armadio ante battenti guardaroba camera',
    variants: [
      { label: '2A 100×60', w: 100, d: 60, h: 240 },
      { label: '4A 200×60', w: 200, d: 60, h: 240 },
      { label: '6A 300×60', w: 300, d: 60, h: 240 },
    ],
  },
  {
    key: 'wardrobe_sliding',
    name: 'Armadio scorrevole',
    group: 'bedroom',
    category: 'storage',
    dimensions: { w: 240, d: 65, h: 240 },
    defaultZCm: 0,
    color: '#D2CEC4',
    tags: 'armadio ante scorrevoli guardaroba camera',
    variants: [
      { label: '180×65', w: 180, d: 65, h: 240 },
      { label: '240×65', w: 240, d: 65, h: 240 },
      { label: '270×65', w: 270, d: 65, h: 240 },
      { label: '300×65', w: 300, d: 65, h: 240 },
    ],
  },
  {
    key: 'dresser',
    name: 'Comò / Cassettiera',
    group: 'bedroom',
    category: 'storage',
    dimensions: { w: 120, d: 50, h: 80 },
    defaultZCm: 0,
    color: '#C6B39A',
    tags: 'como cassettiera camera',
    variants: [
      { label: '100×50', w: 100, d: 50, h: 80 },
      { label: '120×50', w: 120, d: 50, h: 80 },
      { label: '140×50', w: 140, d: 50, h: 80 },
    ],
  },

  // ============================================================================
  // BAGNO
  // ============================================================================
  {
    key: 'vanity_sink',
    name: 'Lavabo / Mobile bagno',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 80, d: 46, h: 85 },
    defaultZCm: 0,
    color: '#E6E4DD',
    tags: 'lavabo lavandino mobile bagno doppio acqua scarico',
    variants: [
      { label: '60×46', w: 60, d: 46, h: 85 },
      { label: '80×46', w: 80, d: 46, h: 85 },
      { label: '100×46', w: 100, d: 46, h: 85 },
      { label: '120×46 (2V)', w: 120, d: 46, h: 85 },
    ],
  },
  {
    key: 'shower_box',
    name: 'Doccia',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 100, d: 80, h: 200 },
    defaultZCm: 0,
    color: '#DDE6ED',
    tags: 'piatto box doccia bagno acqua scarico',
    variants: [
      { label: '70×90', w: 90, d: 70, h: 200 },
      { label: '80×80', w: 80, d: 80, h: 200 },
      { label: '80×100', w: 100, d: 80, h: 200 },
      { label: '80×120', w: 120, d: 80, h: 200 },
      { label: '90×90', w: 90, d: 90, h: 200 },
      { label: '90×140', w: 140, d: 90, h: 200 },
    ],
  },
  {
    key: 'shower_walkin',
    name: 'Doccia Walk-in',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 140, d: 90, h: 200 },
    defaultZCm: 0,
    color: '#D4E4F0',
    tags: 'doccia walkin walk-in vetro bagno',
    variants: [
      { label: '80×120', w: 120, d: 80, h: 200 },
      { label: '90×140', w: 140, d: 90, h: 200 },
      { label: '90×160', w: 160, d: 90, h: 200 },
    ],
  },
  {
    key: 'bathtub',
    name: 'Vasca da bagno',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 170, d: 70, h: 55 },
    defaultZCm: 0,
    color: '#ECECE8',
    tags: 'vasca bagno acqua scarico',
    variants: [
      { label: '150×70', w: 150, d: 70, h: 55 },
      { label: '160×70', w: 160, d: 70, h: 55 },
      { label: '170×70', w: 170, d: 70, h: 55 },
      { label: '180×80', w: 180, d: 80, h: 55 },
    ],
  },
  {
    key: 'wc',
    name: 'WC',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 36, d: 52, h: 42 },
    defaultZCm: 0,
    color: '#F1F0EC',
    tags: 'wc water vaso sanitario bagno scarico 110',
    variants: [
      { label: '36×52', w: 36, d: 52, h: 42 },
      { label: '36×56', w: 36, d: 56, h: 42 },
    ],
  },
  {
    key: 'bidet',
    name: 'Bidet',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 36, d: 52, h: 42 },
    defaultZCm: 0,
    color: '#F1F0EC',
    tags: 'bidet sanitario bagno acqua scarico',
    variants: [
      { label: '36×52', w: 36, d: 52, h: 42 },
      { label: '36×56', w: 36, d: 56, h: 42 },
    ],
  },
  {
    key: 'towel_warmer',
    name: 'Termoarredo',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 50, d: 10, h: 150 },
    defaultZCm: 30,
    color: '#E2E4E6',
    tags: 'termoarredo scaldasalviette bagno riscaldamento',
    variants: [
      { label: '50×120', w: 50, d: 10, h: 120, z: 30 },
      { label: '50×150', w: 50, d: 10, h: 150, z: 30 },
      { label: '60×180', w: 60, d: 10, h: 180, z: 30 },
    ],
  },
  {
    key: 'bath_mirror',
    name: 'Specchiera bagno LED',
    group: 'bathroom',
    category: 'bathroom',
    dimensions: { w: 80, d: 6, h: 75 },
    defaultZCm: 115,
    color: '#CBD5E1',
    tags: 'specchio specchiera bagno led luce lavabo',
    variants: [
      { label: '60×75', w: 60, d: 6, h: 75, z: 115 },
      { label: '80×75', w: 80, d: 6, h: 75, z: 115 },
      { label: '100×75', w: 100, d: 6, h: 75, z: 115 },
      { label: '120×75', w: 120, d: 6, h: 75, z: 115 },
    ],
  },
  {
    key: 'bath_tall_cabinet',
    name: 'Colonna bagno',
    group: 'bathroom',
    category: 'storage',
    dimensions: { w: 35, d: 35, h: 165 },
    defaultZCm: 0,
    color: '#E2E0D8',
    tags: 'colonna mobiletto pensile bagno contenitore',
    variants: [
      { label: '35×35×165', w: 35, d: 35, h: 165 },
      { label: '40×35×180', w: 40, d: 35, h: 180 },
    ],
  },

  // ============================================================================
  // LAVANDERIA & GARAGE / EV
  // ============================================================================
  {
    key: 'washing_machine',
    name: 'Lavatrice',
    group: 'utility',
    category: 'appliance',
    dimensions: { w: 60, d: 60, h: 85 },
    defaultZCm: 0,
    color: '#E5E7EB',
    tags: 'lavatrice slim lavanderia acqua scarico presa',
    variants: [
      { label: 'Slim 60×45', w: 60, d: 45, h: 85 },
      { label: 'Std 60×60', w: 60, d: 60, h: 85 },
    ],
  },
  {
    key: 'dryer',
    name: 'Asciugatrice',
    group: 'utility',
    category: 'appliance',
    dimensions: { w: 60, d: 60, h: 85 },
    defaultZCm: 0,
    color: '#DFE2E6',
    tags: 'asciugatrice lavanderia',
    variants: [{ label: '60×60', w: 60, d: 60, h: 85 }],
  },
  {
    key: 'laundry_tower',
    name: 'Colonna Lavatrice + Asciug.',
    group: 'utility',
    category: 'appliance',
    dimensions: { w: 60, d: 62, h: 172 },
    defaultZCm: 0,
    color: '#E2E5E9',
    tags: 'colonna bucato lavatrice asciugatrice lavanderia',
    variants: [{ label: '60×62×172', w: 60, d: 62, h: 172 }],
  },
  {
    key: 'laundry_sink',
    name: 'Pilozzo lavanderia',
    group: 'utility',
    category: 'bathroom',
    dimensions: { w: 60, d: 50, h: 85 },
    defaultZCm: 0,
    color: '#ECECE8',
    tags: 'pilozzo lavatoio lavanderia acqua scarico',
    variants: [
      { label: '60×50', w: 60, d: 50, h: 85 },
      { label: '60×60', w: 60, d: 60, h: 85 },
    ],
  },
  {
    key: 'ev_wallbox',
    name: 'Colonnina ricarica (Wallbox EV)',
    group: 'utility',
    category: 'appliance',
    dimensions: { w: 32, d: 16, h: 45 },
    defaultZCm: 120,
    color: '#0F766E',
    tags: 'wallbox colonnina ricarica ev auto elettrica garage',
    variants: [
      { label: 'Compatta 25×14', w: 25, d: 14, h: 40, z: 120 },
      { label: 'Standard 32×16', w: 32, d: 16, h: 45, z: 120 },
    ],
  },
  {
    key: 'car_sedan',
    name: 'Berlina EV / Auto garage',
    group: 'utility',
    category: 'custom',
    dimensions: { w: 472, d: 185, h: 144 },
    defaultZCm: 0,
    color: '#EAECEF',
    tags: 'auto macchina berlina ev elettrica suv utilitaria garage box',
    variants: [
      { label: 'Berlina EV 472×185', w: 472, d: 185, h: 144 },
      { label: 'Utilit. 400×175', w: 400, d: 175, h: 150 },
      { label: 'Berl./SUV 450×185', w: 450, d: 185, h: 160 },
      { label: 'SUV XL 490×195', w: 490, d: 195, h: 170 },
    ],
  },
  {
    key: 'moto_bike',
    name: 'Moto / Bici',
    group: 'utility',
    category: 'custom',
    dimensions: { w: 210, d: 80, h: 115 },
    defaultZCm: 0,
    color: '#6B7280',
    tags: 'moto scooter bicicletta bici garage',
    variants: [{ label: '210×80', w: 210, d: 80, h: 115 }],
  },

  // ============================================================================
  // MOBILI & CONTENITORI
  // ============================================================================
  {
    key: 'sideboard',
    name: 'Madia / Credenza',
    group: 'storage',
    category: 'storage',
    dimensions: { w: 180, d: 45, h: 75 },
    defaultZCm: 0,
    color: '#C2B097',
    tags: 'madia credenza soggiorno ingresso contenitore',
    variants: [
      { label: '140×45', w: 140, d: 45, h: 75 },
      { label: '180×45', w: 180, d: 45, h: 75 },
      { label: '210×45', w: 210, d: 45, h: 75 },
    ],
  },
  {
    key: 'bookcase',
    name: 'Libreria',
    group: 'storage',
    category: 'storage',
    dimensions: { w: 120, d: 35, h: 200 },
    defaultZCm: 0,
    color: '#C2B8A8',
    tags: 'libreria scaffale libri soggiorno studio',
    variants: [
      { label: '80×35', w: 80, d: 35, h: 200 },
      { label: '120×35', w: 120, d: 35, h: 200 },
      { label: '160×35', w: 160, d: 35, h: 220 },
    ],
  },
  {
    key: 'entry_shoe_cabinet',
    name: 'Scarpiera / Mobile ingresso',
    group: 'storage',
    category: 'storage',
    dimensions: { w: 100, d: 35, h: 110 },
    defaultZCm: 0,
    color: '#CBC3B5',
    tags: 'scarpiera ingresso corridoio mobile',
    variants: [
      { label: '80×30', w: 80, d: 30, h: 100 },
      { label: '100×35', w: 100, d: 35, h: 110 },
    ],
  },
  {
    key: 'garage_shelf',
    name: 'Scaffale garage / ripostiglio',
    group: 'storage',
    category: 'storage',
    dimensions: { w: 100, d: 50, h: 200 },
    defaultZCm: 0,
    color: '#9CA3AF',
    tags: 'scaffale scaffalatura garage ripostiglio dispensa',
    variants: [
      { label: '90×40', w: 90, d: 40, h: 180 },
      { label: '100×50', w: 100, d: 50, h: 200 },
      { label: '120×50', w: 120, d: 50, h: 200 },
    ],
  },
  {
    key: 'custom_box',
    name: 'Mobile generico su misura',
    group: 'storage',
    category: 'custom',
    dimensions: { w: 100, d: 50, h: 80 },
    defaultZCm: 0,
    color: '#B8B4AA',
    tags: 'generico su misura custom cubo box ingombro',
    variants: [{ label: '100×50×80', w: 100, d: 50, h: 80 }],
  },

  // ============================================================================
  // ESTERNO / PORTICO / TERRAZZO
  // ============================================================================
  {
    key: 'outdoor_table',
    name: 'Tavolo da esterno',
    group: 'outdoor',
    category: 'living',
    dimensions: { w: 200, d: 100, h: 75 },
    defaultZCm: 0,
    color: '#A98E6E',
    tags: 'tavolo esterno portico giardino terrazzo pranzo',
    variants: [
      { label: '160×90', w: 160, d: 90, h: 75 },
      { label: '200×100', w: 200, d: 100, h: 75 },
      { label: '240×100', w: 240, d: 100, h: 75 },
    ],
  },
  {
    key: 'outdoor_lounge',
    name: 'Divano / Salottino outdoor',
    group: 'outdoor',
    category: 'living',
    dimensions: { w: 180, d: 80, h: 76 },
    defaultZCm: 0,
    color: '#8F8B7F',
    tags: 'salotto salottino divano esterno portico terrazzo lounge',
    variants: [
      { label: '160×78', w: 160, d: 78, h: 76 },
      { label: '180×80', w: 180, d: 80, h: 76 },
      { label: '220×85', w: 220, d: 85, h: 76 },
    ],
  },
  {
    key: 'outdoor_chair',
    name: 'Poltroncina esterno',
    group: 'outdoor',
    category: 'living',
    dimensions: { w: 64, d: 66, h: 78 },
    defaultZCm: 0,
    color: '#9A968A',
    tags: 'poltroncina sedia esterno terrazzo portico lounge',
    variants: [
      { label: '64×66', w: 64, d: 66, h: 78 },
      { label: '72×72', w: 72, d: 72, h: 78 },
    ],
  },
  {
    key: 'plant_pot',
    name: 'Pianta decorativa in vaso',
    group: 'outdoor',
    category: 'custom',
    dimensions: { w: 45, d: 45, h: 130 },
    defaultZCm: 0,
    color: '#6B8E6B',
    tags: 'pianta vaso verde decorazione soggiorno portico terrazzo',
    variants: [
      { label: 'Ø35×90', w: 35, d: 35, h: 90 },
      { label: 'Ø45×130', w: 45, d: 45, h: 130 },
      { label: 'Ø55×165', w: 55, d: 55, h: 165 },
    ],
  },
];

/** Maps legacy preset keys from earlier saved projects to their canonical Super Catalog key. */
const LEGACY_PRESET_ALIAS: Record<string, string> = {
  kitchen_base_60: 'kitchen_base',
  kitchen_wall_unit_60: 'kitchen_wall_unit',
  kitchen_column: 'kitchen_fridge',
  kitchen_oven_column: 'kitchen_oven',
  dining_table_4: 'dining_table_rect',
  dining_table_6: 'dining_table_rect',
  dining_table_8: 'dining_table_rect',
  sofa_2: 'sofa_linear',
  sofa_3: 'sofa_linear',
  wardrobe_2: 'wardrobe_hinged',
  wardrobe_4: 'wardrobe_hinged',
  wardrobe_6: 'wardrobe_hinged',
  shower_80x80: 'shower_box',
  shower_80x100: 'shower_box',
  shower_80x120: 'shower_box',
};

export function resolveCanonicalPresetKey(key: string | undefined): string {
  if (!key) return 'custom_box';
  return LEGACY_PRESET_ALIAS[key] ?? key;
}

export function getFurniturePreset(key: string): FurniturePreset {
  const canonical = resolveCanonicalPresetKey(key);
  return (
    FURNITURE_CATALOG.find((p) => p.key === canonical) ??
    FURNITURE_CATALOG[0]!
  );
}
