import { BarChart3, Brain, Flame, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet, type HomeData, type LearningStats, type MasteryRow } from "./api";
import { useNav } from "./nav";
import { categoryIcon, Empty, percent, Ring, Section, STAGES, tone } from "./ui";

export function ReviewHub() {
  const nav = useNav();
  const [home, setHome] = useState<HomeData | null>(null);
  const [mastery, setMastery] = useState<MasteryRow[] | null>(null);
  const [stats, setStats] = useState<LearningStats | null>(null);

  useEffect(() => {
    apiGet<HomeData>("/api/home").then(setHome);
    apiGet<{ categories: MasteryRow[] }>("/api/mastery").then((r) => setMastery(r.categories));
    apiGet<LearningStats>("/api/stats").then(setStats);
  }, []);

  const r = home?.review;
  return (
    <>
      <section className="review-start">
        <Ring value={r?.answeredToday ?? 0} max={r ? r.answeredToday + r.remaining || r.goal : 5} size={96}>
          <span className="big sm">{r?.remaining ?? "–"}</span>
        </Ring>
        <div className="grow">
          <span className="streak">
            <Flame size={18} /> <b>{r?.streak ?? 0}</b>日連続
          </span>
          <button type="button" className="btn primary wide" disabled={!r || r.remaining === 0} onClick={() => nav.push({ kind: "review" })}>
            {r && r.remaining === 0 ? "今日はおしまい" : "今日の 5 問"}
          </button>
        </div>
      </section>

      {stats && <StatsPanel stats={stats} />}

      <Section icon={Target} title="定着度">
        {mastery && mastery.length === 0 && <Empty icon={Brain}>要約が届くと、概念ごとの問題が翌朝から出ます</Empty>}
        <div className="mastery">
          {mastery?.map((m) => {
            const Icon = categoryIcon(m.major, m.minor);
            const pct = m.correctRate == null ? null : Math.round(m.correctRate * 100);
            return (
              <div key={`${m.major}/${m.minor}`} className={`m-row t-${tone(m.major)}`}>
                <span className="tile-icon sm">
                  <Icon size={16} />
                </span>
                <span className="m-name">{m.minor ?? "未分類"}</span>
                <span className="m-bar">
                  <i style={{ width: `${pct ?? 0}%` }} />
                </span>
                <span className="m-num">{pct == null ? "–" : `${pct}%`}</span>
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}

function StatsPanel({ stats }: { stats: LearningStats }) {
  const maxWeek = Math.max(1, ...stats.weeks.map((w) => w.answers));
  const staged = stats.stages.slice(1).reduce((a, b) => a + b, 0);
  return (
    <Section icon={BarChart3} title="成績">
      <div className="kpis">
        <span>
          <b>{stats.total.answers}</b>
          <small>取組</small>
        </span>
        <span>
          <b>{percent(stats.last30.correctRate)}</b>
          <small>正解率 30日</small>
        </span>
        <span>
          <b>
            {stats.cards.mastered}
            <i>/{stats.cards.total}</i>
          </b>
          <small>定着した問題</small>
        </span>
      </div>

      <div className="weeks" role="img" aria-label="週ごとの取組数と正解率（8 週間）">
        {stats.weeks.map((w, i) => (
          <div key={w.start} className={i === stats.weeks.length - 1 ? "now" : ""}>
            <span className="w-rate">{w.correctRate == null ? "" : `${Math.round(w.correctRate * 100)}%`}</span>
            <span className="w-bar">
              <i style={{ height: `${(w.answers / maxWeek) * 100}%`, opacity: w.correctRate == null ? 0.25 : 0.35 + w.correctRate * 0.65 }} />
            </span>
            <span className="w-n">{w.answers}</span>
          </div>
        ))}
      </div>

      {staged > 0 && (
        <div className="stage-dist">
          <div className="stage-bar" aria-hidden="true">
            {STAGES.map((st, i) => (
              <i key={st.label} className={`s${i + 1}`} style={{ flexGrow: stats.stages[i + 1] ?? 0 }} />
            ))}
          </div>
          <ul>
            {STAGES.map(({ icon: Icon, label }, i) => (
              <li key={label} className={`s${i + 1}`}>
                <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
                <span>{label}</span>
                <b>{stats.stages[i + 1] ?? 0}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
