import type {
  FloorLevel,
  FloorplanBackground,
  KantierProject,
  LayerId,
  LayerMap,
  LegacyKantierProjectV1,
  MepLayerId,
  MepMaterialType,
  MepNodeSubtype,
  OpeningType,
  PriceListItem,
  RoomType,
} from '@/types/project';

export interface LayerMeta {
  id: LayerId;
  label: string;
  color: string;
  shortCode: string;
}

export const LAYER_META: Record<LayerId, LayerMeta> = {
  structure: {
    id: 'structure',
    label: 'Struttura e Murature',
    color: '#373A36',
    shortCode: 'STR',
  },
  electrical: {
    id: 'electrical',
    label: 'Elettrico e Dati',
    color: '#0284C7',
    shortCode: 'ELE',
  },
  plumbing: {
    id: 'plumbing',
    label: 'Idraulico e Scarichi',
    color: '#1D4ED8',
    shortCode: 'IDR',
  },
  heating: {
    id: 'heating',
    label: 'Riscaldamento',
    color: '#EA580C',
    shortCode: 'RIS',
  },
  gas: {
    id: 'gas',
    label: 'Impianto Gas',
    color: '#CA8A04',
    shortCode: 'GAS',
  },
  furniture: {
    id: 'furniture',
    label: 'Arredi e Ingombri',
    color: '#78716C',
    shortCode: 'ARR',
  },
  annotations: {
    id: 'annotations',
    label: 'Quote e Annotazioni',
    color: '#57534E',
    shortCode: 'ANN',
  },
};

export const LAYER_ORDER: LayerId[] = [
  'structure',
  'electrical',
  'plumbing',
  'heating',
  'gas',
  'furniture',
  'annotations',
];

export const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  living: 'Soggiorno',
  kitchen: 'Cucina',
  bedroom: 'Camera da letto',
  bathroom: 'Bagno',
  hallway: 'Corridoio / Disimpegno',
  utility: 'Ripostiglio / Lavanderia',
};

export const OPENING_TYPE_LABELS: Record<OpeningType, string> = {
  door: 'Porta interna',
  window: 'Finestra',
  french_door: 'Portafinestra',
};

export interface MepNodePreset {
  subtype: MepNodeSubtype;
  label: string;
  layer: MepLayerId;
  defaultZCm: number;
  defaultCircuit?: string;
}

