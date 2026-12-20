import { Brain, ChevronLeft, Compass, House, Library, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet, type Me, UnauthorizedError } from "./api";
import { CategoryVideos, LibraryView } from "./LibraryView";
import { NavContext, type Screen, type Tab } from "./nav";
import { QueueView } from "./QueueView";
import { ReviewHub } from "./ReviewHub";
import { ReviewSession } from "./ReviewSession";
import { SettingsView } from "./SettingsView";
import { TodayView } from "./TodayView";
import { VideoDetail } from "./VideoDetail";

type State =
  | { kind: "loading" }
  | { kind: "signedOut"; error?: string }
  | { kind: "signedIn"; me: Me }
  | { kind: "error"; message: string };

const TABS: { id: Tab; label: string; icon: typeof House }[] = [
  { id: "today", label: "今日", icon: House },
  { id: "queue", label: "次に聞く", icon: Compass },
  { id: "library", label: "ライブラリ", icon: Library },
  { id: "review", label: "復習", icon: Brain },
];

export function App({ initialTab = "today", initialStack = [] }: { initialTab?: Tab; initialStack?: Screen[] }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>(initialTab);
  const [stack, setStack] = useState<Screen[]>(initialStack);

  const nav = {
    push: (s: Screen) => {
      setStack((prev) => [...prev, s]);
      window.scrollTo(0, 0);
    },
    back: () => {
      setStack((prev) => prev.slice(0, -1));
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

  if (state.kind === "loading") return <div className="loading full" />;
  if (state.kind === "error") return <p className="error pad">{state.message}</p>;
  if (state.kind === "signedOut") return <SignIn error={state.error} />;

  const top = stack[stack.length - 1];
  const tabTitle = TABS.find((t) => t.id === tab)!.label;
  return (
    <NavContext.Provider value={nav}>
      <div className="app">
        <header className="topbar">
          {top ? (
            <button type="button" className="icon-btn" aria-label="戻る" onClick={nav.back}>
              <ChevronLeft size={26} />
            </button>
          ) : (
            <h1 className="tab-title">{tabTitle}</h1>
          )}
          {top?.kind !== "settings" && top?.kind !== "review" && (
            <button type="button" className="icon-btn" aria-label="設定" onClick={() => nav.push({ kind: "settings" })}>
              <Settings size={22} />
            </button>
          )}
        </header>
        {!state.me.google.connected && <p className="banner">YouTube と連携できていません。設定からログアウトして入り直してください</p>}
        <main className="main" key={top ? `${stack.length}-${JSON.stringify(top)}` : tab}>
          {top?.kind === "video" ? (
            <VideoDetail id={top.id} />
          ) : top?.kind === "review" ? (
            <ReviewSession videoId={top.videoId} />
          ) : top?.kind === "category" ? (
            <CategoryVideos major={top.major} minor={top.minor} />
          ) : top?.kind === "list" ? (
            <CategoryVideos filter={top.filter} />
          ) : top?.kind === "settings" ? (
            <SettingsView me={state.me} onLogout={() => setState({ kind: "signedOut" })} />
          ) : tab === "today" ? (
            <TodayView />
          ) : tab === "queue" ? (
            <QueueView />
          ) : tab === "library" ? (
            <LibraryView />
          ) : (
            <ReviewHub />
          )}
        </main>
        {/* 復習中はタブを隠して 1 問に集中する */}
        {top?.kind !== "review" && (
        <nav className="tabbar" aria-label="メニュー">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={tab === id && !top ? "active" : ""}
              aria-label={label}
              aria-current={tab === id && !top ? "page" : undefined}
              onClick={() => {
                setTab(id);
                setStack([]);
                window.scrollTo(0, 0);
              }}
            >
              <Icon size={24} strokeWidth={tab === id && !top ? 2.4 : 1.9} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        )}
      </div>
    </NavContext.Provider>
  );
}

function SignIn({ error }: { error?: string }) {
  return (
    <div className="signin">
      <img src="icons/icon.svg" alt="" width={96} height={96} />
      <h1>YouTube学習</h1>
      <p className="muted">聞いた動画を、ためて、まとめて、覚える</p>
      {error && <p className="error small">ログインできませんでした（{error}）</p>}
      <a className="btn primary wide" href="/auth/login">
        Google でログイン
      </a>
    </div>
  );
}
