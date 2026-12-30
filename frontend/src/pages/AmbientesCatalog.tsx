import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ListPlus, Maximize2, Play, Plus, X } from "lucide-react";
import { useAuth } from "../auth/AuthProvider";
import { AddToPlaylist } from "../components/AddToPlaylist";
import { AsyncButton, FormMessage, Modal } from "../components/ui";
import { supabase } from "../lib/supabase";
import type { Media } from "../types";
import { AMBIENT_CATALOG_URL, AMBIENT_CATEGORIES, ambientPath, ambientSlugFromUrl, ambientUrl, isAmbientItem, type AmbientItem } from "../ambientCatalog";
import "./ambientes-catalog.css";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
type PlaylistMedia = Pick<Media,"id"|"name"|"type"|"duration_seconds">;
let catalogPromise: Promise<AmbientItem[]> | null = null;
function readCatalog() {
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
export function AmbientesCatalog({ search }: { search: string }) {
  const { organization, user } = useAuth();
  const [items,setItems] = useState<AmbientItem[]>([]);
  const [category,setCategory] = useState("Todos");
  const [catalogLoading,setCatalogLoading] = useState(true);
  const [libraryLoading,setLibraryLoading] = useState(true);
  const [ids,setIds] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState<string|null>(null);
  const [error,setError] = useState<string|null>(null);
  const [message,setMessage] = useState<string|null>(null);
  const [preview,setPreview] = useState<AmbientItem|null>(null);
  const [playlistMedia,setPlaylistMedia] = useState<PlaylistMedia|null>(null);
  const [immersive,setImmersive] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const closePreview = useCallback(() => { setImmersive(false); setPreview(null); }, []);
  useEffect(() => {
    let live = true;
    void readCatalog().then(data => { if (live) setItems(data); }).catch(cause => { if(live) setError(cause instanceof Error?cause.message:"Falha ao carregar ambientes."); }).finally(() => { if(live) setCatalogLoading(false); });
    return () => { live=false; };
  },[]);
  useEffect(() => {
    let live = true;
    setIds({}); setLibraryLoading(true);
    if (!organization) { setLibraryLoading(false); return; }
    void (async () => {
      try {
        const result=await supabase.from("media").select("id,page_url").eq("organization_id",organization.id).eq("type","webpage").neq("status","archived").like("page_url","%/ambientes/v1/scene.html?scene=%");
        if(result.error) throw result.error;
        const next: Record<string,string>={};
        for(const row of result.data||[]){const slug=ambientSlugFromUrl(row.page_url);if(slug)next[slug]=row.id;}
        if(live)setIds(next);
      } catch(cause) {if(live)setError(cause instanceof Error?cause.message:"Não foi possível carregar sua biblioteca.");}
      finally {if(live)setLibraryLoading(false);}
    })();
    return()=>{live=false;};
  },[organization?.id]);
  useEffect(() => {
    if(!immersive) return;
    const change=()=>{if(!document.fullscreenElement)setImmersive(false);};
    document.addEventListener("fullscreenchange",change);
    return()=>document.removeEventListener("fullscreenchange",change);
  },[immersive]);
  const shown = useMemo(()=>items.filter(item=>(category==="Todos"||item.category===category)&&normalize(item.title+" "+item.description+" "+item.category).includes(normalize(search))),[items,category,search]);
  async function add(item: AmbientItem, playlist=false) {
    if(!organization||!user||busy||libraryLoading)return;
    setBusy(item.slug);setError(null);setMessage(null);
    try{
      let id=ids[item.slug];
      if(!id){
        const url=ambientUrl(item.slug);
        const existing=await supabase.from("media").select("id,status").eq("organization_id",organization.id).eq("type","webpage").eq("page_url",url).order("updated_at",{ascending:false}).limit(10);
        if(existing.error)throw existing.error;
        const ready=existing.data?.find(row=>row.status!=="archived");
        if(ready)id=ready.id;
        else {
          const archived=existing.data?.find(row=>row.status==="archived");
          const payload={organization_id:organization.id,type:"webpage" as const,name:item.title,page_url:url,duration_seconds:item.duration,online_required:false,status:"ready",created_by:user.id,metadata:{pontoview_panel:true,ambient_scene:item.slug,ambient_version:1,panel_category:item.category}};
          const result=archived?await supabase.from("media").update(payload).eq("organization_id",organization.id).eq("id",archived.id).select("id").single():await supabase.from("media").insert(payload).select("id").single();
          if(result.error)throw result.error;
          id=result.data.id;
        }
        setIds(old=>({...old,[item.slug]:id}));
      }
      if(playlist){closePreview();setPlaylistMedia({id,name:item.title,type:"webpage",duration_seconds:item.duration});}
      else setMessage(item.title+" adicionado à biblioteca.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Não foi possível adicionar este ambiente.");}
    finally{setBusy(null);}
  }
  function fullscreen(){
    setImmersive(true);
    if(stage.current?.requestFullscreen)void stage.current.requestFullscreen().catch(()=>{});
  }
  function exitFullscreen(){
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
    setImmersive(false);
  }
  return <section className="ambient-library">
    <div className="ambient-intro"><h2>Ambientes</h2><p>Cenários vivos, sem streaming. Escolha uma atmosfera e transforme suas telas.</p></div>
    {location.hostname.endsWith(".pages.dev")&&location.hostname!=="pontoview-system.pages.dev"&&<p className="ambient-preview-note">Preview: use apenas playlists e telas de teste. A biblioteca pode compartilhar dados com a produção.</p>}
    <div className="ambient-filters" aria-label="Categorias de ambientes">
      {["Todos",...AMBIENT_CATEGORIES].map(cat=><button type="button" key={cat} className={category===cat?"btn primary":"btn secondary"} aria-pressed={category===cat} onClick={()=>setCategory(cat)}>{cat} <small>{cat==="Todos"?items.length:items.filter(x=>x.category===cat).length}</small></button>)}
    </div>
    <FormMessage error={error} success={message}/>
    {catalogLoading?<p>Carregando ambientes…</p>:<><p className="ambient-count">{shown.length} {shown.length===1?"ambiente":"ambientes"}</p><div className="panel-tiles">
      {shown.map(item=><article className="panel-tile" key={item.slug}>
        <button type="button" className="ambient-art tile-cover" onClick={()=>{setImmersive(false);setPreview(item);}} aria-label={"Pré-visualizar "+item.title}>
          <img src={item.thumbnail} alt="" loading="lazy" decoding="async"/><span className="ambient-play"><Play size={19}/></span>
        </button>
        <div className="tile-body"><h2>{item.title}</h2><p>{item.description}</p><small>{item.category} · {item.duration}s</small></div>
        <div className="tile-actions">
          <AsyncButton type="button" className="btn secondary" busy={busy===item.slug} disabled={!!busy||libraryLoading||!!ids[item.slug]||!organization} onClick={()=>void add(item)}>{ids[item.slug]?<Check size={16}/>:<Plus size={16}/>} {ids[item.slug]?"Na biblioteca":"Adicionar"}</AsyncButton>
          <button type="button" className="btn primary" disabled={!!busy||libraryLoading||!organization} onClick={()=>void add(item,true)}><ListPlus size={17}/> Playlist</button>
        </div>
      </article>)}
    </div>{shown.length===0&&<p>Nenhum ambiente encontrado.</p>}</>}
    {preview&&<Modal title={preview.title} eyebrow={preview.category} onClose={closePreview}>
      <div ref={stage} className={immersive?"ambient-stage ambient-immersive":"ambient-stage"}><iframe title={preview.title} src={ambientPath(preview.slug)} sandbox="allow-scripts" allowFullScreen/><button type="button" className="ambient-exit btn secondary" onClick={exitFullscreen}><X size={16}/> Sair da tela cheia</button></div>
      <p>{preview.description}</p><div className="modal-actions"><button type="button" className="btn secondary" onClick={fullscreen}><Maximize2 size={17}/> Tela cheia</button><AsyncButton type="button" className="btn primary" disabled={!!busy||libraryLoading||!organization} busy={busy===preview.slug} onClick={()=>void add(preview,true)}><ListPlus size={17}/> Adicionar à playlist</AsyncButton></div>
    </Modal>}
    {playlistMedia&&organization&&<AddToPlaylist media={playlistMedia} organizationId={organization.id} allowDuration onClose={()=>setPlaylistMedia(null)} onSuccess={names=>setMessage(names.length?"Adicionado à playlist: "+names.join(", ")+".":"O ambiente já estava nas playlists selecionadas.")}/>}
  </section>;
}
