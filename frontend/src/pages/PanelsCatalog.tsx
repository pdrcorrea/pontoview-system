import "./catalog-cards.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarHeart,
  Check,
  ListPlus,
  Search,
  Sparkles,
} from "lucide-react";
import { AmbientesCatalog } from "./AmbientesCatalog";
import { useAuth } from "../auth/AuthProvider";
import { AddToPlaylist } from "../components/AddToPlaylist";
import { AsyncButton, FormMessage, PageHead } from "../components/ui";
import { supabase } from "../lib/supabase";
import type { Media } from "../types";
import { PANEL_CATALOG, panelUrl, type PanelCatalogItem } from "../panelCatalog";
import {
  SEASONAL_CAMPAIGNS,
  SEASONAL_GROUP_LABELS,
  isSeasonalCampaignActive,
  type SeasonalCampaign,
  type SeasonalContentGroup,
} from "../seasonalCampaigns";

type CatalogTab = "automatic" | "ambientes" | SeasonalContentGroup;

const tabs: Array<{ id: CatalogTab; label: string }> = [
  { id: "automatic", label: "Automáticos" },
  { id: "ambientes", label: "Ambientes" },
  { id: "campaign", label: "Campanhas" },
  { id: "holiday", label: "Feriados" },
  { id: "commemorative", label: "Datas comemorativas" },
];