export const MEP_NODE_PRESETS: Record<MepNodeSubtype, MepNodePreset> = {
  socket_503: {
    subtype: 'socket_503',
    label: 'Presa 503',
    layer: 'electrical',
    defaultZCm: 30,
    defaultCircuit: 'P1 Prese',
  },
  switch: {
    subtype: 'switch',
    label: 'Interruttore / Comando',
    layer: 'electrical',
    defaultZCm: 110,
    defaultCircuit: 'L1 Luci',
  },
  panel: {
    subtype: 'panel',
    label: 'Quadro Generale',
    layer: 'electrical',
    defaultZCm: 150,
    defaultCircuit: 'QG',
  },
  junction_box: {
    subtype: 'junction_box',
    label: 'Scatola Derivazione',
    layer: 'electrical',
    defaultZCm: 30,
    defaultCircuit: 'Dorsale',
  },
  light_point: {
    subtype: 'light_point',
    label: 'Punto Luce',
    layer: 'electrical',
    defaultZCm: 210,
    defaultCircuit: 'L1 Luci',
  },
  lan: {
    subtype: 'lan',
    label: 'Presa Dati LAN RJ45',
    layer: 'electrical',
    defaultZCm: 30,
    defaultCircuit: 'D1 Dati/LAN',
  },
  wifi_ap: {
    subtype: 'wifi_ap',
    label: 'Access Point Wi-Fi (PoE)',
    layer: 'electrical',
    defaultZCm: 270,
    defaultCircuit: 'D1 Dati/LAN',
  },
  tv_antenna: {
    subtype: 'tv_antenna',
    label: 'Presa TV Coassiale',
    layer: 'electrical',
    defaultZCm: 30,
    defaultCircuit: 'TV',
  },
  induction_hob: {
    subtype: 'induction_hob',
    label: 'Attacco Piano Induzione (6 mm²)',
    layer: 'electrical',
    defaultZCm: 60,
    defaultCircuit: 'I1 Induzione',
  },
  ev_charger: {
    subtype: 'ev_charger',
    label: 'Colonnina Ricarica EV (Wallbox 6/10 mm²)',
    layer: 'electrical',
    defaultZCm: 120,
    defaultCircuit: 'EV1 Ricarica',
  },
  appliance_point: {
    subtype: 'appliance_point',
    label: 'Presa Dedicata Elettrodomestico',
    layer: 'electrical',
    defaultZCm: 50,
    defaultCircuit: 'C1 Cucina/Forza',
  },
  shutter_switch: {
    subtype: 'shutter_switch',
    label: 'Comando Tapparella Elettrica',
    layer: 'electrical',
    defaultZCm: 110,
    defaultCircuit: 'T1 Tapparelle',
  },
  thermostat: {
    subtype: 'thermostat',
    label: 'Termostato Ambiente',
    layer: 'electrical',
    defaultZCm: 150,
    defaultCircuit: 'CLIMA',
  },
  intercom: {
    subtype: 'intercom',
    label: 'Videocitofono',
    layer: 'electrical',
    defaultZCm: 150,
    defaultCircuit: 'CITOFONO',
  },
  boiler: {
    subtype: 'boiler',
    label: 'Caldaia murale',
    layer: 'heating',
    defaultZCm: 150,
    defaultCircuit: 'TERMO',
  },
  heat_pump: {
    subtype: 'heat_pump',
    label: 'Pompa di Calore (Unità interna)',
    layer: 'heating',
    defaultZCm: 0,
    defaultCircuit: 'PDC',
  },
  ac_split: {
    subtype: 'ac_split',
    label: 'Predisposizione Split Clima',
    layer: 'heating',
    defaultZCm: 235,
    defaultCircuit: 'CLIMA',
  },
  floor_manifold: {
    subtype: 'floor_manifold',
    label: 'Collettore Riscaldamento a Pavimento',
    layer: 'heating',
    defaultZCm: 45,
    defaultCircuit: 'TERMO',
  },
  manifold: {
    subtype: 'manifold',
    label: 'Collettore idraulico',
    layer: 'plumbing',
    defaultZCm: 40,
    defaultCircuit: 'ACS/AF',
  },
  drain: {
    subtype: 'drain',
    label: 'Scarico sanitario',
    layer: 'plumbing',
    defaultZCm: 45,
    defaultCircuit: 'SCARICO',
  },
  drain_stack: {
    subtype: 'drain_stack',
    label: 'Colonna Scarico Principale Ø110',
    layer: 'plumbing',
    defaultZCm: 0,
    defaultCircuit: 'COLONNA-110',
  },
  water_cold: {
    subtype: 'water_cold',
    label: 'Attacco Acqua Fredda',
    layer: 'plumbing',
    defaultZCm: 55,
    defaultCircuit: 'AF',
  },
  water_hot: {
    subtype: 'water_hot',
    label: 'Attacco Acqua Calda',
    layer: 'plumbing',
    defaultZCm: 55,
    defaultCircuit: 'ACS',
  },
  radiator: {
    subtype: 'radiator',
    label: 'Radiatore / Termosifone',
    layer: 'heating',
    defaultZCm: 20,
    defaultCircuit: 'TERMO',
  },
  gas_meter: {
    subtype: 'gas_meter',
    label: 'Contatore Gas',
    layer: 'gas',
    defaultZCm: 120,
    defaultCircuit: 'GAS',
  },
  gas_valve: {
    subtype: 'gas_valve',
    label: 'Valvola Intercettazione Gas',
    layer: 'gas',
    defaultZCm: 110,
    defaultCircuit: 'GAS',
  },
};

export interface MepMaterialPreset {
  materialType: MepMaterialType;
  label: string;
  layer: MepLayerId;
  defaultDiameterMm: number;
  color: string;
}

