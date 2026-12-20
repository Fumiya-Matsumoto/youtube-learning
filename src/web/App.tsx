import { useEffect, useState } from "react";
import { apiGet, apiPost, type Me, UnauthorizedError } from "./api";

type State =
  | { kind: "loading" }
  | { kind: "signedOut"; error?: string }
  | { kind: "signedIn"; me: Me }
  | { kind: "error"; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });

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
        {state.kind === "signedIn" && <Home me={state.me} />}
      </main>
    </div>
  );
}

function Home({ me }: { me: Me }) {
  return (
    <>
      <section className="card">
        <p className="muted">ログイン中: {me.email}</p>
        <p>{me.google.connected ? "YouTube と連携済みです。" : "YouTube と未連携です。もう一度ログインしてください。"}</p>
      </section>
      <section className="card">
        <h2>これから</h2>
        <p className="muted">高評価と「ラン用」リストの同期、カテゴリ別の一覧はこのあと追加されます。</p>
      </section>
    </>
  );
}
