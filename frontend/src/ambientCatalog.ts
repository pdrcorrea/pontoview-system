export const AMBIENT_ROOT = "/ambientes/v1";
export const AMBIENT_DOCUMENT = AMBIENT_ROOT + "/scene.html";
export const AMBIENT_CATALOG_URL = AMBIENT_ROOT + "/catalog.json";
export const AMBIENT_CATEGORIES = ["Relaxantes","Urbanos","Naturais","Sofisticados","Infantis e família","Impactantes"] as const;
const SLUGS = new Set<string>(["janela-com-chuva","lago-tranquilo","ceu-de-nuvens","campo-ensolarado","pomar","horta","rua-charmosa","praca-urbana","cidade-neon","arquitetura-contemporanea","terraco-panoramico","formas-organicas","baloes-no-vale","estrada-infinita","montanhas-ao-vento","linhas-de-energia","aquario","colinas","cidade-viva","jardim-oriental","litoral","refugio-nas-montanhas","universo","roda-gigante","cidade-iluminada","por-do-sol-no-rio","parque-de-diversoes","baia-urbana"]);
export type AmbientItem = { slug: string; title: string; category: typeof AMBIENT_CATEGORIES[number]; description: string; thumbnail: string; duration: number };
export function ambientPath(slug: string) { return AMBIENT_DOCUMENT + "?scene=" + encodeURIComponent(slug); }
export function ambientUrl(slug: string) { return window.location.origin + ambientPath(slug); }
export function ambientSlugFromUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.origin);
    const host = url.hostname.toLowerCase();
    if (url.origin !== window.location.origin && (url.protocol !== "https:" || !(host === "pontoview.com.br" || host.endsWith(".pontoview.com.br") || host === "pontoview-system.pages.dev" || host.endsWith(".pontoview-system.pages.dev")))) return null;
    const slug = url.searchParams.get("scene");
    return url.pathname === AMBIENT_DOCUMENT && slug && SLUGS.has(slug) ? slug : null;
  } catch { return null; }
}
export function isAmbientItem(item: unknown): item is AmbientItem {
  if (!item || typeof item !== "object") return false;
  const x = item as AmbientItem;
  return SLUGS.has(x.slug) && typeof x.title === "string" && typeof x.description === "string" && AMBIENT_CATEGORIES.includes(x.category) && typeof x.thumbnail === "string" && /^data:image\/(jpeg|webp);base64,/.test(x.thumbnail) && Number.isFinite(x.duration) && x.duration > 0;
}

let catalogPromise: Promise<AmbientItem[]> | null = null;
export function readAmbientCatalog() {
  if (!catalogPromise) {
    catalogPromise = fetch(AMBIENT_CATALOG_URL).then(async response => {
      if (!response.ok) throw new Error("Não foi possível carregar os ambientes.");
      const list: unknown = await response.json();
      if (!Array.isArray(list) || list.length !== 28 || !list.every(isAmbientItem)) throw new Error("Catálogo de ambientes inválido.");
      return list as AmbientItem[];
    }).catch(error => { catalogPromise = null; throw error; });
  }
  return catalogPromise;
}