export const MEP_MATERIAL_PRESETS: Record<MepMaterialType, MepMaterialPreset> = {
  corrugated_pvc_20: {
    materialType: 'corrugated_pvc_20',
    label: 'Corrugato PVC Ø20 (Elettrico)',
    layer: 'electrical',
    defaultDiameterMm: 20,
    color: '#0284C7',
  },
  corrugated_pvc_25: {
    materialType: 'corrugated_pvc_25',
    label: 'Corrugato PVC Ø25 Dorsale',
    layer: 'electrical',
    defaultDiameterMm: 25,
    color: '#0369A1',
  },
  corrugated_pvc_32: {
    materialType: 'corrugated_pvc_32',
    label: 'Corrugato PVC Ø32 Montante / Dorsale',
    layer: 'electrical',
    defaultDiameterMm: 32,
    color: '#075985',
  },
  cable_fs17_1_5: {
    materialType: 'cable_fs17_1_5',
    label: 'Linea Luci FS17 1,5 mm² (Ø20)',
    layer: 'electrical',
    defaultDiameterMm: 20,
    color: '#0EA5E9',
  },
  cable_fs17_2_5: {
    materialType: 'cable_fs17_2_5',
    label: 'Linea Prese FS17 2,5 mm² (Ø20)',
    layer: 'electrical',
    defaultDiameterMm: 20,
    color: '#0284C7',
  },
  cable_fs17_4_0: {
    materialType: 'cable_fs17_4_0',
    label: 'Linea Forza / Cucina FS17 4 mm² (Ø25)',
    layer: 'electrical',
    defaultDiameterMm: 25,
    color: '#0369A1',
  },
  cable_fs17_6_0: {
    materialType: 'cable_fs17_6_0',
    label: 'Linea Induzione FS17 6 mm² (Ø25)',
    layer: 'electrical',
    defaultDiameterMm: 25,
    color: '#1D4ED8',
  },
  cable_lan_cat6: {
    materialType: 'cable_lan_cat6',
    label: 'Corrugato + Cavo LAN Cat.6 (Ø20)',
    layer: 'electrical',
    defaultDiameterMm: 20,
    color: '#06B6D4',
  },
  cable_tv_coax: {
    materialType: 'cable_tv_coax',
    label: 'Corrugato + Cavo TV Coassiale (Ø20)',
    layer: 'electrical',
    defaultDiameterMm: 20,
    color: '#7C3AED',
  },
  multilayer_water_16: {
    materialType: 'multilayer_water_16',
    label: 'Multistrato Acqua Ø16',
    layer: 'plumbing',
    defaultDiameterMm: 16,
    color: '#1D4ED8',
  },
  multilayer_water_20: {
    materialType: 'multilayer_water_20',
    label: 'Multistrato Acqua Dorsale Ø20',
    layer: 'plumbing',
    defaultDiameterMm: 20,
    color: '#DC2626',
  },
  multilayer_water_25: {
    materialType: 'multilayer_water_25',
    label: 'Multistrato Acqua Principale Ø25 (PdC → Collettore)',
    layer: 'plumbing',
    defaultDiameterMm: 25,
    color: '#1E40AF',
  },
  drain_pp_40: {
    materialType: 'drain_pp_40',
    label: 'Scarico PP Ø40',
    layer: 'plumbing',
    defaultDiameterMm: 40,
    color: '#6B5B4D',
  },
  drain_pp_50: {
    materialType: 'drain_pp_50',
    label: 'Scarico PP Ø50 (Lavabi / Docce / Elettrodomestici)',
    layer: 'plumbing',
    defaultDiameterMm: 50,
    color: '#6B5B4D',
  },
  drain_pp_110: {
    materialType: 'drain_pp_110',
    label: 'Scarico WC / Colonna PP Ø110',
    layer: 'plumbing',
    defaultDiameterMm: 110,
    color: '#57534E',
  },
  heating_pex_16: {
    materialType: 'heating_pex_16',
    label: 'Tubo PEX Radiante a Pavimento Ø16',
    layer: 'heating',
    defaultDiameterMm: 16,
    color: '#EA580C',
  },
  heating_multilayer_25: {
    materialType: 'heating_multilayer_25',
    label: 'Dorsale Termica Multistrato Ø25 (PdC → Collettori)',
    layer: 'heating',
    defaultDiameterMm: 25,
    color: '#C2410C',
  },
  gas_copper_18: {
    materialType: 'gas_copper_18',
    label: 'Gas Rame Rivestito Ø18',
    layer: 'gas',
    defaultDiameterMm: 18,
    color: '#CA8A04',
  },
  gas_multilayer_20: {
    materialType: 'gas_multilayer_20',
    label: 'Gas Multistrato Giallo Ø20',
    layer: 'gas',
    defaultDiameterMm: 20,
    color: '#D97706',
  },
};

export const MEP_LAYER_ORDER: MepLayerId[] = [
  'electrical',
  'plumbing',
  'heating',
  'gas',
];

