import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Menu, X } from "lucide-react";

export function PublicHeader({ home = false, signedIn = false }: { home?: boolean; signedIn?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const playerHost = window.location.hostname.toLowerCase() === "tv.pontoview.com.br";
  const base = playerHost ? "https://telas.pontoview.com.br" : "";
  const homeUrl = base + "/";
  const loginUrl = base + "/login";
  const user = signedIn;
  const primaryTarget = base + (user ? "/dashboard" : "/cadastro");
  const primaryLabel = user ? "Abrir meu painel" : "Criar conta";
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 110);
    update();
    window.addEventListener("scroll", update, { passive: true });
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("keydown", escape); };
  }, []);
  return (
    <>
      <header className={`pv-home-header${scrolled || menuOpen ? " is-compact" : ""}`}>
        <Link className="pv-home-brand" to={homeUrl} aria-label="PontoView telas.">
          <span className="pv-header-product">telas.</span>
          <span className="pv-header-institutional">
            <img className="pv-header-symbol pv-header-symbol-light" src="/assets/IconeBranco.png" alt="" />
            <img className="pv-header-symbol pv-header-symbol-dark" src="/assets/IconeAzul.png" alt="" />
            <span className="pv-header-wordmark"><b>Ponto</b>View</span>
          </span>
        </Link>

        <nav className="pv-home-nav" aria-label="Navegação principal">
          <a href={home ? "#como-funciona" : `${homeUrl}#como-funciona`}>Como funciona</a>
          <a href={home ? "#recursos" : `${homeUrl}#recursos`}>Recursos</a>
          <a href={home ? "#aplicacoes" : `${homeUrl}#aplicacoes`}>Aplicações</a>
          <Link to="/downloads" aria-current={home ? undefined : "page"}>Baixar player</Link>
        </nav>

        <div className="pv-home-header-actions">
          {!user && (
            <Link className="pv-home-header-login" to={loginUrl}>
              Entrar
            </Link>
          )}
          <Link className="pv-home-header-cta" to={primaryTarget}>
            {primaryLabel}
            <ArrowRight />
          </Link>
        </div>

        <button
          className="pv-home-menu-button"
          type="button"
          aria-label={menuOpen ? "Fechar menu" : "Abrir menu"}
          aria-expanded={menuOpen}
          aria-controls="pv-telas-public-menu"
          onClick={() => setMenuOpen((current) => !current)}
        >
          {menuOpen ? <X /> : <Menu />}
        </button>
      </header>

      <div
        className={`pv-home-menu-overlay${menuOpen ? " open" : ""}`}
        aria-hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
      >
        <div className="pv-home-menu-panel" id="pv-telas-public-menu" onClick={(event) => event.stopPropagation()}>
          <div className="pv-home-menu-head">
            <span>PontoView telas.</span>
            <button type="button" aria-label="Fechar menu" onClick={() => setMenuOpen(false)}><X /></button>
          </div>
          <div className="pv-home-menu-actions">
            <Link className="pv-home-menu-login" to="/downloads" onClick={() => setMenuOpen(false)}>Baixar o player</Link>
            {!user && (
              <Link className="pv-home-menu-login" to={loginUrl} onClick={() => setMenuOpen(false)}>
                Entrar
              </Link>
            )}
            <Link className="pv-home-menu-primary" to={primaryTarget} onClick={() => setMenuOpen(false)}>
              {primaryLabel}
              <ArrowRight />
            </Link>
          </div>
          <div className="pv-home-menu-grid">
            {!home && <Link to={homeUrl} onClick={() => setMenuOpen(false)}><strong>Página inicial</strong><span>Conheça o PontoView telas.</span></Link>}
            <a href="https://pontoview.com.br/suporte/" onClick={() => setMenuOpen(false)}><strong>Suporte</strong><span>Precisa de ajuda?</span></a>
            <a href="https://pontoview.com.br" onClick={() => setMenuOpen(false)}>
              <strong>Ecossistema PontoView</strong>
              <span>Conhecer os demais produtos</span>
            </a>
            <a href="https://pontoview.com.br/legal/" onClick={() => setMenuOpen(false)}>
              <strong>Privacidade e segurança</strong>
              <span>Dados, termos e transparência</span>
            </a>
            <a href={home ? "#como-funciona" : `${homeUrl}#como-funciona`} onClick={() => setMenuOpen(false)}>
              <strong>Como funciona</strong>
              <span>Entender o fluxo da plataforma</span>
            </a>
            <a href={home ? "#recursos" : `${homeUrl}#recursos`} onClick={() => setMenuOpen(false)}>
              <strong>Recursos</strong>
              <span>Conhecer as principais ferramentas</span>
            </a>
            <a href={home ? "#aplicacoes" : `${homeUrl}#aplicacoes`} onClick={() => setMenuOpen(false)}>
              <strong>Aplicações</strong>
              <span>Onde utilizar o telas.</span>
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
