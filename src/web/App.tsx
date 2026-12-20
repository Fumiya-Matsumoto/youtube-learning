import { useEffect, useState } from "react";
import { apiGet, apiPost, type Me, UnauthorizedError } from "./api";
import { CategoriesView } from "./CategoriesView";
import { Home } from "./Home";
import { SettingsView } from "./SettingsView";

type State =
  | { kind: "loading" }
  | { kind: "signedOut"; error?: string }
  | { kind: "signedIn"; me: Me }
  | { kind: "error"; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [tab, setTab] = useState<"home" | "categories" | "settings">("home");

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
        {state.kind === "signedIn" && (tab === "home" ? <Home me={state.me} /> : tab === "categories" ? <CategoriesView /> : <SettingsView />)}
      </main>
      {state.kind === "signedIn" && (
        <nav className="tabbar">
          <button type="button" className={tab === "home" ? "active" : ""} onClick={() => setTab("home")}>
            最近
          </button>
          <button type="button" className={tab === "categories" ? "active" : ""} onClick={() => setTab("categories")}>
            カテゴリ
          </button>
          <button type="button" className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
            設定
          </button>
        </nav>
      )}
    </div>
  );
}