export const MEP_LAYER_SHORT_LABELS: Record<MepLayerId, string> = {
  electrical: 'Elettrico',
  plumbing: 'Idraulico',
  heating: 'Termico',
  gas: 'Gas',
};

export function createDefaultLayers(): LayerMap {
  return {
    structure: { visible: true, opacity: 1 },
    electrical: { visible: true, opacity: 1 },
    plumbing: { visible: true, opacity: 1 },
    heating: { visible: true, opacity: 1 },
    gas: { visible: true, opacity: 1 },
    furniture: { visible: true, opacity: 1 },
    annotations: { visible: true, opacity: 1 },
  };
}

export function createDefaultPriceList(): PriceListItem[] {
  return [
    {
      id: 'pl-wall-lb',
      key: 'wall_load_bearing',
      label: 'Muratura portante / tamponamento (intonacata)',
      layer: 'structure',
      unit: 'mq',
      unitCostMaterial: 48,
      unitCostLabor: 42,
      wastePercent: 8,
    },
    {
      id: 'pl-wall-part',
      key: 'wall_partition',
      label: 'Tramezzo laterizio forato 10 cm',
      layer: 'structure',
      unit: 'mq',
      unitCostMaterial: 22,
      unitCostLabor: 28,
      wastePercent: 8,
    },
    {
      id: 'pl-floor',
      key: 'floor_finish',
      label: 'Massetto + pavimentazione finita',
      layer: 'structure',
      unit: 'mq',
      unitCostMaterial: 38,
      unitCostLabor: 34,
      wastePercent: 10,
    },
    {
      id: 'pl-dem-tram',
      key: 'DEM_TRAM',
      label: 'Demolizione tramezzi (spessore ≤ 15 cm)',
      layer: 'structure',
      unit: 'mq',
      unitCostMaterial: 4,
      unitCostLabor: 24,
      wastePercent: 0,
    },
    {
      id: 'pl-dem-mur',
      key: 'DEM_MUR',
      label: 'Demolizione muratura portante / spessa (> 15 cm)',
      layer: 'structure',
      unit: 'mq',
      unitCostMaterial: 8,
      unitCostLabor: 44,
      wastePercent: 0,
    },
    {
      id: 'pl-dem-inf',
      key: 'DEM_INF',
      label: 'Rimozione infissi esistenti (porte / finestre)',
      layer: 'structure',
      unit: 'pz',
      unitCostMaterial: 5,
      unitCostLabor: 35,
      wastePercent: 0,
    },
    {
      id: 'pl-dem-smalt',
      key: 'DEM_SMALT',
      label: 'Trasporto e smaltimento macerie a discarica autorizzata',
      layer: 'structure',
      unit: 'mc',
      unitCostMaterial: 35,
      unitCostLabor: 45,
      wastePercent: 0,
    },
    {
      id: 'pl-corr-20',
      key: 'corrugated_pvc_20',
      label: 'Tubo corrugato PVC Ø20',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 1.1,
      unitCostLabor: 3.2,
      wastePercent: 15,
    },
    {
      id: 'pl-corr-25',
      key: 'corrugated_pvc_25',
      label: 'Tubo corrugato PVC Ø25 dorsale',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 2.2,
      unitCostLabor: 4.8,
      wastePercent: 15,
    },
    {
      id: 'pl-corr-32',
      key: 'corrugated_pvc_32',
      label: 'Tubo corrugato PVC Ø32 montante / dorsale',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 3.1,
      unitCostLabor: 5.5,
      wastePercent: 15,
    },
    {
      id: 'pl-wall-chase',
      key: 'electrical_wall_chase',
      label: 'Traccia / scanalatura a muro e chiusura malta',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 1.8,
      unitCostLabor: 9.5,
      wastePercent: 5,
    },
    {
      id: 'pl-cable-15',
      key: 'cable_fs17_1_5',
      label: 'Conduttore unipolare FS17 1,5 mm² (Luci)',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 0.45,
      unitCostLabor: 0.65,
      wastePercent: 15,
    },
    {
      id: 'pl-cable-25',
      key: 'cable_fs17_2_5',
      label: 'Conduttore unipolare FS17 2,5 mm² (Prese)',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 0.72,
      unitCostLabor: 0.75,
      wastePercent: 15,
    },
    {
      id: 'pl-cable-40',
      key: 'cable_fs17_4_0',
      label: 'Conduttore unipolare FS17 4 mm² (Forza / Cucina)',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 1.15,
      unitCostLabor: 0.9,
      wastePercent: 15,
    },
    {
      id: 'pl-cable-60',
      key: 'cable_fs17_6_0',
      label: 'Conduttore unipolare FS17 6 mm² (Piano Induzione)',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 1.75,
      unitCostLabor: 1.1,
      wastePercent: 15,
    },
    {
      id: 'pl-lan',
      key: 'cable_lan_cat6',
      label: 'Cavo dati UTP Cat.6 + corrugato Ø20 dedicato',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 2.1,
      unitCostLabor: 4.0,
      wastePercent: 15,
    },
    {
      id: 'pl-tv-coax',
      key: 'cable_tv_coax',
      label: 'Cavo TV coassiale + corrugato Ø20 dedicato',
      layer: 'electrical',
      unit: 'm',
      unitCostMaterial: 1.8,
      unitCostLabor: 3.8,
      wastePercent: 15,
    },
    {
      id: 'pl-induction',
      key: 'induction_hob',
      label: 'Punto attacco piano a induzione 6 mm² + scatola',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 32,
      unitCostLabor: 45,
      wastePercent: 0,
    },
    {
      id: 'pl-ev-charger',
      key: 'ev_charger',
      label: 'Predisposizione Wallbox EV (linea dedicata 6/10 mm² + protezioni)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 145,
      unitCostLabor: 125,
      wastePercent: 0,
    },
    {
      id: 'pl-tv-node',
      key: 'tv_antenna',
      label: 'Presa TV coassiale completa (503 + frutto + placca)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 22,
      unitCostLabor: 28,
      wastePercent: 0,
    },
    {
      id: 'pl-lan-node',
      key: 'lan',
      label: 'Presa Dati LAN RJ45 completa (503 + keystone Cat.6 + placca)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 24,
      unitCostLabor: 30,
      wastePercent: 0,
    },
    {
      id: 'pl-wifi-ap',
      key: 'wifi_ap',
      label: 'Punto Access Point Wi-Fi a soffitto/parete (Cat.6 PoE + scatola)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 95,
      unitCostLabor: 45,
      wastePercent: 0,
    },
    {
      id: 'pl-appliance-point',
      key: 'appliance_point',
      label: 'Presa dedicata elettrodomestico 16A (503 + bipolare/Schuko)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 22,
      unitCostLabor: 32,
      wastePercent: 0,
    },
    {
      id: 'pl-shutter',
      key: 'shutter_switch',
      label: 'Comando tapparella elettrica (saliscendi 503)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 24,
      unitCostLabor: 32,
      wastePercent: 0,
    },
    {
      id: 'pl-thermostat',
      key: 'thermostat',
      label: 'Termostato ambiente digitale da incasso',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 68,
      unitCostLabor: 35,
      wastePercent: 0,
    },
    {
      id: 'pl-intercom',
      key: 'intercom',
      label: 'Postazione interna videocitofono',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 185,
      unitCostLabor: 65,
      wastePercent: 0,
    },
    {
      id: 'pl-heat-pump',
      key: 'heat_pump',
      label: 'Predisposizione Pompa di Calore (unità interna)',
      layer: 'heating',
      unit: 'pz',
      unitCostMaterial: 320,
      unitCostLabor: 240,
      wastePercent: 0,
    },
    {
      id: 'pl-ac-split',
      key: 'ac_split',
      label: 'Predisposizione climatizzatore split (scatola + tubi)',
      layer: 'heating',
      unit: 'pz',
      unitCostMaterial: 95,
      unitCostLabor: 110,
      wastePercent: 0,
    },
    {
      id: 'pl-floor-manifold',
      key: 'floor_manifold',
      label: 'Collettore riscaldamento a pavimento + cassetta',
      layer: 'heating',
      unit: 'pz',
      unitCostMaterial: 290,
      unitCostLabor: 160,
      wastePercent: 0,
    },
    {
      id: 'pl-boiler',
      key: 'boiler',
      label: 'Predisposizione caldaia murale (raccordi + scarico condensa)',
      layer: 'heating',
      unit: 'pz',
      unitCostMaterial: 180,
      unitCostLabor: 190,
      wastePercent: 0,
    },
    {
      id: 'pl-radiator',
      key: 'radiator',
      label: 'Punto attacco radiatore / termosifone (valvola + detentore)',
      layer: 'heating',
      unit: 'pz',
      unitCostMaterial: 45,
      unitCostLabor: 65,
      wastePercent: 0,
    },
    {
      id: 'pl-socket-503',
      key: 'socket_503',
      label: 'Punto presa completo (503 + frutto + placca)',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 18,
      unitCostLabor: 28,
      wastePercent: 0,
    },
    {
      id: 'pl-switch',
      key: 'switch',
      label: 'Punto comando / interruttore completo',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 16,
      unitCostLabor: 26,
      wastePercent: 0,
    },
    {
      id: 'pl-panel',
      key: 'panel',
      label: 'Quadro elettrico generale 24M + differenziali',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 260,
      unitCostLabor: 180,
      wastePercent: 0,
    },
    {
      id: 'pl-jbox',
      key: 'junction_box',
      label: 'Scatola di derivazione da incasso PT4/PT6',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 9,
      unitCostLabor: 18,
      wastePercent: 0,
    },
    {
      id: 'pl-light',
      key: 'light_point',
      label: 'Punto luce a soffitto / parete',
      layer: 'electrical',
      unit: 'pz',
      unitCostMaterial: 12,
      unitCostLabor: 25,
      wastePercent: 0,
    },
    {
      id: 'pl-water-16',
      key: 'multilayer_water_16',
      label: 'Tubo multistrato isolato Ø16 acqua sanitaria',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 4.2,
      unitCostLabor: 7.5,
      wastePercent: 10,
    },
    {
      id: 'pl-water-20',
      key: 'multilayer_water_20',
      label: 'Tubo multistrato isolato Ø20 dorsale acqua',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 5.8,
      unitCostLabor: 8.5,
      wastePercent: 10,
    },
    {
      id: 'pl-water-25',
      key: 'multilayer_water_25',
      label: 'Tubo multistrato isolato Ø25 montante PdC/collettore',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 7.4,
      unitCostLabor: 9.5,
      wastePercent: 10,
    },
    {
      id: 'pl-plumb-chase',
      key: 'plumbing_wall_chase',
      label: 'Traccia / scanalatura a muro idraulica e chiusura',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 2.2,
      unitCostLabor: 11.0,
      wastePercent: 5,
    },
    {
      id: 'pl-drain-40',
      key: 'drain_pp_40',
      label: 'Tubo scarico PP insonorizzato Ø40',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 5.5,
      unitCostLabor: 9.0,
      wastePercent: 10,
    },
    {
      id: 'pl-drain-50',
      key: 'drain_pp_50',
      label: 'Tubo scarico PP insonorizzato Ø50',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 6.4,
      unitCostLabor: 9.5,
      wastePercent: 10,
    },
    {
      id: 'pl-drain-110',
      key: 'drain_pp_110',
      label: 'Tubo scarico WC / colonna PP Ø110',
      layer: 'plumbing',
      unit: 'm',
      unitCostMaterial: 12.5,
      unitCostLabor: 16.0,
      wastePercent: 10,
    },
    {
      id: 'pl-drain-stack',
      key: 'drain_stack',
      label: 'Colonna di scarico verticale Ø110 con braghe',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 85,
      unitCostLabor: 95,
      wastePercent: 0,
    },
    {
      id: 'pl-manifold',
      key: 'manifold',
      label: 'Collettore idrico sanitario con valvole e cassetta',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 165,
      unitCostLabor: 110,
      wastePercent: 0,
    },
    {
      id: 'pl-water-cold',
      key: 'water_cold',
      label: 'Punto attacco acqua fredda sanitaria (curva + rubinetto)',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 22,
      unitCostLabor: 38,
      wastePercent: 0,
    },
    {
      id: 'pl-water-hot',
      key: 'water_hot',
      label: 'Punto attacco acqua calda sanitaria (curva + rubinetto)',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 24,
      unitCostLabor: 38,
      wastePercent: 0,
    },
    {
      id: 'pl-drain-point',
      key: 'drain',
      label: 'Punto scarico sanitario a muro/pavimento (curva tecnica + sifone)',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 26,
      unitCostLabor: 42,
      wastePercent: 0,
    },
    {
      id: 'pl-heat-16',
      key: 'heating_pex_16',
      label: 'Tubo PEX radiante a pavimento Ø16',
      layer: 'heating',
      unit: 'm',
      unitCostMaterial: 1.8,
      unitCostLabor: 3.0,
      wastePercent: 5,
    },
    {
      id: 'pl-heat-25',
      key: 'heating_multilayer_25',
      label: 'Dorsale termica multistrato isolato Ø25 (PdC → Collettori)',
      layer: 'heating',
      unit: 'm',
      unitCostMaterial: 7.2,
      unitCostLabor: 9.0,
      wastePercent: 10,
    },
    {
      id: 'pl-radiant-panel',
      key: 'radiant_insulation_panel',
      label: 'Pannello isolante bugnato per riscaldamento a pavimento',
      layer: 'heating',
      unit: 'mq',
      unitCostMaterial: 18.5,
      unitCostLabor: 12.0,
      wastePercent: 10,
    },
    {
      id: 'pl-gas-18',
      key: 'gas_copper_18',
      label: 'Tubazione gas rame rivestito Ø18 (UNI 7129)',
      layer: 'gas',
      unit: 'm',
      unitCostMaterial: 14.5,
      unitCostLabor: 16.0,
      wastePercent: 10,
    },
    {
      id: 'pl-gas-20',
      key: 'gas_multilayer_20',
      label: 'Tubazione gas multistrato giallo Ø20 (UNI 7129)',
      layer: 'gas',
      unit: 'm',
      unitCostMaterial: 11.0,
      unitCostLabor: 14.0,
      wastePercent: 10,
    },
    {
      id: 'pl-gas-valve',
      key: 'gas_valve',
      label: 'Valvola intercettazione gas a sfera omologata',
      layer: 'gas',
      unit: 'pz',
      unitCostMaterial: 28,
      unitCostLabor: 35,
      wastePercent: 0,
    },
    {
      id: 'pl-gas-meter',
      key: 'gas_meter',
      label: 'Predisposizione nicchia / gruppo misura gas (UNI 7129)',
      layer: 'gas',
      unit: 'pz',
      unitCostMaterial: 95,
      unitCostLabor: 120,
      wastePercent: 0,
    },
    {
      id: 'pl-elbow-90',
      key: 'fitting_elbow_90',
      label: 'Curva / raccordo a 90° (stima automatica)',
      layer: 'plumbing',
      unit: 'pz',
      unitCostMaterial: 6.5,
      unitCostLabor: 8.0,
      wastePercent: 5,
    },
  ];
}

