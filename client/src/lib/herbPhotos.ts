/** Photos des herbes (Wikimedia Commons, licences libres). Les fichiers sont dans public/herbes/. */
export type HerbPhoto = { src: string; by: string; lic: string; where?: string };
export const HERB_PHOTOS: Record<string, HerbPhoto> = {};