export function PanelsCatalogPage() {
  const { organization, user } = useAuth();
  const [tab, setTab] = useState<CatalogTab>(() => new URLSearchParams(window.location.search).get("tab") === "ambientes" ? "ambientes" : "automatic");
  const [search, setSearch] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [libraryIds, setLibraryIds] = useState<Record<string, string>>({});
  const [playlistMedia, setPlaylistMedia] = useState<Pick<Media, "id" | "name" | "type" | "duration_seconds"> | null>(null);

  const loadAdded = useCallback(async () => {
    if (!organization) {
      setAdded(new Set());
      return;
    }
    const result = await supabase
      .from("media")
      .select("id,type,page_url,app_key,status")
      .eq("organization_id", organization.id)
      .neq("status", "archived");
    if (result.error) {
      setError(result.error.message);
      return;
    }
    const next = new Set<string>();
    const ids: Record<string, string> = {};
    for (const row of result.data || []) {
      if (row.type === "webpage" && row.page_url) {
        const panel = PANEL_CATALOG.find((item) => panelUrl(item.slug) === row.page_url);
        if (panel) { next.add(`panel:${panel.key}`); ids[`panel:${panel.key}`] = row.id; }
      }
      if (row.type === "app" && row.app_key) { next.add(`seasonal:${row.app_key}`); ids[`seasonal:${row.app_key}`] = row.id; }
    }
    setAdded(next);
    setLibraryIds(ids);
  }, [organization]);

  useEffect(() => { void loadAdded(); }, [loadAdded]);

  const addPanel = async (panel: PanelCatalogItem) => {
    if (!organization || !user) return;
    const marker = `panel:${panel.key}`;
    if (added.has(marker)) {
      setMessage(`${panel.title} já está na sua biblioteca.`);
      return libraryIds[marker];
    }
    setBusyKey(marker);
    setError(null);
    setMessage(null);
    const url = panelUrl(panel.slug);
    try {
      const archived = await supabase
        .from("media")
        .select("id")
        .eq("organization_id", organization.id)
        .eq("type", "webpage")
        .eq("page_url", url)
        .eq("status", "archived")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (archived.error) throw archived.error;
      const payload = {
        organization_id: organization.id,
        type: "webpage" as const,
        name: panel.title,
        page_url: url,
        duration_seconds: panel.duration,
        online_required: false,
        status: "ready",
        created_by: user.id,
        metadata: { pontoview_panel: true, panel_key: panel.key, panel_category: panel.category },
      };
      const result = archived.data?.id
        ? await supabase.from("media").update(payload).eq("id", archived.data.id).select("id").single()
        : await supabase.from("media").insert(payload).select("id").single();
      if (result.error) throw result.error;
      setLibraryIds((current) => ({ ...current, [marker]: result.data.id }));
      setAdded((current) => new Set(current).add(marker));
      setMessage(`${panel.title} adicionado à biblioteca.`);
      return result.data.id as string;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível adicionar este painel.");
    } finally {
      setBusyKey(null);
    }
  };

  const addSeasonal = async (campaign: SeasonalCampaign) => {
    if (!organization || !user) return;
    const marker = `seasonal:${campaign.key}`;
    if (added.has(marker)) {
      setMessage(`${campaign.name} já está na sua biblioteca.`);
      return libraryIds[marker];
    }
    setBusyKey(marker);
    setError(null);
    setMessage(null);
    try {
      const archived = await supabase
        .from("media")
        .select("id")
        .eq("organization_id", organization.id)
        .eq("type", "app")
        .eq("app_key", campaign.key)
        .eq("status", "archived")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (archived.error) throw archived.error;
      const payload = {
        organization_id: organization.id,
        type: "app" as const,
        app_key: campaign.key,
        name: campaign.name,
        duration_seconds: campaign.durationSeconds,
        online_required: false,
        created_by: user.id,
        status: "ready",
        metadata: {
          seasonal: true,
          seasonal_group: campaign.group,
          seasonal_category: campaign.category,
          seasonal_window: {
            start: campaign.start || null,
            end: campaign.end || null,
            rule: campaign.rule || null,
            period_label: campaign.periodLabel,
          },
        },
      };
      const result = archived.data?.id
        ? await supabase.from("media").update(payload).eq("id", archived.data.id).select("id").single()
        : await supabase.from("media").insert(payload).select("id").single();
      if (result.error) throw result.error;
      setLibraryIds((current) => ({ ...current, [marker]: result.data.id }));
      setAdded((current) => new Set(current).add(marker));
      setMessage(`${campaign.name} adicionado à biblioteca.`);
      return result.data.id as string;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível adicionar este painel sazonal.");
    } finally {
      setBusyKey(null);
    }
  };

  const query = search.trim().toLowerCase();
  const automatic = useMemo(
    () => PANEL_CATALOG.filter((item) => `${item.title} ${item.description} ${item.category}`.toLowerCase().includes(query)),
    [query],
  );
  const seasonal = useMemo(
    () => SEASONAL_CAMPAIGNS.filter((item) => item.group === tab && `${item.name} ${item.description} ${item.category} ${item.periodLabel}`.toLowerCase().includes(query)),
    [tab, query],
  );

  return (
    <>
      <PageHead
        eyebrow="Conteúdo PontoView"
        title="Painéis PontoView"
        text="Um catálogo único para painéis automáticos, ambientes, campanhas, feriados e datas comemorativas."
      />

      <div className="panel-catalog-toolbar">
        <div className="panel-catalog-tabs" role="tablist" aria-label="Categorias de painéis">
          {tabs.map((item) => {
            const count = item.id === "automatic"
              ? PANEL_CATALOG.length
              : item.id === "ambientes" ? 28 : SEASONAL_CAMPAIGNS.filter((campaign) => campaign.group === item.id).length;
            return (
              <button
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? "active" : ""}
                key={item.id}
                onClick={() => setTab(item.id)}
              >
                <span>{item.label}</span><small>{count}</small>
              </button>
            );
          })}
        </div>
        <label className="panel-catalog-search"><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar painel" /></label>
      </div>

      <FormMessage error={error} success={message} />

      {tab === "ambientes" ? <AmbientesCatalog search={search} /> : tab === "automatic" ? (
        <div className="panel-tiles">
          {automatic.map((panel) => {
            const marker = `panel:${panel.key}`;
            const isAdded = added.has(marker);
            return (
              <article className="panel-tile" key={panel.key}>
                <img className="tile-cover" src={`/catalog-covers/${panel.slug}.webp`} alt="" loading="lazy" />
                <div className="tile-body">
                  <h2>{panel.title}</h2>
                  <p>{panel.description}</p>
                  <small>{panel.category} · {panel.duration}s</small>
                </div>
                <div className="tile-actions">
                  <AsyncButton busy={busyKey === marker} disabled={Boolean(busyKey && busyKey !== marker) || isAdded} className={isAdded ? "btn secondary" : "btn primary"} onClick={() => void addPanel(panel)}>
                    {isAdded ? <Check /> : <Sparkles />}{isAdded ? "Na biblioteca" : "Adicionar"}
                  </AsyncButton>
                  <button type="button" className="btn secondary" disabled={Boolean(busyKey)} onClick={async () => { const id = libraryIds[marker] || await addPanel(panel); if (id) setPlaylistMedia({ id, name: panel.title, type: "webpage", duration_seconds: panel.duration }); }}><ListPlus size={17} /> Playlist</button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <>
          <div className="seasonal-catalog-intro">
            <span><CalendarHeart /></span>
            <div><b>{SEASONAL_GROUP_LABELS[tab]}</b><p>Todo o calendário fica aqui. Na página Conteúdo aparecem somente os sazonais disponíveis no período atual.</p></div>
          </div>
          <div className="panel-tiles seasonal-catalog-grid">
            {seasonal.map((campaign) => {
              const marker = `seasonal:${campaign.key}`;
              const isAdded = added.has(marker);
              const active = isSeasonalCampaignActive(campaign, new Date());
              return (
                <article className={`panel-tile seasonal ${active ? "available" : "scheduled"}`} key={campaign.key}>
                  <img className="tile-cover" src={`/catalog-covers/${campaign.route.split("/")[2]}.webp`} alt="" loading="lazy" />
                  <div className="tile-body">
                    <span className={active ? "pv-seasonal-status available" : "pv-seasonal-status scheduled"}>{active ? "Disponível agora" : "Programado"}</span>
                    <h2>{campaign.name}</h2>
                    <p>{campaign.description}</p>
                    <small>{campaign.category} · {campaign.periodLabel} · {campaign.durationSeconds}s</small>
                  </div>
                  <div className="tile-actions">
                    <AsyncButton busy={busyKey === marker} disabled={Boolean(busyKey && busyKey !== marker) || isAdded} className={isAdded ? "btn secondary" : active ? "btn primary" : "btn secondary"} onClick={() => void addSeasonal(campaign)}>
                      {isAdded ? <Check /> : <Sparkles />}{isAdded ? "Na biblioteca" : "Adicionar"}
                    </AsyncButton>
                    <button type="button" className="btn secondary" disabled={Boolean(busyKey)} onClick={async () => { const id = libraryIds[marker] || await addSeasonal(campaign); if (id) setPlaylistMedia({ id, name: campaign.name, type: "app", duration_seconds: campaign.durationSeconds }); }}><ListPlus size={17} /> Playlist</button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
      {playlistMedia && organization && <AddToPlaylist media={playlistMedia} organizationId={organization.id} onClose={() => setPlaylistMedia(null)} onSuccess={(names) => setMessage(names.length ? `Adicionado à playlist: ${names.join(", ")}.` : "O painel já estava nas playlists selecionadas.")} />}
    </>
  );
}