export function createEmptyFloorplan(): FloorplanBackground {
  return {
    dataUrl: null,
    fileName: null,
    naturalWidth: 0,
    naturalHeight: 0,
    opacity: 0.55,
    pixelsPerMeter: 100,
    offsetX: 0,
    offsetY: 0,
    locked: false,
  };
}

export function createEmptyFloor(
  id = 'floor_pt',
  name = 'Piano Terra',
  elevationCm = 0,
  slabThicknessCm = 20,
): FloorLevel {
  return {
    id,
    name,
    elevationCm,
    slabThicknessCm,
    floorplan: createEmptyFloorplan(),
    walls: [],
    openings: [],
    rooms: [],
    mepNodes: [],
    mepRoutes: [],
    furniture: [],
  };
}

export function createEmptyProject(name = 'Nuovo Progetto Grezzo'): KantierProject {
  const now = new Date().toISOString();
  return {
    meta: {
      schemaVersion: 2,
      name,
      createdAt: now,
      updatedAt: now,
      unit: 'cm',
      hasGas: false,
    },
    layers: createDefaultLayers(),
    floors: [createEmptyFloor('floor_pt', 'Piano Terra', 0, 20)],
    priceList: createDefaultPriceList(),
  };
}

export function getActiveFloor(project: KantierProject, activeFloorId: string): FloorLevel {
  return project.floors.find((f) => f.id === activeFloorId) ?? project.floors[0]!;
}

