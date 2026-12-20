import {
  Blocks, BookOpen, Bot, Briefcase, Check, Circle, Database, Dumbbell, Footprints, Headphones, Heart, History, Layout,
  Code2, ListChecks, ListMusic, type LucideIcon, Mic, Newspaper, Play, Server, Share2, ThumbsUp, Trophy, Tv,
} from "lucide-react";
import type { ReactNode } from "react";
import type { EventSource, Stage, VideoProgress } from "./api";
import { formatDuration } from "./format";
import { thumbUrl, useNav } from "./nav";

const MINOR_ICONS: Record<string, LucideIcon> = {
  "インフラ・クラウド": Server,
  "AI・機械学習": Bot,
  "ソフトウェア設計": Blocks,
  "フロントエンド": Layout,
  "データエンジニアリング": Database,
  "キャリア・その他": Briefcase,
  "駅伝予想・ニュース": Newspaper,
  "インタビュー（現役）": Mic,
  "インタビュー（OB・過去）": Trophy,
  "トレーニング理論": Dumbbell,
  "レース中継・解説": Tv,
};

/** 大分類ごとの色（エンジニア＝青、陸上＝緑、その他＝灰） */
export function tone(major: string | null): "eng" | "run" | "other" {
  if (major === "エンジニア") return "eng";
  if (major === "陸上・ランニング") return "run";
  return "other";
}

export function categoryIcon(major: string | null, minor: string | null): LucideIcon {
  if (minor && MINOR_ICONS[minor]) return MINOR_ICONS[minor]!;
  if (major === "エンジニア") return Code2;
  if (major === "陸上・ランニング") return Footprints;
  return Circle;
}

export function CategoryBadge({ major, minor, size = 14 }: { major: string | null; minor: string | null; size?: number }) {
  const Icon = categoryIcon(major, minor);
  return (
    <span className={`cat-badge t-${tone(major)}`} title={minor ?? "未分類"} aria-label={minor ?? "未分類"}>
      <Icon size={size} strokeWidth={2.2} />
    </span>
  );
}

const SOURCE: Record<EventSource, { icon: LucideIcon; label: string }> = {
  like: { icon: ThumbsUp, label: "YouTube で高評価" },
  playlist: { icon: ListMusic, label: "ラン用" },
  capture: { icon: Share2, label: "共有から記録" },
  takeout: { icon: History, label: "視聴履歴" },
};

export function SourceIcons({ sources }: { sources: EventSource[] }) {
  return (
    <span className="sources">
      {sources.map((s) => {
        const { icon: Icon, label } = SOURCE[s];
        return (
          <span key={s} className={`src src-${s}`} title={label} aria-label={label}>
            <Icon size={13} strokeWidth={2.4} />
          </span>
        );
      })}
    </span>
  );
}

export function Thumb({ id, duration, size = "m" }: { id: string; duration?: number | null; size?: "s" | "m" | "l" }) {
  return (
    <span className={`thumb thumb-${size}`}>
      <img src={thumbUrl(id)} alt="" loading="lazy" />
      {duration != null && <span className="dur">{formatDuration(duration)}</span>}
    </span>
  );
}

/** 1 行の動画。押すと動画の詳細へ */
export function VideoRow({
  id,
  title,
  channel,
  duration,
  major,
  minor,
  sources,
  progress,
  trailing,
}: {
  id: string;
  title: string | null;
  channel?: string | null;
  duration?: number | null;
  major?: string | null;
  minor?: string | null;
  sources?: EventSource[];
  progress?: VideoProgress;
  trailing?: ReactNode;
}) {
  const nav = useNav();
  return (
    <div className="vrow">
      <button type="button" className="vrow-main" onClick={() => nav.push({ kind: "video", id })}>
        <Thumb id={id} duration={duration} size="s" />
        <span className="vrow-text">
          <span className="vrow-title">{title ?? id}</span>
          <span className="vrow-meta">
            {major !== undefined && <CategoryBadge major={major ?? null} minor={minor ?? null} size={12} />}
            {progress?.favorite && (
              <span className="mark-fav" aria-label="いいね">
                <Heart size={12} fill="currentColor" strokeWidth={0} />
              </span>
            )}
            {progress?.watched && (
              <span className="mark-done" aria-label="済み">
                <Check size={11} strokeWidth={3.2} />
              </span>
            )}
            {sources && <SourceIcons sources={sources} />}
            {channel && <span className="vrow-ch">{channel}</span>}
          </span>
        </span>
      </button>
      {trailing}
    </div>
  );
}

/** 進み具合のリング */
export function Ring({ value, max, size = 120, children }: { value: number; max: number; size?: number; children?: ReactNode }) {
  const r = size / 2 - 8;
  const c = 2 * Math.PI * r;
  const p = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" />
        {p > 0 && (
          <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="ring-fg"
          strokeDasharray={`${c * p} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <span className="ring-inner">{children}</span>
    </span>
  );
}

/** 定着度のドット（0〜5） */
export function Dots({ value }: { value: number }) {
  return (
    <span className="dots" aria-label={`定着度 ${value} / 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= value ? "on" : ""} />
      ))}
    </span>
  );
}

export function Section({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="sec">
      <h2 className="sec-h">
        <Icon size={18} strokeWidth={2.2} aria-hidden="true" />
        <span>{title}</span>
        {action && <span className="sec-action">{action}</span>}
      </h2>
      {children}
    </section>
  );
}

export function Empty({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon size={28} strokeWidth={1.8} aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

export function PlayLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="play" href={href} target="_blank" rel="noreferrer" aria-label={label}>
      <Play size={18} fill="currentColor" />
    </a>
  );
}

/** 学習の段階（聞いた・読んだ・解いた・定着）。0 は「まだ」 */
export const STAGES: { icon: LucideIcon; label: string }[] = [
  { icon: Headphones, label: "聞いた" },
  { icon: BookOpen, label: "読んだ" },
  { icon: ListChecks, label: "解いた" },
  { icon: Trophy, label: "定着" },
];

/** 段階をトラックのレーンのように左から塗っていく */
export function StageMeter({ stage, steps = 4 }: { stage: Stage; steps?: number }) {
  return (
    <ol className="stages" aria-label={`学習の段階：${stage === 0 ? "まだ" : STAGES[stage - 1]!.label}`}>
      {STAGES.slice(0, steps).map(({ icon: Icon, label }, i) => (
        <li key={label} className={i < stage ? "on" : i === stage ? "next" : ""}>
          <Icon size={15} strokeWidth={2.3} aria-hidden="true" />
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function percent(rate: number | null | undefined): string {
  return rate == null ? "–" : `${Math.round(rate * 100)}%`;
}
