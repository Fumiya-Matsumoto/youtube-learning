import { useEffect, useState } from "react";
import { apiGet, apiPost, type Me, UnauthorizedError } from "./api";
import { CategoriesView } from "./CategoriesView";
import { Home } from "./Home";
import { SettingsView } from "./SettingsView";
import { NavContext } from "./nav";
import { ReviewView } from "./ReviewView";
import { VideoDetail } from "./VideoDetail";

type State =
  | { kind: "loading" }
  | { kind: "signedOut"; error?: string }
  | { kind: "signedIn"; me: Me }
  | { kind: "error"; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [tab, setTab] = useState<"home" | "categories" | "settings">("home");
  const [overlay, setOverlay] = useState<{ kind: "video"; id: string } | { kind: "review" } | null>(null);
  const nav = {
    openVideo: (id: string) => {
      setOverlay({ kind: "video", id });
      window.scrollTo(0, 0);
    },
    openReview: () => {
      setOverlay({ kind: "review" });
      window.scrollTo(0, 0);
    },
  };

  useEffect(() => {
    const loginError = new URLSearchParams(location.search).get("login_error") ?? undefined;
    if (loginError) history.replaceState(null, "", "/");
    apiGet<Me>("/api/me")
      .then((me) => setState({ kind: "signedIn", me }))
      .catch((err) => {
        if (err instanceof UnauthorizedError) setState({ kind: "signedOut", error: loginError });
        else setState({ kind: "error", message: String(err) });
      });
  }, []);

  async function logout() {
    await apiPost("/auth/logout");
    setState({ kind: "signedOut" });
  }

  return (
    <div className="app">
      <header className="header">
        <h1>YouTube学習</h1>
        {state.kind === "signedIn" && (
          <button type="button" className="link" onClick={logout}>
            ログアウト
          </button>
        )}
      </header>
      <main className="main">
        {state.kind === "loading" && <p className="muted">読み込み中…</p>}
        {state.kind === "error" && <p className="error">エラー: {state.message}</p>}
        {state.kind === "signedOut" && (
          <section className="card center">
            <p>聞いた動画をカテゴリ別にためて、あとで復習するためのアプリです。</p>
            {state.error && <p className="error">ログインできませんでした（{state.error}）</p>}
            <a className="button" href="/auth/login">
              Google でログイン
            </a>
          </section>
        )}
        {state.kind === "signedIn" && (
          <NavContext.Provider value={nav}>
            {overlay?.kind === "video" ? (
              <VideoDetail key={overlay.id} id={overlay.id} onBack={() => setOverlay(null)} />
            ) : overlay?.kind === "review" ? (
              <ReviewView onDone={() => setOverlay(null)} />
            ) : tab === "home" ? (
              <Home me={state.me} />
            ) : tab === "categories" ? (
              <CategoriesView />
            ) : (
              <SettingsView />
            )}
          </NavContext.Provider>
        )}
      </main>
      {state.kind === "signedIn" && (
        <nav className="tabbar">
          <button type="button" className={tab === "home" ? "active" : ""} onClick={() => { setTab("home"); setOverlay(null); }}>
            最近
          </button>
          <button type="button" className={tab === "categories" ? "active" : ""} onClick={() => { setTab("categories"); setOverlay(null); }}>
            カテゴリ
          </button>
          <button type="button" className={tab === "settings" ? "active" : ""} onClick={() => { setTab("settings"); setOverlay(null); }}>
            設定
          </button>
        </nav>
      )}
    </div>
  );
}