/**
 * Safely normalizes & migrates any saved project JSON (v1 single-floor OR v2 multi-floor)
 * into a guaranteed valid KantierProject v2 with at least one FloorLevel.
 */
export function migrateProject(raw: unknown): KantierProject {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Il file selezionato non è un progetto KANTIER valido (.kantier.json).');
  }

  const candidate = raw as Partial<KantierProject> & LegacyKantierProjectV1;
  const base = createEmptyProject(candidate.meta?.name ?? 'Progetto Importato');

  const mergedLayers: LayerMap = {
    ...base.layers,
    ...(candidate.layers ?? {}),
  };

  const mergedPriceList = (() => {
    if (!Array.isArray(candidate.priceList) || candidate.priceList.length === 0) {
      return base.priceList;
    }
    const existingKeys = new Set(candidate.priceList.map((p) => p.key));
    const missingDefaults = base.priceList.filter((p) => !existingKeys.has(p.key));
    return missingDefaults.length > 0
      ? [...candidate.priceList, ...missingDefaults]
      : candidate.priceList;
  })();

  // Case A: Already v2 multi-floor schema
  if (Array.isArray(candidate.floors) && candidate.floors.length > 0) {
    const normalizedFloors: FloorLevel[] = candidate.floors.map((fl, idx) => {
      const fallback = createEmptyFloor(
        fl.id || `floor_${idx}`,
        fl.name || (idx === 0 ? 'Piano Terra' : `Piano ${idx}`),
        typeof fl.elevationCm === 'number' ? fl.elevationCm : idx * 300,
        typeof fl.slabThicknessCm === 'number' ? fl.slabThicknessCm : idx === 0 ? 20 : 30,
      );
      return {
        ...fallback,
        ...fl,
        floorplan: { ...fallback.floorplan, ...(fl.floorplan ?? {}) },
        walls: Array.isArray(fl.walls) ? fl.walls : [],
        openings: Array.isArray(fl.openings) ? fl.openings : [],
        rooms: Array.isArray(fl.rooms) ? fl.rooms : [],
        mepNodes: Array.isArray(fl.mepNodes) ? fl.mepNodes : [],
        mepRoutes: Array.isArray(fl.mepRoutes) ? fl.mepRoutes : [],
        furniture: Array.isArray(fl.furniture) ? fl.furniture : [],
      };
    });

    return {
      meta: {
        ...base.meta,
        ...(candidate.meta ?? {}),
        schemaVersion: 2,
        hasGas: candidate.meta?.hasGas ?? false,
      },
      layers: mergedLayers,
      floors: normalizedFloors,
      priceList: mergedPriceList,
      ...(Array.isArray(candidate.siteNotes) ? { siteNotes: candidate.siteNotes } : {}),
      ...(Array.isArray(candidate.savedViews) ? { savedViews: candidate.savedViews } : {}),
      ...(candidate.pricing && typeof candidate.pricing === 'object'
        ? { pricing: candidate.pricing }
        : {}),
      ...(candidate.quoteMeta && typeof candidate.quoteMeta === 'object'
        ? { quoteMeta: candidate.quoteMeta }
        : {}),
      ...(candidate.warehouseConfig && typeof candidate.warehouseConfig === 'object'
        ? { warehouseConfig: candidate.warehouseConfig }
        : {}),
      ...(typeof candidate.northAngle === 'number' && Number.isFinite(candidate.northAngle)
        ? { northAngle: ((candidate.northAngle % 360) + 360) % 360 }
        : {}),
      ...(candidate.titleBlock && typeof candidate.titleBlock === 'object'
        ? { titleBlock: candidate.titleBlock }
        : {}),
    };
  }

  // Case B: Legacy v1 single-floor JSON -> automatic migration to 1-floor "Piano Terra"
  if (candidate.meta && Array.isArray(candidate.walls)) {
    const pt = createEmptyFloor('floor_pt', 'Piano Terra', 0, 20);
    return {
      meta: {
        ...base.meta,
        ...candidate.meta,
        schemaVersion: 2,
        hasGas: candidate.meta?.hasGas ?? false,
      },
      layers: mergedLayers,
      floors: [
        {
          ...pt,
          floorplan: { ...pt.floorplan, ...(candidate.floorplan ?? {}) },
          walls: Array.isArray(candidate.walls) ? candidate.walls : [],
          openings: Array.isArray(candidate.openings) ? candidate.openings : [],
          rooms: Array.isArray(candidate.rooms) ? candidate.rooms : [],
          mepNodes: Array.isArray(candidate.mepNodes) ? candidate.mepNodes : [],
          mepRoutes: Array.isArray(candidate.mepRoutes) ? candidate.mepRoutes : [],
          furniture: Array.isArray(candidate.furniture) ? candidate.furniture : [],
        },
      ],
      priceList: mergedPriceList,
    };
  }

  throw new Error('Struttura del file .kantier.json non riconosciuta.');
}
