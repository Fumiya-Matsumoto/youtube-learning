import { Brain, Flame, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet, type HomeData, type MasteryRow } from "./api";
import { useNav } from "./nav";
import { categoryIcon, Empty, Ring, Section, tone } from "./ui";

export function ReviewHub() {
  const nav = useNav();
  const [home, setHome] = useState<HomeData | null>(null);
  const [mastery, setMastery] = useState<MasteryRow[] | null>(null);

  useEffect(() => {
    apiGet<HomeData>("/api/home").then(setHome);
    apiGet<{ categories: MasteryRow[] }>("/api/mastery").then((r) => setMastery(r.categories));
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
